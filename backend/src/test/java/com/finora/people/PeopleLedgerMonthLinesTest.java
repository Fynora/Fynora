package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.ShareLink;
import com.finora.entity.Transaction;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static com.finora.people.PeopleLedger.Line.*;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Part 14: what the ledger takes off each bill's spending and each credit's income, by line. For every
 * row the lines add up to exactly what the figures leave out of it, so "With people" in Reports ties to
 * the spending and income totals.
 */
class PeopleLedgerMonthLinesTest {

    private static final UUID USER = UUID.randomUUID();
    private static final String FRIEND = "vpa:friend.k";
    private static final String RAHUL = "vpa:rahul.k";
    private static final String PRIYA = "vpa:priya.k";
    private static final String CAFE = "vpa:cafe.x";
    private static final String EMPLOYER = "name:acme tech";

    private final List<Transaction> rows = new ArrayList<>();

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        rows.add(t);
        return t;
    }

    private Transaction out(String key, int amount, int day) { return row(Transaction.Type.EXPENSE, amount, LocalDate.of(2026, 11, day), key); }
    private Transaction in(String key, int amount, int day) { return row(Transaction.Type.INCOME, amount, LocalDate.of(2026, 11, day), key); }

    private static LoanEntry entry(Transaction t, LoanEntry.Direction dir, int amount) {
        return new LoanEntry(USER, FRIEND, t == null ? null : t.getId(), dir, BigDecimal.valueOf(amount));
    }
    private static ShareLink link(Transaction credit, Transaction bill, int amount) {
        return new ShareLink(USER, credit.getId(), bill.getId(), BigDecimal.valueOf(amount));
    }
    private static PeopleLedger.PartView part(String key, int position, int amount, boolean letGo, PeopleLedger.PayView... pays) {
        return new PeopleLedger.PartView(UUID.randomUUID(), key, position, BigDecimal.valueOf(amount), letGo, List.of(pays));
    }
    private static PeopleLedger.PayView pay(Transaction credit, int amount) {
        return new PeopleLedger.PayView(credit.getId(), BigDecimal.valueOf(amount), null);
    }

    private PeopleLedger build(Collection<ShareLink> links, Collection<LoanEntry> entries, Set<String> repaymentKeys,
                               PeopleLedger.SplitView... splits) {
        return PeopleLedger.build(rows, links, List.of(), entries, List.of(splits), repaymentKeys,
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);
    }

    private static Map<PeopleLedger.Line, BigDecimal> on(Map<UUID, Map<PeopleLedger.Line, BigDecimal>> lines, Transaction t) {
        return lines.getOrDefault(t.getId(), Map.of());
    }

    @Test
    void aLentPaymentIsLentInFull() {
        Transaction lent = out(FRIEND, 1000, 3);
        PeopleLedger l = build(List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 1000)), Set.of());
        assertThat(on(l.offSpending(), lent)).containsOnlyKeys(LENT);
        assertThat(on(l.offSpending(), lent).get(LENT)).isEqualByComparingTo("1000");
    }

    @Test
    void payingBackWhatYouBorrowedIsItsOwnLine() {
        Transaction borrowed = in(FRIEND, 2000, 2);
        Transaction repaid = out(FRIEND, 2000, 20);
        PeopleLedger l = build(List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 2000),
                entry(repaid, LoanEntry.Direction.REPAID, 2000)), Set.of());
        assertThat(on(l.offSpending(), repaid).get(REPAID)).isEqualByComparingTo("2000");
        assertThat(on(l.offIncome(), borrowed).get(BORROWED)).isEqualByComparingTo("2000");
    }

    @Test
    void aShareLowersTheBillAndLeavesTheCreditOutOfIncome() {
        Transaction rent = out(CAFE, 30000, 1);
        Transaction share = in(RAHUL, 7500, 4);
        PeopleLedger l = build(List.of(link(share, rent, 7500)), List.of(), Set.of());
        assertThat(on(l.offSpending(), rent).get(SHARE_OF_BILL)).isEqualByComparingTo("7500");
        assertThat(on(l.offIncome(), share)).containsOnlyKeys(SHARE_RECEIVED);
        assertThat(on(l.offIncome(), share).get(SHARE_RECEIVED)).isEqualByComparingTo("7500");
    }

    @Test
    void theLeftoverBesideAShareIsNotAnsweredUntilItIs() {
        Transaction bill = out(CAFE, 600, 1);
        Transaction credit = in(RAHUL, 1000, 4);
        PeopleLedger open = build(List.of(link(credit, bill, 600)), List.of(), Set.of());
        assertThat(on(open.offIncome(), credit).get(SHARE_RECEIVED)).isEqualByComparingTo("600");
        assertThat(on(open.offIncome(), credit).get(NOT_ANSWERED)).isEqualByComparingTo("400");

        PeopleLedger answered = build(List.of(link(credit, bill, 600)), List.of(entry(credit, LoanEntry.Direction.PAID_BACK, 400)), Set.of());
        assertThat(on(answered.offIncome(), credit)).containsOnlyKeys(SHARE_RECEIVED, PAID_BACK);
        assertThat(on(answered.offIncome(), credit).get(PAID_BACK)).isEqualByComparingTo("400");
    }

    @Test
    void aSplitBillShowsWhatIsSettledAndWhatIsStillOwed() {
        Transaction dinner = out(CAFE, 3000, 2);
        Transaction fromRahul = in(RAHUL, 600, 5);
        PeopleLedger l = build(List.of(), List.of(), Set.of(), new PeopleLedger.SplitView(UUID.randomUUID(), dinner.getId(),
                List.of(part(RAHUL, 0, 1000, false, pay(fromRahul, 600)), part(PRIYA, 1, 1000, false))));
        assertThat(on(l.offSpending(), dinner).get(SPLIT_SETTLED)).isEqualByComparingTo("600");
        assertThat(on(l.offSpending(), dinner).get(SPLIT_OWED)).isEqualByComparingTo("1400");
        assertThat(on(l.offIncome(), fromRahul)).containsOnlyKeys(PART_PAID);
        assertThat(on(l.offIncome(), fromRahul).get(PART_PAID)).isEqualByComparingTo("600");
    }

    @Test
    void cashOnThePersonPageSettlesAPart() {
        Transaction dinner = out(CAFE, 2000, 2);
        LoanEntry cash = entry(null, LoanEntry.Direction.CASH_SETTLED, 1000);
        ReflectionTestUtils.setField(cash, "personKey", RAHUL);
        PeopleLedger l = build(List.of(), List.of(cash), Set.of(), new PeopleLedger.SplitView(UUID.randomUUID(), dinner.getId(),
                List.of(part(RAHUL, 0, 1000, false))));
        assertThat(on(l.offSpending(), dinner)).containsOnlyKeys(SPLIT_SETTLED);
        assertThat(l.cashSettled()).singleElement().satisfies(c -> {
            assertThat(c.amount()).isEqualByComparingTo("1000");
            assertThat(c.personKey()).isEqualTo(RAHUL);
            assertThat(c.fromUser()).isFalse();
        });
    }

    @Test
    void anOfficeReimbursementIsTheOfficesPartAndWhatThePayoutCarried() {
        Transaction taxi = out(CAFE, 2400, 4);
        Transaction salary = in(EMPLOYER, 80000, 30);
        PeopleLedger l = build(List.of(), List.of(), Set.of(), new PeopleLedger.SplitView(UUID.randomUUID(), taxi.getId(),
                List.of(part(EMPLOYER, 0, 2400, false, pay(salary, 2400))), true));
        assertThat(on(l.offSpending(), taxi)).containsOnlyKeys(OFFICE_PART);
        assertThat(on(l.offSpending(), taxi).get(OFFICE_PART)).isEqualByComparingTo("2400");
        assertThat(on(l.offIncome(), salary)).containsOnlyKeys(OFFICE_PAID);
        assertThat(on(l.offIncome(), salary).get(OFFICE_PAID)).isEqualByComparingTo("2400");
    }

    @Test
    void aLoanLetGoIsLentForWhatCameBackAndSpendingForTheRest() {
        Transaction lent = out(FRIEND, 1000, 3);
        Transaction back = in(FRIEND, 400, 10);
        PeopleLedger l = build(List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 1000),
                entry(back, LoanEntry.Direction.PAID_BACK, 400), entry(lent, LoanEntry.Direction.LET_GO, 600)), Set.of());
        assertThat(on(l.offSpending(), lent)).containsOnlyKeys(LENT);
        assertThat(on(l.offSpending(), lent).get(LENT)).isEqualByComparingTo("400");
        assertThat(l.letGoSpent().get(lent.getId())).isEqualByComparingTo("600");
        assertThat(on(l.offIncome(), back).get(PAID_BACK)).isEqualByComparingTo("400");
    }

    @Test
    void aSenderWhoAlwaysPaysBackIsPaidBackInFull() {
        Transaction lent = out(FRIEND, 500, 3);
        Transaction back = in(FRIEND, 800, 12);
        PeopleLedger l = build(List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500)), Set.of(FRIEND));
        assertThat(on(l.offIncome(), back).get(PAID_BACK)).isEqualByComparingTo("800");
    }

    @Test
    void cashTheUserPaidIsMarkedAsTheirs() {
        Transaction borrowed = in(FRIEND, 900, 2);
        LoanEntry cash = entry(null, LoanEntry.Direction.CASH_SETTLED, 900);
        cash.setCashFromUser(true);
        PeopleLedger l = build(List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 900), cash), Set.of());
        assertThat(l.cashSettled()).singleElement().satisfies(c -> assertThat(c.fromUser()).isTrue());
    }

    /** The tie-out: for every row the ledger touches, its lines add up to what the figures leave out of it. */
    @Test
    void everyRowsLinesAddUpToWhatTheFiguresLeaveOut() {
        Transaction rent = out(CAFE, 30000, 1);
        Transaction share = in(RAHUL, 9000, 4);              // 7500 share, 1500 left over
        Transaction lent = out(FRIEND, 1000, 3);
        Transaction back = in(FRIEND, 400, 10);
        Transaction dinner = out(CAFE, 3000, 2);
        Transaction fromPriya = in(PRIYA, 700, 6);
        Transaction taxi = out(CAFE, 2400, 4);
        Transaction salary = in(EMPLOYER, 80000, 30);
        Transaction borrowed = in(FRIEND, 2500, 8);
        Transaction repaid = out(FRIEND, 1000, 25);
        PeopleLedger l = build(List.of(link(share, rent, 7500)),
                List.of(entry(lent, LoanEntry.Direction.LENT, 1000), entry(back, LoanEntry.Direction.PAID_BACK, 400),
                        entry(lent, LoanEntry.Direction.LET_GO, 600), entry(borrowed, LoanEntry.Direction.BORROWED, 2500),
                        entry(repaid, LoanEntry.Direction.REPAID, 1000)),
                Set.of(),
                new PeopleLedger.SplitView(UUID.randomUUID(), dinner.getId(),
                        List.of(part(PRIYA, 0, 1000, false, pay(fromPriya, 700)), part(RAHUL, 1, 1000, true))),
                new PeopleLedger.SplitView(UUID.randomUUID(), taxi.getId(),
                        List.of(part(EMPLOYER, 0, 2400, false, pay(salary, 2400))), true));

        for (Transaction t : rows) {
            if (t.getTxnType() == Transaction.Type.EXPENSE) {
                BigDecimal leftOut = l.droppedIds().contains(t.getId()) ? t.getAmount()
                        : l.sharedByBillId().getOrDefault(t.getId(), BigDecimal.ZERO);
                assertThat(sum(on(l.offSpending(), t))).as("bill %s", t.getAmount()).isEqualByComparingTo(leftOut);
            } else {
                BigDecimal leftOut = l.droppedIds().contains(t.getId()) || l.creditDecision(t) != null ? t.getAmount()
                        : l.incomeTakenByCredit().getOrDefault(t.getId(), BigDecimal.ZERO);
                assertThat(sum(on(l.offIncome(), t))).as("credit %s", t.getAmount()).isEqualByComparingTo(leftOut);
            }
        }
    }

    private static BigDecimal sum(Map<PeopleLedger.Line, BigDecimal> lines) {
        return lines.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
