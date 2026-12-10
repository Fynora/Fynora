package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class UploadNewsTest {

    private static final UUID USER = UUID.randomUUID();
    private static final UUID RENT = UUID.randomUUID();
    private static final UUID FOOD = UUID.randomUUID();
    private static final UUID THIS_UPLOAD = UUID.randomUUID();
    private static final UUID EARLIER_UPLOAD = UUID.randomUUID();
    private static final String FLATMATE = "vpa:flatmate.a";
    private static final String OWNER = "vpa:owner.b";

    private final List<Transaction> rows = new ArrayList<>();
    private final List<SplitRule> rules = new ArrayList<>();
    private final List<PeopleLedger.SplitView> splits = new ArrayList<>();
    private final List<LoanEntry> entries = new ArrayList<>();
    private final Set<String> family = new HashSet<>();
    private final List<UUID> questions = new ArrayList<>();
    private final Map<String, String> partLabels = new HashMap<>();
    private final Map<UUID, String> categories = Map.of(RENT, "Rent", FOOD, "Food");
    private LocalDate from = LocalDate.of(2026, 10, 1);
    private LocalDate to = LocalDate.of(2026, 10, 31);

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key, UUID category, UUID upload) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(category);
        t.setCategoryManuallySet(true);
        t.setDescription("UPI/" + key);
        t.setStatementImportId(upload);
        rows.add(t);
        return t;
    }

    private Transaction rentBill(LocalDate date, UUID upload) {
        return row(Transaction.Type.EXPENSE, 30000, date, OWNER, RENT, upload);
    }

    private Transaction share(LocalDate date, UUID upload) {
        return row(Transaction.Type.INCOME, 7500, date, FLATMATE, RENT, upload);
    }

    private UploadNews.UploadNewsDto build() {
        PeopleLedger ledger = PeopleLedger.build(rows, List.of(), rules, entries, splits, Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);
        UploadNews.Upload upload = new UploadNews.Upload("job-1", Instant.parse("2026-11-02T10:00:00Z"),
                Set.of(THIS_UPLOAD), from, to);
        return UploadNews.build(new UploadNews.Input(upload, ledger, rows, rules, categories, Map.of(), partLabels,
                family, questions));
    }

    @Test
    void groupsWhatTheRuleLinkedFromThisUploadByBill() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        Transaction bill = rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        share(LocalDate.of(2026, 10, 4), THIS_UPLOAD);
        row(Transaction.Type.INCOME, 7500, LocalDate.of(2026, 10, 5), "vpa:flatmate.c", RENT, THIS_UPLOAD);
        rules.add(new SplitRule(USER, "vpa:flatmate.c", RENT, OWNER, null));

        UploadNews.UploadNewsDto news = build();

        assertThat(news.uploadKey()).isEqualTo("job-1");
        assertThat(news.linked()).singleElement().satisfies(l -> {
            assertThat(l.billId()).isEqualTo(bill.getId());
            assertThat(l.billLabel()).isEqualTo("Rent");
            assertThat(l.shares()).isEqualTo(2);
            assertThat(l.amount()).isEqualByComparingTo("15000");
        });
        assertThat(news.missing()).isEmpty();
    }

    @Test
    void leavesOutWhatAnEarlierUploadBroughtAndSaysNothingWhenThatIsAll() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 4), EARLIER_UPLOAD);
        from = LocalDate.of(2026, 9, 1);
        to = LocalDate.of(2026, 9, 30);

        assertThat(build()).isNull();
    }

    @Test
    void anEveryMonthShareThatDidNotComeInsideTheStatementIsMissing() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 4), EARLIER_UPLOAD);
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);

        UploadNews.UploadNewsDto news = build();

        assertThat(news.linked()).isEmpty();
        assertThat(news.missing()).singleElement().satisfies(m -> {
            assertThat(m.kind()).isEqualTo("SHARE");
            assertThat(m.personKey()).isEqualTo(FLATMATE);
            assertThat(m.forLabel()).isEqualTo("Rent");
            assertThat(m.due()).isEqualTo(LocalDate.of(2026, 10, 4));
            assertThat(m.amount()).isEqualByComparingTo("7500");
        });
    }

    @Test
    void moneyFromThemThatMonthFiledAnotherWayIsNotCalledMissing() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 4), EARLIER_UPLOAD);
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        // October's money from them came, but the user answered it as paid back: no rule reads it as a share.
        Transaction back = row(Transaction.Type.INCOME, 7500, LocalDate.of(2026, 10, 6), FLATMATE, RENT, THIS_UPLOAD);
        LoanEntry e = new LoanEntry(USER, FLATMATE, back.getId(), LoanEntry.Direction.PAID_BACK, back.getAmount());
        ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
        entries.add(e);

        UploadNews.UploadNewsDto news = build();
        assertThat(news == null ? List.of() : news.missing()).isEmpty();
        assertThat(news == null ? List.of() : news.linked()).isEmpty();
    }

    @Test
    void aShareWhoseUsualDayFallsAfterTheStatementEndsIsNotMissingYet() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 25), EARLIER_UPLOAD);
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        to = LocalDate.of(2026, 10, 24);

        assertThat(build()).isNull();
    }

    @Test
    void theUsualDayRightAtTheStatementsLastDayCounts() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 25), EARLIER_UPLOAD);
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        to = LocalDate.of(2026, 10, 25);

        assertThat(build().missing()).extracting(UploadNews.MissingLine::due).containsExactly(LocalDate.of(2026, 10, 25));
    }

    @Test
    void the31stIsTheLastDayInAShortMonth() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 10, 25), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 10, 31), EARLIER_UPLOAD);
        from = LocalDate.of(2026, 11, 1);
        to = LocalDate.of(2026, 11, 30);

        assertThat(build().missing()).extracting(UploadNews.MissingLine::due).containsExactly(LocalDate.of(2026, 11, 30));
    }

    @Test
    void monthsBeforeTheirSharesBeganAreNotMissing() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        share(LocalDate.of(2026, 10, 4), THIS_UPLOAD);
        from = LocalDate.of(2026, 8, 1);

        assertThat(build().missing()).isEmpty();
    }

    @Test
    void familyIsNeverListedAsMissing() {
        rules.add(new SplitRule(USER, FLATMATE, RENT, OWNER, null));
        rentBill(LocalDate.of(2026, 9, 1), EARLIER_UPLOAD);
        share(LocalDate.of(2026, 9, 4), EARLIER_UPLOAD);
        rentBill(LocalDate.of(2026, 10, 1), THIS_UPLOAD);
        family.add(FLATMATE);

        assertThat(build()).isNull();
    }

    @Test
    void anUnpaidSplitPartOfABillInsideTheStatementIsMissing() {
        Transaction dinner = row(Transaction.Type.EXPENSE, 3000, LocalDate.of(2026, 10, 12), "vpa:cafe.d", FOOD, THIS_UPLOAD);
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), dinner.getId(), List.of(
                new PeopleLedger.PartView(UUID.randomUUID(), "vpa:friend.k", 1, BigDecimal.valueOf(1000), false, List.of()))));
        partLabels.put("vpa:friend.k", "Friend K");

        assertThat(build().missing()).singleElement().satisfies(m -> {
            assertThat(m.kind()).isEqualTo("PART");
            assertThat(m.label()).isEqualTo("Friend K");
            assertThat(m.forLabel()).isEqualTo("Food");
            assertThat(m.amount()).isEqualByComparingTo("1000");
        });
    }

    @Test
    void aSplitPartOfABillOutsideTheStatementIsLeftOut() {
        Transaction dinner = row(Transaction.Type.EXPENSE, 3000, LocalDate.of(2026, 9, 12), "vpa:cafe.d", FOOD, EARLIER_UPLOAD);
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), dinner.getId(), List.of(
                new PeopleLedger.PartView(UUID.randomUUID(), "vpa:friend.k", 1, BigDecimal.valueOf(1000), false, List.of()))));

        assertThat(build()).isNull();
    }

    @Test
    void countsOnlyTheQuestionsAboutThisUploadsPayments() {
        Transaction now = row(Transaction.Type.INCOME, 500, LocalDate.of(2026, 10, 9), "vpa:friend.k", null, THIS_UPLOAD);
        Transaction before = row(Transaction.Type.INCOME, 500, LocalDate.of(2026, 9, 9), "vpa:friend.k", null, EARLIER_UPLOAD);
        questions.add(now.getId());
        questions.add(before.getId());

        UploadNews.UploadNewsDto news = build();

        assertThat(news.toAnswer()).isEqualTo(1);
        assertThat(news.linked()).isEmpty();
    }
}
