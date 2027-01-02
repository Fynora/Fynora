package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.ShareLink;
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

class PeopleSuggestionsTest {

    private static final UUID USER = UUID.randomUUID();
    private static final UUID RENT = UUID.randomUUID();
    private static final UUID FOOD = UUID.randomUUID();
    private static final UUID REPAY = UUID.randomUUID();
    private static final UUID TRANSFER = UUID.randomUUID();
    private static final LocalDate TODAY = LocalDate.of(2026, 10, 18);

    private final List<Transaction> rows = new ArrayList<>();
    private final List<ShareLink> links = new ArrayList<>();
    private final List<PeopleLedger.SplitView> splits = new ArrayList<>();
    private final List<SplitRule> rules = new ArrayList<>();
    private final List<LoanEntry> entries = new ArrayList<>();
    private final Set<String> acks = new HashSet<>();
    private final Set<String> family = new HashSet<>();
    private final Set<String> repaymentKeys = new HashSet<>();
    private final Set<String> kindSenderKeys = new HashSet<>();
    /** The new kinds this app asks for (Part 3): empty is an older app. */
    private final Set<String> also = new HashSet<>();
    private final Map<String, String> names = new java.util.HashMap<>();
    private final Map<UUID, String> categories = new HashMap<>(Map.of(
            RENT, "Rent", FOOD, "Food", REPAY, "Friend Repayment", TRANSFER, "Personal Transfer"));

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key, UUID category, boolean manual) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(category);
        t.setCategoryManuallySet(manual);
        t.setDescription("UPI/" + key);
        rows.add(t);
        return t;
    }

    private Transaction credit(int amount, LocalDate date, String key, UUID category) {
        return row(Transaction.Type.INCOME, amount, date, key, category, true);
    }

    private Transaction debit(int amount, LocalDate date, String key, UUID category) {
        return row(Transaction.Type.EXPENSE, amount, date, key, category, false);
    }

    private LoanEntry entry(Transaction t, LoanEntry.Direction d) {
        LoanEntry e = new LoanEntry(USER, t.getCounterpartyKey(), t.getId(), d, t.getAmount());
        ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
        entries.add(e);
        return e;
    }

    private com.finora.util.PayeeJoins joins = com.finora.util.PayeeJoins.NONE;

    private PeopleSuggestions.PeopleSuggestionsResult build() {
        PeopleLedger ledger = PeopleLedger.build(rows, links, rules, entries, splits, repaymentKeys,
                com.finora.util.UserZone.DEFAULT, joins);
        return PeopleSuggestions.build(new PeopleSuggestions.Input(ledger, rows, categories, acks, family,
                rules, entries, repaymentKeys, TODAY, kindSenderKeys, also, names));
    }

    private List<String> kinds() {
        return build().items().stream().map(PeopleSuggestions.Suggestion::kind).toList();
    }

    @Test
    void shareCheckOnSpendingCategory() {
        debit(30000, TODAY.minusDays(5), "vpa:owner.b", RENT);
        Transaction c = credit(7500, TODAY.minusDays(3), "vpa:flatmate.a", RENT);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("SHARE_CHECK");
        assertThat(s.txnId()).isEqualTo(c.getId());
        assertThat(s.ackKey()).isEqualTo(c.getId().toString());
        assertThat(s.category()).isEqualTo("Rent");
    }

    @Test
    void shareCheckFromAnUnclearSenderIsNotTrackable() {
        debit(30000, TODAY.minusDays(5), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusDays(3), "cut:abc", RENT);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("SHARE_CHECK");
        assertThat(s.trackable()).isFalse();
    }

    @Test
    void shareCheckFromAClearSenderIsTrackable() {
        debit(30000, TODAY.minusDays(5), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusDays(3), "vpa:friend.k", RENT);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("SHARE_CHECK");
        assertThat(s.trackable()).isTrue();
    }

    @Test
    void shareCheckOnRepaymentWithNoEarlierPayment() {
        credit(500, TODAY.minusDays(2), "vpa:friend.k", REPAY);
        assertThat(kinds()).containsExactly("SHARE_CHECK");
    }

    /** Like "lent?": only recent credits are asked about, never a backlog of a user's whole history. */
    @Test
    void shareCheckOnlyForCreditsInTheLast90Days() {
        credit(500, TODAY.minusDays(91), "vpa:friend.k", REPAY);
        assertThat(kinds()).doesNotContain("SHARE_CHECK");
        rows.clear();
        credit(500, TODAY.minusDays(90), "vpa:friend.k", REPAY);
        assertThat(kinds()).containsExactly("SHARE_CHECK");
    }

    @Test
    void paybackCheckOnlyForCreditsInTheLast90Days() {
        Transaction lent = debit(2000, TODAY.minusDays(150), "vpa:friend.k", null);
        entry(lent, LoanEntry.Direction.LENT);
        credit(500, TODAY.minusDays(91), "vpa:friend.k", null);
        assertThat(kinds()).doesNotContain("PAYBACK_CHECK");
    }

    /** "Yes, paid back" marks the earlier payment lent first; a payment others paid shares of is
     *  refused as lent (PEOPLE_BILL_ALREADY_SHARED), so it is never the one offered. */
    @Test
    void paybackCheckNeverPairsWithAPaymentThatHasShares() {
        Transaction out = debit(2000, TODAY.minusDays(30), "vpa:friend.k", null);
        Transaction share = credit(500, TODAY.minusDays(29), "vpa:flatmate.a", null);
        links.add(new ShareLink(USER, share.getId(), out.getId(), BigDecimal.valueOf(500)));
        credit(2000, TODAY, "vpa:friend.k", null);
        assertThat(build().items()).noneMatch(i -> i.kind().equals("PAYBACK_CHECK") && out.getId().equals(i.relatedTxnId()));
    }

    /** A bill with a loan answer on it is refused as a share's bill (PEOPLE_ALREADY_LENT), even once
     *  the loan was let go and it counts as spending again, so the share question never offers it. */
    @Test
    void shareCheckNeverOffersABillWithALoanAnswer() {
        Transaction lent = debit(3000, TODAY.minusDays(5), "vpa:friend.k", RENT);
        entry(lent, LoanEntry.Direction.LENT);
        entry(lent, LoanEntry.Direction.LET_GO);
        Transaction rent = debit(30000, TODAY.minusDays(4), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusDays(3), "vpa:flatmate.a", RENT);
        PeopleSuggestions.Suggestion s = build().items().stream().filter(i -> i.kind().equals("SHARE_CHECK")).findFirst().orElseThrow();
        assertThat(s.bills()).extracting(PeopleSuggestions.BillOption::billId).contains(rent.getId()).doesNotContain(lent.getId());
    }

    @Test
    void noShareCheckOnRepaymentWithAnEarlierPayment() {
        debit(500, TODAY.minusDays(20), "vpa:friend.k", TRANSFER);
        credit(500, TODAY.minusDays(2), "vpa:friend.k", REPAY);
        assertThat(kinds()).doesNotContain("SHARE_CHECK");
    }

    /** Money the user already said what it is (a kind on the payment or on its sender) is not asked about. */
    @Test
    void noQuestionAboutACreditTheUserGaveAKind() {
        Transaction row = row(Transaction.Type.INCOME, 800, TODAY.minusDays(1), "vpa:mother.m", null, false);
        row.setDescription("UPI/vpa:mother.m/rent");
        kindSenderKeys.add("vpa:mother.m");
        assertThat(kinds()).isEmpty();
        kindSenderKeys.clear();
        row.setInflowKindId(UUID.randomUUID());
        assertThat(kinds()).isEmpty();
    }

    @Test
    void shareCheckOnNoteWord() {
        Transaction c = row(Transaction.Type.INCOME, 800, TODAY.minusDays(1), "vpa:friend.k", null, false);
        c.setDescription("UPI/vpa:friend.k/dinner share");
        assertThat(kinds()).containsExactly("SHARE_CHECK");
    }

    @Test
    void noShareCheckWhenLinked() {
        Transaction bill = debit(30000, TODAY.minusDays(5), "vpa:owner.b", RENT);
        Transaction c = credit(7500, TODAY.minusDays(3), "vpa:flatmate.a", RENT);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(7500)));
        assertThat(kinds()).doesNotContain("SHARE_CHECK");
    }

    /** A credit bigger than the bill it was linked to: the part left over is asked about. */
    @Test
    void leftoverCheckWhenACreditIsBiggerThanItsBill() {
        Transaction bill = debit(1000, TODAY.minusDays(5), "vpa:owner.b", FOOD);
        Transaction c = credit(1500, TODAY.minusDays(3), "vpa:friend.k", FOOD);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(1000)));
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("LEFTOVER_CHECK");
        assertThat(s.txnId()).isEqualTo(c.getId());
        assertThat(s.amount()).isEqualByComparingTo("500");
        assertThat(s.ackKey()).isEqualTo(c.getId().toString());
    }

    /** Part 7: a friend who paid more than their part of a split bill is asked about the extra. */
    @Test
    void leftoverCheckForTheExtraBeyondASplitPart() {
        Transaction bill = debit(3000, TODAY.minusDays(5), "vpa:cafe.x", FOOD);
        Transaction c = credit(1500, TODAY.minusDays(3), "vpa:friend.k", FOOD);
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(new PeopleLedger.PartView(UUID.randomUUID(),
                "vpa:friend.k", 0, BigDecimal.valueOf(1200), false,
                List.of(new PeopleLedger.PayView(c.getId(), BigDecimal.valueOf(1500), null))))));
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("LEFTOVER_CHECK");
        assertThat(s.txnId()).isEqualTo(c.getId());
        assertThat(s.amount()).isEqualByComparingTo("300");
    }

    /** Part 7: a credit that paid exactly a part is answered; nothing more is asked about it. */
    @Test
    void noQuestionOnACreditThatPaidExactlyASplitPart() {
        Transaction bill = debit(3000, TODAY.minusDays(5), "vpa:cafe.x", FOOD);
        Transaction c = credit(1200, TODAY.minusDays(3), "vpa:friend.k", FOOD);
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(new PeopleLedger.PartView(UUID.randomUUID(),
                "vpa:friend.k", 0, BigDecimal.valueOf(1200), false,
                List.of(new PeopleLedger.PayView(c.getId(), BigDecimal.valueOf(1200), null))))));
        assertThat(build().items()).noneMatch(i -> c.getId().equals(i.txnId()));
    }

    @Test
    void noLeftoverCheckOnceTheLeftoverIsAnswered() {
        Transaction bill = debit(1000, TODAY.minusDays(5), "vpa:owner.b", FOOD);
        Transaction c = credit(1500, TODAY.minusDays(3), "vpa:friend.k", FOOD);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(1000)));
        LoanEntry e = new LoanEntry(USER, "vpa:friend.k", c.getId(), LoanEntry.Direction.PAID_BACK, BigDecimal.valueOf(500));
        ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
        entries.add(e);
        assertThat(kinds()).doesNotContain("LEFTOVER_CHECK");
    }

    @Test
    void billsListedBeforeThenAfter() {
        Transaction after = debit(2000, TODAY.minusDays(1), "vpa:shop.x", FOOD);
        Transaction before = debit(30000, TODAY.minusDays(9), "vpa:owner.b", RENT);
        debit(100, TODAY.minusDays(30), "vpa:shop.y", FOOD);
        credit(7500, TODAY.minusDays(4), "vpa:flatmate.a", RENT);
        List<PeopleSuggestions.BillOption> bills = build().items().get(0).bills();
        // Same category first, then the rest; within each, before the credit then after.
        assertThat(bills).extracting(PeopleSuggestions.BillOption::billId).containsExactly(before.getId(), after.getId());
    }

    @Test
    void lentCheckAfter30DaysOnly() {
        debit(2000, TODAY.minusDays(29), "vpa:friend.k", null);
        assertThat(kinds()).doesNotContain("LENT_CHECK");
        rows.clear();
        debit(2000, TODAY.minusDays(30), "vpa:friend.k", null);
        assertThat(kinds()).containsExactly("LENT_CHECK");
    }

    /** Only recent payments are asked about: a long history of payments to people is not a backlog of questions. */
    @Test
    void lentCheckOnlyForPaymentsInTheLast90Days() {
        debit(2000, TODAY.minusDays(91), "vpa:friend.k", null);
        assertThat(kinds()).doesNotContain("LENT_CHECK");
        rows.clear();
        debit(2000, TODAY.minusDays(90), "vpa:friend.k", null);
        assertThat(kinds()).containsExactly("LENT_CHECK");
    }

    /** A transfer, refund or reversal is not money spent on or sent to someone: never asked about,
     *  never offered as a bill (the server would refuse to link it). */
    @Test
    void pairedRowsAreNeverAskedAboutNorOfferedAsBills() {
        Transaction transfer = debit(2000, TODAY.minusDays(40), "vpa:friend.k", null);
        transfer.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        Transaction refund = credit(7500, TODAY.minusDays(3), "vpa:flatmate.a", RENT);
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        assertThat(kinds()).isEmpty();

        rows.clear();
        Transaction pairedBill = debit(30000, TODAY.minusDays(5), "vpa:owner.b", RENT);
        pairedBill.setReconciliationStatus(Transaction.ReconciliationStatus.REVERSAL);
        Transaction realBill = debit(30000, TODAY.minusDays(6), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusDays(3), "vpa:flatmate.a", RENT);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("SHARE_CHECK");
        assertThat(s.bills()).extracting(PeopleSuggestions.BillOption::billId).containsExactly(realBill.getId());
    }

    @Test
    void atMostTwoLentChecksAtOnce() {
        for (int i = 0; i < 4; i++) debit(2000, TODAY.minusDays(31 + i), "vpa:friend." + i, null);
        assertThat(kinds()).containsExactly("LENT_CHECK", "LENT_CHECK");
    }

    @Test
    void noLentCheckWhenMoneyCameBack() {
        Transaction d = debit(2000, TODAY.minusDays(40), "vpa:friend.k", null);
        credit(2000, d.getTxnDate().plusDays(10), "vpa:friend.k", REPAY);
        assertThat(kinds()).doesNotContain("LENT_CHECK");
    }

    @Test
    void noLentCheckForFamily() {
        debit(2000, TODAY.minusDays(40), "vpa:mother.m", null);
        family.add("vpa:mother.m");
        assertThat(kinds()).doesNotContain("LENT_CHECK");
    }

    @Test
    void noLentCheckForRepeatingPayment() {
        for (int m = 0; m < 3; m++) debit(9000, TODAY.minusMonths(m + 1).withDayOfMonth(1), "vpa:owner.b", RENT);
        assertThat(kinds()).doesNotContain("LENT_CHECK");
    }

    /** "I got cash for this" files the payment as Cash Withdrawal: neither "lent?" nor "paying back?" is asked again. */
    @Test
    void noLoanQuestionOnceTheUserSaysTheyGotCashForIt() {
        also.add("REPAY_CHECK");
        UUID cash = UUID.randomUUID();
        categories.put(cash, "Cash Withdrawal");
        Transaction lent = debit(2000, TODAY.minusDays(40), "vpa:friend.a", null);
        borrowed(500, TODAY.minusDays(10));
        Transaction repaid = debit(500, TODAY.minusDays(2), "vpa:friend.k", null);
        assertThat(kinds()).containsExactlyInAnyOrder("LENT_CHECK", "REPAY_CHECK");
        for (Transaction t : List.of(lent, repaid)) {
            t.setCategoryId(cash);
            t.setCategoryManuallySet(true);
        }
        assertThat(kinds()).isEmpty();
    }

    /** Nobody owed anybody for the notes, so money that person sends later is not them paying it back. */
    @Test
    void aPaymentTheUserGotCashForIsNeverOfferedAsTheLoanBeingPaidBack() {
        UUID cash = UUID.randomUUID();
        categories.put(cash, "Cash Withdrawal");
        Transaction swap = debit(2000, TODAY.minusDays(40), "vpa:friend.k", cash);
        credit(2000, TODAY.minusDays(5), "vpa:friend.k", null);
        // Filed there by Fynora's own guess, it may still have been a loan.
        assertThat(kinds()).contains("PAYBACK_CHECK");
        swap.setCategoryManuallySet(true);
        assertThat(kinds()).doesNotContain("PAYBACK_CHECK");
        Transaction loan = debit(900, TODAY.minusDays(60), "vpa:friend.k", null);
        assertThat(build().items()).filteredOn(i -> i.kind().equals("PAYBACK_CHECK")).singleElement()
                .satisfies(i -> assertThat(i.relatedTxnId()).isEqualTo(loan.getId()));
    }

    /** Situation 8: the user's own rent share sent to the flatmate who pays the owner is Rent, not a loan. */
    @Test
    void noLentCheckWhenTheUserFiledItAsSpending() {
        Transaction d = debit(9000, TODAY.minusDays(40), "vpa:flatmate.a", RENT);
        d.setCategoryManuallySet(true);
        assertThat(kinds()).doesNotContain("LENT_CHECK");
    }

    @Test
    void paybackCheckWhenOwed() {
        Transaction lent = debit(2000, TODAY.minusDays(40), "vpa:friend.k", null);
        entry(lent, LoanEntry.Direction.LENT);
        Transaction back = credit(1500, TODAY.minusDays(2), "vpa:friend.k", null);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("PAYBACK_CHECK");
        assertThat(s.txnId()).isEqualTo(back.getId());
        assertThat(s.owed()).isEqualByComparingTo("2000");
    }

    @Test
    void paybackCheckForUnansweredPaymentWithin180Days() {
        Transaction out = debit(2000, TODAY.minusDays(180), "vpa:friend.k", null);
        credit(2000, TODAY, "vpa:friend.k", null);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("PAYBACK_CHECK");
        assertThat(s.relatedTxnId()).isEqualTo(out.getId());
        rows.clear();
        debit(2000, TODAY.minusDays(181), "vpa:friend.k", null);
        credit(2000, TODAY, "vpa:friend.k", null);
        assertThat(kinds()).doesNotContain("PAYBACK_CHECK");
    }

    @Test
    void settleAfter60Days() {
        Transaction lent = debit(2000, TODAY.minusDays(59), "vpa:friend.k", null);
        entry(lent, LoanEntry.Direction.LENT);
        assertThat(kinds()).doesNotContain("SETTLE");
        rows.clear();
        entries.clear();
        Transaction older = debit(2000, TODAY.minusDays(60), "vpa:friend.k", null);
        LoanEntry e = entry(older, LoanEntry.Direction.LENT);
        PeopleSuggestions.Suggestion s = build().items().get(0);
        assertThat(s.kind()).isEqualTo("SETTLE");
        assertThat(s.ackKey()).isEqualTo("vpa:friend.k|" + e.getId());
    }

    /** Part 8: a name the user gave is the label on every question about them, "settle it" included,
     *  which finds its label by key rather than from a payment. */
    @Test
    void aGivenNameLabelsEveryQuestion() {
        Transaction older = debit(2000, TODAY.minusDays(60), "vpa:friend.k", null);
        entry(older, LoanEntry.Direction.LENT);
        Transaction back = credit(500, TODAY.minusDays(1), "vpa:friend.k", null);
        names.put("vpa:friend.k", "Kiran");

        assertThat(build().items()).filteredOn(i -> "vpa:friend.k".equals(i.personKey()))
                .extracting(PeopleSuggestions.Suggestion::kind).contains("SETTLE");
        assertThat(build().items()).filteredOn(i -> "vpa:friend.k".equals(i.personKey()))
                .allSatisfy(i -> assertThat(i.label()).isEqualTo("Kiran"));
        assertThat(back.getId()).isNotNull();

        names.clear();
        assertThat(build().items()).filteredOn(i -> "vpa:friend.k".equals(i.personKey()))
                .noneSatisfy(i -> assertThat(i.label()).isEqualTo("Kiran"));
    }

    // ---- Part 13: due dates ----

    private LoanEntry lentDue(int daysAgo, LocalDate due) {
        Transaction lent = debit(2000, TODAY.minusDays(daysAgo), "vpa:friend.k", null);
        LoanEntry e = entry(lent, LoanEntry.Direction.LENT);
        e.setDueDate(due);
        return e;
    }

    private List<PeopleSuggestions.Suggestion> settles() {
        return build().items().stream().filter(i -> i.kind().startsWith("SETTLE")).toList();
    }

    /** Asked the day after the due date, not on it, with the date on the question and in its ack. */
    @Test
    void settleAskedTheDayAfterTheDueDate() {
        LoanEntry e = lentDue(10, TODAY);
        assertThat(settles()).isEmpty();
        e.setDueDate(TODAY.minusDays(1));
        PeopleSuggestions.Suggestion s = settles().get(0);
        assertThat(s.kind()).isEqualTo("SETTLE");
        assertThat(s.dueDate()).isEqualTo(TODAY.minusDays(1));
        assertThat(s.ackKey()).isEqualTo("vpa:friend.k|" + e.getId() + "|due:" + TODAY.minusDays(1));
    }

    /** A due date still ahead holds the question back, even past 60 days. */
    @Test
    void aDueDateAheadHoldsTheQuestionBack() {
        lentDue(90, TODAY.plusDays(10));
        assertThat(settles()).isEmpty();
    }

    /** One loan due far ahead does not hold back another, undated and 61 days old. */
    @Test
    void undatedOldLoanStillAsksBesideAFarDueDate() {
        lentDue(5, TODAY.plusDays(100));
        LoanEntry old = lentDue(61, null);
        ReflectionTestUtils.setField(old, "createdAt", Instant.now().minusSeconds(60));
        PeopleSuggestions.Suggestion s = settles().get(0);
        assertThat(s.dueDate()).isNull();
        assertThat(s.ackKey()).doesNotContain("|due:");
    }

    /** Clearing the date puts the loan back on the 60 days. */
    @Test
    void clearedDueDateFallsBackToSixtyDays() {
        LoanEntry e = lentDue(61, TODAY.plusDays(30));
        assertThat(settles()).isEmpty();
        e.setDueDate(null);
        assertThat(settles()).hasSize(1);
        assertThat(settles().get(0).ackKey()).isEqualTo("vpa:friend.k|" + e.getId());
    }

    /** "Keep waiting" before a due date was set stays answered while none has passed; a passed one asks again. */
    @Test
    void aPassedDueDateAsksAgainAfterKeepWaiting() {
        LoanEntry e = lentDue(70, null);
        acks.add("SETTLE|vpa:friend.k|" + e.getId());
        assertThat(settles()).isEmpty();
        e.setDueDate(TODAY.minusDays(2));
        assertThat(settles()).hasSize(1);
        acks.add("SETTLE|vpa:friend.k|" + e.getId() + "|due:" + TODAY.minusDays(2));
        assertThat(settles()).isEmpty();
        e.setDueDate(TODAY.minusDays(1));
        assertThat(settles()).hasSize(1);
    }

    /** What the user borrowed asks "paid them in cash?" on its due date's next day as well. */
    @Test
    void borrowedDueDateAsksSettleOwed() {
        also.add("SETTLE_OWED");
        Transaction in = credit(3000, TODAY.minusDays(5), "vpa:friend.k", null);
        LoanEntry e = entry(in, LoanEntry.Direction.BORROWED);
        e.setDueDate(TODAY.minusDays(1));
        PeopleSuggestions.Suggestion s = settles().get(0);
        assertThat(s.kind()).isEqualTo("SETTLE_OWED");
        assertThat(s.dueDate()).isEqualTo(TODAY.minusDays(1));
    }

    /** A split part's due date: asked the day after it, and it reaches the person its key is joined to. */
    @Test
    void dueDateFollowsJoinedPerson() {
        joins = com.finora.util.PayeeJoins.of(List.of(new com.finora.entity.PayeeJoin(USER, "vpa:asha.new", "vpa:asha.old", null)));
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        UUID partId = UUID.randomUUID();
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(new PeopleLedger.PartView(partId,
                "vpa:asha.new", 0, BigDecimal.valueOf(800), false, List.of(), BigDecimal.ZERO, TODAY.minusDays(1)))));
        PeopleLedger ledger = PeopleLedger.build(rows, links, rules, entries, splits, repaymentKeys,
                com.finora.util.UserZone.DEFAULT, joins);
        PeopleLedger.OpenItem open = ledger.openItems("vpa:asha.old").get(0);
        assertThat(open.partId()).isEqualTo(partId);
        assertThat(open.dueDate()).isEqualTo(TODAY.minusDays(1));
        PeopleSuggestions.Suggestion s = settles().get(0);
        assertThat(s.personKey()).isEqualTo("vpa:asha.old");
        assertThat(s.dueDate()).isEqualTo(TODAY.minusDays(1));
    }

    @Test
    void settleSilencedUntilBalanceChanges() {
        Transaction lent = debit(2000, TODAY.minusDays(90), "vpa:friend.k", null);
        LoanEntry e = entry(lent, LoanEntry.Direction.LENT);
        acks.add("SETTLE|vpa:friend.k|" + e.getId());
        assertThat(kinds()).doesNotContain("SETTLE");
        Transaction back = credit(500, TODAY.minusDays(80), "vpa:friend.k", null);
        LoanEntry newer = entry(back, LoanEntry.Direction.PAID_BACK);
        ReflectionTestUtils.setField(newer, "createdAt", Instant.now().plusSeconds(60));
        assertThat(kinds()).contains("SETTLE");
    }

    @Test
    void everyMonthNeedsAnotherMonth() {
        Transaction bill = debit(30000, TODAY.minusDays(10), "vpa:owner.b", RENT);
        Transaction c = credit(7500, TODAY.minusDays(8), "vpa:flatmate.a", RENT);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(7500)));
        assertThat(kinds()).doesNotContain("EVERY_MONTH");
        debit(30000, TODAY.minusDays(40), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusDays(38), "vpa:flatmate.a", RENT);
        PeopleSuggestions.Suggestion s = build().items().stream().filter(i -> i.kind().equals("EVERY_MONTH")).findFirst().orElseThrow();
        assertThat(s.ackKey()).isEqualTo("vpa:flatmate.a|" + RENT);
        assertThat(s.txnId()).isEqualTo(c.getId());
        assertThat(s.relatedTxnId()).isEqualTo(bill.getId());
    }

    /** "Every month" is refused by the server when the bill names no payee and has no merchant to
     *  match next month's bill by (PeopleService.addSplitRule), so it is not offered then. */
    @Test
    void everyMonthNotOfferedWhenTheBillNamesNoPayeeAndNoMerchant() {
        Transaction bill = debit(30000, TODAY.minusDays(10), "cut:abc", RENT);
        Transaction c = credit(7500, TODAY.minusDays(8), "vpa:flatmate.a", RENT);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(7500)));
        debit(30000, TODAY.minusDays(40), "cut:abc", RENT);
        credit(7500, TODAY.minusDays(38), "vpa:flatmate.a", RENT);
        assertThat(kinds()).doesNotContain("EVERY_MONTH");
    }

    @Test
    void everyMonthOfferedForAnUnclearPayeeWithAMerchantName() {
        Transaction bill = debit(30000, TODAY.minusDays(10), "cut:abc", RENT);
        bill.setMerchant("Sample Owner");
        Transaction c = credit(7500, TODAY.minusDays(8), "vpa:flatmate.a", RENT);
        links.add(new ShareLink(USER, c.getId(), bill.getId(), BigDecimal.valueOf(7500)));
        debit(30000, TODAY.minusDays(40), "cut:abc", RENT);
        credit(7500, TODAY.minusDays(38), "vpa:flatmate.a", RENT);
        assertThat(kinds()).contains("EVERY_MONTH");
    }

    @Test
    void acknowledgedItemsRemoved() {
        Transaction c = credit(500, TODAY.minusDays(2), "vpa:friend.k", REPAY);
        acks.add("SHARE_CHECK|" + c.getId());
        assertThat(kinds()).isEmpty();
    }

    @Test
    void expectedShareLateAfterUsualDay() {
        rules.add(new SplitRule(USER, "vpa:flatmate.a", RENT, "vpa:owner.b", null));
        debit(30000, TODAY.minusMonths(1).withDayOfMonth(1), "vpa:owner.b", RENT);
        credit(7500, TODAY.minusMonths(1).withDayOfMonth(4), "vpa:flatmate.a", RENT);
        PeopleSuggestions.ExpectedShare e = build().expected().get(0);
        assertThat(e.usualAmount()).isEqualByComparingTo("7500");
        assertThat(e.usualDay()).isEqualTo(4);
        assertThat(e.late()).isTrue();
    }

    @Test
    void quietForUserWithNoPersonRows() {
        Transaction shop = debit(500, TODAY.minusDays(40), "vpa:shop.x", FOOD);
        shop.setCounterpartyType(CounterpartyType.BUSINESS);
        assertThat(build().items()).isEmpty();
        assertThat(build().expected()).isEmpty();
    }

    @Test
    void atMostFive() {
        for (int i = 0; i < 8; i++) credit(500, TODAY.minusDays(i + 1), "vpa:friend." + i, REPAY);
        assertThat(build().items()).hasSize(5);
    }

    // ---- the user owes: repaying and settling (Part 3) ----

    private Transaction borrowed(int amount, LocalDate date) {
        Transaction c = credit(amount, date, "vpa:friend.k", null);
        entry(c, LoanEntry.Direction.BORROWED);
        return c;
    }

    @Test
    void repayCheckReplacesLentCheckWhenTheUserOwes() {
        also.addAll(Set.of("REPAY_CHECK", "SETTLE_OWED"));
        borrowed(500, TODAY.minusDays(40));
        Transaction out = debit(300, TODAY.minusDays(35), "vpa:friend.k", null);
        assertThat(build().items()).singleElement().satisfies(s -> {
            assertThat(s.kind()).isEqualTo("REPAY_CHECK");
            assertThat(s.txnId()).isEqualTo(out.getId());
            assertThat(s.owed()).isEqualByComparingTo("500");
        });
    }

    /** Paying back needs no month's wait to see whether money comes back, as "lent?" does. */
    @Test
    void repayCheckNeedsNoWait() {
        also.add("REPAY_CHECK");
        borrowed(500, TODAY.minusDays(10));
        debit(500, TODAY.minusDays(2), "vpa:friend.k", null);
        assertThat(kinds()).containsExactly("REPAY_CHECK");
    }

    /** An older app does not know the new kinds and would crash on one: it gets today's questions. */
    @Test
    void newKindsOnlyWhenAsked() {
        borrowed(500, TODAY.minusDays(61));
        debit(300, TODAY.minusDays(35), "vpa:friend.k", null);
        assertThat(kinds()).containsExactly("LENT_CHECK");
    }

    @Test
    void settleOwedAfterTheWait() {
        also.add("SETTLE_OWED");
        borrowed(500, TODAY.minusDays(10));
        assertThat(kinds()).isEmpty();
        rows.clear();
        entries.clear();
        borrowed(500, TODAY.minusDays(61));
        assertThat(build().items()).singleElement().satisfies(s -> {
            assertThat(s.kind()).isEqualTo("SETTLE_OWED");
            assertThat(s.owed()).isEqualByComparingTo("500");
            assertThat(s.personKey()).isEqualTo("vpa:friend.k");
        });
    }

    @Test
    void noRepayOrSettleQuestionsAboutFamily() {
        also.addAll(Set.of("REPAY_CHECK", "SETTLE_OWED"));
        family.add("vpa:friend.k");
        borrowed(500, TODAY.minusDays(61));
        debit(300, TODAY.minusDays(2), "vpa:friend.k", null);
        assertThat(kinds()).isEmpty();
    }

    // ---- Part 7b: money in that may pay a split part ----

    private static final String RAHUL = "vpa:rahul.k";
    private static final String TYPED = PersonKeys.TYPED_PREFIX + "4b7e2c1a-0000-0000-0000-000000000001";

    private PeopleLedger.PartView splitOf(Transaction bill, String key, int amount) {
        PeopleLedger.PartView part = new PeopleLedger.PartView(UUID.randomUUID(), key, 0, BigDecimal.valueOf(amount), false, List.of());
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(part)));
        return part;
    }

    private PeopleSuggestions.Suggestion only(UUID creditId) {
        List<PeopleSuggestions.Suggestion> about = build().items().stream().filter(i -> creditId.equals(i.txnId())).toList();
        assertThat(about).hasSize(1);
        return about.get(0);
    }

    @Test
    void partCheckForMoneyFromSomeoneWithAnOpenPart_anyAmount() {
        also.add("PART_CHECK");
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        PeopleLedger.PartView part = splitOf(bill, RAHUL, 1200);
        Transaction c = credit(1000, TODAY.minusDays(3), RAHUL, REPAY);

        PeopleSuggestions.Suggestion s = only(c.getId());
        assertThat(s.kind()).isEqualTo("PART_CHECK");
        assertThat(s.relatedTxnId()).isEqualTo(bill.getId());
        assertThat(s.amount()).isEqualByComparingTo("1000");
        assertThat(s.owed()).isEqualByComparingTo("1200");
        assertThat(s.category()).isEqualTo("Food");
        assertThat(s.part().partId()).isEqualTo(part.partId());
        assertThat(s.part().personKey()).isEqualTo(RAHUL);
        assertThat(s.part().samePerson()).isTrue();
        assertThat(s.part().canJoin()).isFalse();
        assertThat(s.part().billDate()).isEqualTo(bill.getTxnDate());
    }

    @Test
    void anOlderAppGetsTheQuestionItAlreadyKnows() {
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        splitOf(bill, RAHUL, 1200);
        Transaction c = credit(1000, TODAY.minusDays(3), RAHUL, REPAY);

        // The question this money got before Part 7b ("Friend Repayment", nothing sent to them before).
        assertThat(only(c.getId()).kind()).isEqualTo("SHARE_CHECK");
    }

    @Test
    void partCheckOnlyWithinFourteenDaysEitherSideOfTheBill() {
        also.add("PART_CHECK");
        Transaction bill = debit(3000, TODAY.minusDays(30), "vpa:cafe.x", FOOD);
        splitOf(bill, RAHUL, 1200);
        Transaction before = credit(400, TODAY.minusDays(44), RAHUL, REPAY);
        Transaction after = credit(400, TODAY.minusDays(16), RAHUL, REPAY);
        Transaction tooEarly = credit(400, TODAY.minusDays(45), RAHUL, REPAY);
        Transaction tooLate = credit(400, TODAY.minusDays(15), RAHUL, REPAY);

        List<PeopleSuggestions.Suggestion> items = build().items();
        assertThat(items).filteredOn(i -> i.kind().equals("PART_CHECK")).extracting(PeopleSuggestions.Suggestion::txnId)
                .containsExactlyInAnyOrder(before.getId(), after.getId())
                .doesNotContain(tooEarly.getId(), tooLate.getId());
    }

    @Test
    void aTypedInPersonsPartMatchesMoneyFromAnyIdOnlyAtTheExactAmount() {
        also.add("PART_CHECK");
        names.put(TYPED, "Asha");
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        PeopleLedger.PartView part = splitOf(bill, TYPED, 800);
        Transaction exact = credit(800, TODAY.minusDays(3), "vpa:asha.new", REPAY);
        Transaction near = credit(799, TODAY.minusDays(4), "vpa:someone.x", REPAY);

        PeopleSuggestions.Suggestion s = only(exact.getId());
        assertThat(s.kind()).isEqualTo("PART_CHECK");
        assertThat(s.personKey()).isEqualTo("vpa:asha.new");
        assertThat(s.part().partId()).isEqualTo(part.partId());
        assertThat(s.part().label()).isEqualTo("Asha");
        assertThat(s.part().samePerson()).isFalse();
        assertThat(s.part().canJoin()).isTrue();
        assertThat(build().items()).noneMatch(i -> i.kind().equals("PART_CHECK") && near.getId().equals(i.txnId()));
    }

    @Test
    void noJoinOfferedWhenTheSenderIsAlreadyJoinedToSomeone() {
        also.add("PART_CHECK");
        joins = com.finora.util.PayeeJoins.of(List.of(new com.finora.entity.PayeeJoin(USER, "vpa:asha.new", "vpa:asha.old", null)));
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        splitOf(bill, TYPED, 800);
        Transaction exact = credit(800, TODAY.minusDays(3), "vpa:asha.new", REPAY);

        PeopleSuggestions.Suggestion s = only(exact.getId());
        assertThat(s.kind()).isEqualTo("PART_CHECK");
        // Joining now would quietly take their whole group along; the join screen shows that, this row does not.
        assertThat(s.part().canJoin()).isFalse();
    }

    @Test
    void aClearPersonsPartIsNotOfferedMoneyFromSomeoneElse() {
        also.add("PART_CHECK");
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        splitOf(bill, RAHUL, 800);
        Transaction c = credit(800, TODAY.minusDays(3), "vpa:priya.k", REPAY);

        assertThat(build().items()).noneMatch(i -> i.kind().equals("PART_CHECK"));
    }

    @Test
    void theNearestBillsPartIsOffered() {
        also.add("PART_CHECK");
        Transaction older = debit(1000, TODAY.minusDays(20), "vpa:cafe.x", FOOD);
        Transaction newer = debit(1000, TODAY.minusDays(8), "vpa:cafe.y", FOOD);
        splitOf(older, RAHUL, 500);
        PeopleLedger.PartView near = splitOf(newer, RAHUL, 500);
        Transaction c = credit(500, TODAY.minusDays(7), RAHUL, REPAY);

        assertThat(only(c.getId()).part().partId()).isEqualTo(near.partId());
    }

    @Test
    void noPartCheckOnceThePartIsPaid_orTheMoneyAnswered() {
        also.add("PART_CHECK");
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        Transaction paid = credit(1200, TODAY.minusDays(5), RAHUL, REPAY);
        splits.add(new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(new PeopleLedger.PartView(UUID.randomUUID(),
                RAHUL, 0, BigDecimal.valueOf(1200), false, List.of(new PeopleLedger.PayView(paid.getId(), BigDecimal.valueOf(1200), null))))));
        Transaction later = credit(300, TODAY.minusDays(3), RAHUL, REPAY);

        assertThat(build().items()).noneMatch(i -> i.kind().equals("PART_CHECK"));
        assertThat(build().items()).noneMatch(i -> paid.getId().equals(i.txnId()));
        assertThat(later).isNotNull();
    }

    @Test
    void gotItOnAPartCheckFallsBackToTheUsualQuestion() {
        also.add("PART_CHECK");
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        PeopleLedger.PartView part = splitOf(bill, RAHUL, 1200);
        Transaction c = credit(1000, TODAY.minusDays(3), RAHUL, REPAY);
        acks.add("PART_CHECK|" + c.getId() + "|" + part.partId());

        assertThat(only(c.getId()).kind()).isEqualTo("SHARE_CHECK");
    }

    @Test
    void noPartCheckForFamily() {
        also.add("PART_CHECK");
        family.add(RAHUL);
        Transaction bill = debit(3000, TODAY.minusDays(10), "vpa:cafe.x", FOOD);
        splitOf(bill, RAHUL, 1200);
        credit(1000, TODAY.minusDays(3), RAHUL, REPAY);

        assertThat(kinds()).doesNotContain("PART_CHECK");
    }
}
