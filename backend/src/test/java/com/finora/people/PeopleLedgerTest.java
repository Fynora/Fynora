package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.ShareLink;
import com.finora.entity.SplitRule;
import com.finora.entity.Transaction;
import com.finora.service.FlowClassifier;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class PeopleLedgerTest {

    private static final UUID USER = UUID.randomUUID();
    private static final UUID RENT = UUID.randomUUID();
    private static final String FLATMATE = "vpa:flatmate.a";
    private static final String OWNER = "vpa:owner.b";
    private static final String FRIEND = "vpa:friend.k";

    private final List<Transaction> rows = new ArrayList<>();

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key, UUID categoryId) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        t.setCategoryId(categoryId);
        rows.add(t);
        return t;
    }

    private Transaction bill(int amount, LocalDate date) { return row(Transaction.Type.EXPENSE, amount, date, OWNER, RENT); }
    private Transaction share(int amount, LocalDate date) { return row(Transaction.Type.INCOME, amount, date, FLATMATE, RENT); }
    private static LocalDate d(int month, int day) { return LocalDate.of(2026, month, day); }
    private static ShareLink link(Transaction credit, Transaction bill, String amount) {
        return new ShareLink(USER, credit.getId(), bill.getId(), new BigDecimal(amount));
    }
    private static LoanEntry entry(Transaction t, LoanEntry.Direction dir, int amount) {
        return new LoanEntry(USER, FRIEND, t == null ? null : t.getId(), dir, BigDecimal.valueOf(amount));
    }
    private static SplitRule rentRule() { return new SplitRule(USER, FLATMATE, RENT, OWNER, null); }

    private PeopleLedger build(Collection<ShareLink> links, Collection<SplitRule> rules, Collection<LoanEntry> entries,
                               Set<String> repaymentKeys) {
        return PeopleLedger.build(rows, links, rules, entries, repaymentKeys);
    }

    private static BigDecimal bd(String v) { return new BigDecimal(v); }

    @Test
    void explicitShareLowersItsBill() {
        Transaction bill = bill(30000, d(9, 1));
        Transaction credit = share(7500, d(9, 3));
        PeopleLedger l = build(List.of(link(credit, bill, "7500")), List.of(), List.of(), Set.of());
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("7500");
        assertThat(l.droppedIds()).contains(credit.getId());
        assertThat(l.creditDecision(credit)).isEqualTo(new FlowClassifier.FlowDecision(
                FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.SHARE_OF_BILL));
    }

    @Test
    void shareCappedAtBillRemainder() {
        Transaction bill = bill(1000, d(9, 1));
        Transaction a = share(700, d(9, 2));
        Transaction b = share(700, d(9, 3));
        PeopleLedger l = build(List.of(link(a, bill, "700"), link(b, bill, "700")), List.of(), List.of(), Set.of());
        assertThat(l.sharesOf(bill.getId())).extracting(PeopleLedger.Share::amount)
                .usingElementComparator(BigDecimal::compareTo).containsExactlyInAnyOrder(bd("700"), bd("300"));
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
    }

    @Test
    void shareExactlyEqualToBill() {
        Transaction bill = bill(1000, d(9, 1));
        Transaction credit = share(1000, d(9, 2));
        PeopleLedger l = build(List.of(link(credit, bill, "1000")), List.of(), List.of(), Set.of());
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
    }

    @Test
    void onePaiseOverIsCapped() {
        Transaction bill = bill(1000, d(9, 1));
        Transaction credit = row(Transaction.Type.INCOME, 0, d(9, 2), FLATMATE, RENT);
        credit.setAmount(bd("1000.01"));
        PeopleLedger l = build(List.of(link(credit, bill, "1000.01")), List.of(), List.of(), Set.of());
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
    }

    @Test
    void creditAcrossTwoBills() {
        Transaction first = bill(1000, d(9, 1));
        Transaction second = bill(800, d(9, 4));
        Transaction credit = share(1500, d(9, 5));
        PeopleLedger l = build(List.of(link(credit, first, "1000"), link(credit, second, "500")), List.of(), List.of(), Set.of());
        assertThat(l.sharedByBillId().get(first.getId())).isEqualByComparingTo("1000");
        assertThat(l.sharedByBillId().get(second.getId())).isEqualByComparingTo("500");
    }

    @Test
    void ruleLinksEveryMonthBackwards() {
        for (int m = 7; m <= 9; m++) { bill(30000, d(m, 1)); share(7500, d(m, 4)); }
        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of());
        assertThat(l.sharedByBillId()).hasSize(3).allSatisfy((id, v) -> assertThat(v).isEqualByComparingTo("7500"));
        assertThat(rows.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE)
                .flatMap(t -> l.sharesOf(t.getId()).stream())).allMatch(PeopleLedger.Share::fromRule);
    }

    @Test
    void ruleSpillsAcrossTwoBillsOfSameIdentity() {
        Transaction first = bill(15000, d(9, 1));
        Transaction second = bill(15000, d(9, 3));
        share(20000, d(9, 4));
        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of());
        // Nearest before the credit first: the 3rd, then the 1st.
        assertThat(l.sharedByBillId().get(second.getId())).isEqualByComparingTo("15000");
        assertThat(l.sharedByBillId().get(first.getId())).isEqualByComparingTo("5000");
    }

    @Test
    void rulePrefersBillBeforeCredit() {
        Transaction before = bill(30000, d(9, 1));
        Transaction after = bill(30000, d(9, 9));
        share(7500, d(9, 6));
        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of());
        assertThat(l.sharedByBillId()).containsOnlyKeys(before.getId());
        assertThat(l.sharesOf(after.getId())).isEmpty();
    }

    @Test
    void ruleIgnoresBillOutside14Days() {
        bill(30000, d(9, 1));
        share(7500, d(9, 16));
        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of());
        assertThat(l.sharedByBillId()).isEmpty();
        assertThat(l.droppedIds()).isEmpty();
    }

    @Test
    void explicitAnswerOutranksRule() {
        bill(30000, d(9, 1));
        Transaction credit = share(7500, d(9, 4));
        PeopleLedger l = build(List.of(), List.of(rentRule()),
                List.of(new LoanEntry(USER, FLATMATE, credit.getId(), LoanEntry.Direction.PAID_BACK, bd("7500"))), Set.of());
        assertThat(l.sharedByBillId()).isEmpty();
        assertThat(l.creditDecision(credit)).isEqualTo(new FlowClassifier.FlowDecision(
                FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.PAID_BACK));
    }

    @Test
    void deadRowsDropOutOfLinks() {
        Transaction bill = bill(30000, d(9, 1));
        Transaction duplicate = share(7500, d(9, 3));
        duplicate.setIsDuplicateOf(UUID.randomUUID());
        Transaction superseded = share(7500, d(9, 4));
        superseded.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        Transaction absent = share(7500, d(9, 5));
        rows.remove(absent);
        PeopleLedger l = build(List.of(link(duplicate, bill, "7500"), link(superseded, bill, "7500"), link(absent, bill, "7500")),
                List.of(), List.of(), Set.of());
        assertThat(l.sharedByBillId()).isEmpty();
        assertThat(l.droppedIds()).isEmpty();
    }

    @Test
    void lentDebitIsDroppedUntilLetGo() {
        Transaction lent = row(Transaction.Type.EXPENSE, 2000, d(9, 3), FRIEND, null);
        assertThat(build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000)), Set.of()).droppedIds())
                .containsExactly(lent.getId());
        assertThat(build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(lent, LoanEntry.Direction.LET_GO, 2000)), Set.of()).droppedIds()).isEmpty();
    }

    /** Lent 2000, 1500 came back, the rest let go: only 500 became spending, not the whole 2000. */
    @Test
    void letGoAfterPartRepaymentCountsOnlyTheRest() {
        Transaction lent = row(Transaction.Type.EXPENSE, 2000, d(9, 3), FRIEND, null);
        Transaction back = row(Transaction.Type.INCOME, 1500, d(9, 20), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(back, LoanEntry.Direction.PAID_BACK, 1500), entry(lent, LoanEntry.Direction.LET_GO, 500)), Set.of());
        assertThat(l.droppedIds()).doesNotContain(lent.getId());
        assertThat(l.sharedByBillId().get(lent.getId())).isEqualByComparingTo("1500");
        assertThat(l.balances()).doesNotContainKey(FRIEND);
    }

    @Test
    void balanceGoesToZeroAndPast() {
        Transaction lent = row(Transaction.Type.EXPENSE, 2000, d(9, 3), FRIEND, null);
        Transaction back1 = row(Transaction.Type.INCOME, 1500, d(9, 20), FRIEND, null);
        Transaction back2 = row(Transaction.Type.INCOME, 800, d(9, 25), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(back1, LoanEntry.Direction.PAID_BACK, 1500)), Set.of());
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("500");
        assertThat(l.balances().get(FRIEND).since()).isEqualTo(d(9, 3));
        PeopleLedger past = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(back1, LoanEntry.Direction.PAID_BACK, 1500), entry(back2, LoanEntry.Direction.PAID_BACK, 800)), Set.of());
        assertThat(past.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("-300");
        PeopleLedger zero = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(back1, LoanEntry.Direction.PAID_BACK, 1500), entry(null, LoanEntry.Direction.CASH_SETTLED, 500)), Set.of());
        assertThat(zero.balances()).doesNotContainKey(FRIEND);
    }

    /** Lent 1000, closed as "paid in cash", then the bank repayment shows up (dated before the cash
     *  settle) and is marked paid back. Measured before the fix: the user then "owed" them 1000, and
     *  settling again was refused as nothing owed. The cash settle closes only what is still owed. */
    @Test
    void repaymentMarkedAfterACashSettleOpensNoDebt() {
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(8, 1), FRIEND, null);
        Transaction back = row(Transaction.Type.INCOME, 1000, d(8, 15), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 1000),
                entry(null, LoanEntry.Direction.CASH_SETTLED, 1000), entry(back, LoanEntry.Direction.PAID_BACK, 1000)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.droppedIds()).contains(lent.getId());
        assertThat(l.creditDecision(back)).isNotNull();
    }

    /** "Paid in cash" at 1 am in India is 7:30 pm the day before in UTC. It belongs to the user's own
     *  day: dated by UTC it fell before a payment made earlier that same night, so it closed nothing. */
    @Test
    void cashSettleIsDatedByTheUsersDayNotUtc() {
        Transaction lent = toFriend(500, d(11, 29));
        LoanEntry cash = entry(null, LoanEntry.Direction.CASH_SETTLED, 500);
        org.springframework.test.util.ReflectionTestUtils.setField(cash, "createdAt",
                java.time.Instant.parse("2026-11-28T19:30:00Z"));
        PeopleLedger l = PeopleLedger.build(rows, List.of(), List.of(),
                List.of(entry(lent, LoanEntry.Direction.LENT, 500), cash), Set.of(), java.time.ZoneId.of("Asia/Kolkata"));
        assertThat(owed(l)).isEqualByComparingTo("0");
    }

    @Test
    void entryDayUsesThePaymentDateOrTheUsersDay() {
        LoanEntry cash = entry(null, LoanEntry.Direction.CASH_SETTLED, 500);
        org.springframework.test.util.ReflectionTestUtils.setField(cash, "createdAt",
                java.time.Instant.parse("2026-11-28T19:30:00Z"));
        assertThat(PeopleLedger.entryDay(cash, null, java.time.ZoneId.of("Asia/Kolkata"))).isEqualTo(d(11, 29));
        assertThat(PeopleLedger.entryDay(cash, null, java.time.ZoneOffset.UTC)).isEqualTo(d(11, 28));
        Transaction lent = toFriend(500, d(11, 2));
        assertThat(PeopleLedger.entryDay(entry(lent, LoanEntry.Direction.LENT, 500), lent,
                java.time.ZoneId.of("Asia/Kolkata"))).isEqualTo(d(11, 2));
    }

    private static LoanEntry savedAt(LoanEntry e, String instant) {
        ReflectionTestUtils.setField(e, "createdAt", java.time.Instant.parse(instant));
        return e;
    }

    /** Paid in cash on the 28th for a payment dated the 29th: it closes it, whichever side owed. */
    @Test
    void cashClosesAPaymentDatedTheDayAfterItWasSaved() {
        Transaction lent = toFriend(500, d(11, 29));
        LoanEntry loan = savedAt(entry(lent, LoanEntry.Direction.LENT, 500), "2026-11-28T06:00:00Z");
        LoanEntry cash = savedAt(entry(null, LoanEntry.Direction.CASH_SETTLED, 500), "2026-11-28T07:00:00Z");
        PeopleLedger l = build(List.of(), List.of(), List.of(loan, cash), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("0");
        // It is still listed on the day the user saved it.
        assertThat(l.cashSettled()).singleElement().satisfies(c -> assertThat(c.date()).isEqualTo(d(11, 28)));

        rows.clear();
        Transaction borrowed = fromFriend(500, d(11, 29));
        LoanEntry debt = savedAt(entry(borrowed, LoanEntry.Direction.BORROWED, 500), "2026-11-28T06:00:00Z");
        LoanEntry paid = savedAt(cashFromUser(500), "2026-11-28T07:00:00Z");
        assertThat(owed(build(List.of(), List.of(), List.of(debt, paid), Set.of()))).isEqualByComparingTo("0");
    }

    /** Money that came today, marked paid back for a payment dated tomorrow, pays it; money marked weeks later
     *  for an older day still does not pay a debt that began after it. */
    @Test
    void moneyMarkedPaidBackPaysAPaymentDatedTomorrow() {
        Transaction lent = toFriend(500, d(11, 29));
        Transaction back = fromFriend(300, d(11, 28));
        LoanEntry loan = savedAt(entry(lent, LoanEntry.Direction.LENT, 500), "2026-11-28T06:00:00Z");
        assertThat(owed(build(List.of(), List.of(), List.of(loan,
                savedAt(entry(back, LoanEntry.Direction.PAID_BACK, 300), "2026-11-28T07:00:00Z")), Set.of()))).isEqualByComparingTo("200");
        assertThat(owed(build(List.of(), List.of(), List.of(loan,
                savedAt(entry(back, LoanEntry.Direction.PAID_BACK, 300), "2026-12-15T07:00:00Z")), Set.of()))).isEqualByComparingTo("500");
    }

    /** Cash never closes a payment answered after it, even one dated the next day. */
    @Test
    void cashDoesNotCloseAPaymentAnsweredAfterIt() {
        Transaction old = toFriend(500, d(11, 1));
        Transaction back = fromFriend(500, d(11, 2));
        Transaction later = toFriend(800, d(11, 29));
        PeopleLedger l = build(List.of(), List.of(), List.of(
                savedAt(entry(old, LoanEntry.Direction.LENT, 500), "2026-11-28T06:00:00Z"),
                savedAt(entry(null, LoanEntry.Direction.CASH_SETTLED, 500), "2026-11-28T07:00:00Z"),
                savedAt(entry(back, LoanEntry.Direction.PAID_BACK, 500), "2026-11-28T08:00:00Z"),
                savedAt(entry(later, LoanEntry.Direction.LENT, 800), "2026-11-28T09:00:00Z")), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("800");
    }

    /** Cash used to do nothing for a payment dated ahead, so users closed it another way too: it counts once. */
    @Test
    void cashThatDidNothingBeforeDoesNotCloseAPartTwice() {
        Transaction bill = dinner(1000, d(11, 29));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 400, false,
                new PeopleLedger.PayView(null, BigDecimal.valueOf(400), d(12, 1)));
        PeopleLedger.SplitView split = new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(rahul), false,
                java.time.Instant.parse("2026-11-28T06:00:00Z"));
        LoanEntry cash = savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 400), "2026-11-28T07:00:00Z");
        PeopleLedger l = buildSplits(List.of(), List.of(cash), split);
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.partStatus().get(rahul.partId()).paid()).isEqualByComparingTo("400");
        assertThat(l.partStatus().get(rahul.partId()).left()).isEqualByComparingTo("0");
    }

    /** The newer part was paid on its bill, the older one in cash on his page: nothing is left of either. */
    @Test
    void aPartsOwnPaymentClosesThatPartNotAnOlderOne() {
        Transaction older = dinner(600, d(11, 17));
        Transaction newer = dinner(700, d(11, 20));
        PeopleLedger.PartView first = part(RAHUL, 0, 300, false);
        PeopleLedger.PartView second = part(RAHUL, 0, 400, false, new PeopleLedger.PayView(null, BigDecimal.valueOf(400), d(11, 20)));

        PeopleLedger before = buildSplits(List.of(), List.of(), split(older, first), split(newer, second));
        assertThat(before.openItems(RAHUL)).singleElement().satisfies(o -> {
            assertThat(o.partId()).isEqualTo(first.partId());
            assertThat(o.left()).isEqualByComparingTo("300");
        });
        assertThat(before.balances().get(RAHUL).since()).isEqualTo(d(11, 17));

        LoanEntry cash = savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 300), "2026-11-20T09:00:00Z");
        PeopleLedger after = buildSplits(List.of(), List.of(cash), split(older, first), split(newer, second));
        assertThat(after.balances()).doesNotContainKey(RAHUL);
        assertThat(after.openParts()).isEmpty();
        assertThat(after.partStatus().get(first.partId()).cashOnPersonPage()).isEqualByComparingTo("300");
        assertThat(after.partStatus().get(second.partId()).paid()).isEqualByComparingTo("400");
    }

    /** Rahul sent more than he owed: the extra pays his part of the next bill, on the bill as on his page. */
    @Test
    void moneyLeftOverPaysTheNextPart() {
        Transaction lent = row(Transaction.Type.EXPENSE, 300, d(11, 1), RAHUL, null);
        PeopleLedger.PartView next = part(RAHUL, 0, 200, false);
        PeopleLedger.PartView bigger = part(RAHUL, 0, 350, false);
        List<LoanEntry> entries = List.of(entryFor(RAHUL, lent, LoanEntry.Direction.LENT, 300),
                entryFor(RAHUL, from(RAHUL, 500, d(11, 5)), LoanEntry.Direction.PAID_BACK, 500));
        PeopleLedger l = buildSplits(List.of(), entries, split(dinner(900, d(11, 10)), next));
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.openParts()).isEmpty();
        assertThat(l.partStatus().get(next.partId()).paidBackOnPersonPage()).isEqualByComparingTo("200");

        PeopleLedger some = buildSplits(List.of(), entries, split(dinner(900, d(11, 10)), bigger));
        assertThat(owedBy(some, RAHUL)).isEqualByComparingTo("150");
        assertThat(some.partStatus().get(bigger.partId()).left()).isEqualByComparingTo("150");
    }

    /** A loan let go closes that loan: an older part he then paid in cash is paid, not let go. */
    @Test
    void lettingALoanGoClosesThatLoanNotAnOlderPart() {
        Transaction older = dinner(600, d(11, 1));
        Transaction lent = row(Transaction.Type.EXPENSE, 500, d(11, 10), RAHUL, null);
        PeopleLedger.PartView part = part(RAHUL, 0, 300, false);
        PeopleLedger l = buildSplits(List.of(), List.of(
                savedAt(entryFor(RAHUL, lent, LoanEntry.Direction.LENT, 500), "2026-11-10T06:00:00Z"),
                savedAt(entryFor(RAHUL, lent, LoanEntry.Direction.LET_GO, 500), "2026-11-12T06:00:00Z"),
                savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 300), "2026-11-15T06:00:00Z")), split(older, part));
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.partStatus().get(part.partId()).cashOnPersonPage()).isEqualByComparingTo("300");
        assertThat(l.partStatus().get(part.partId()).letGoOnPersonPage()).isEqualByComparingTo("0");
    }

    /** Rahul paid his part before the bill's date: that money is his part's, not his older loan's. */
    @Test
    void aPartPaidBeforeItsBillLeavesTheCashForTheOlderLoan() {
        Transaction lent = row(Transaction.Type.EXPENSE, 400, d(10, 20), RAHUL, null);
        Transaction advance = from(RAHUL, 300, d(11, 1));
        Transaction bill = dinner(1000, d(11, 5));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 300, false, pay(advance, 300));
        LoanEntry loan = savedAt(entryFor(RAHUL, lent, LoanEntry.Direction.LENT, 400), "2026-10-20T06:00:00Z");
        LoanEntry cash = savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 400), "2026-11-03T06:00:00Z");
        PeopleLedger l = buildSplits(List.of(), List.of(loan, cash), split(bill, rahul));
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.partStatus().get(rahul.partId()).left()).isEqualByComparingTo("0");
    }

    /** An early payment used to reopen a part cash had closed, so the user marked it paid again: it counts once. */
    @Test
    void aPartReopenedByAnEarlyPaymentIsNotClosedTwice() {
        Transaction first = dinner(1000, d(11, 21));
        Transaction second = dinner(1000, d(11, 23));
        PeopleLedger.PartView one = part(RAHUL, 0, 400, false, new PeopleLedger.PayView(null, BigDecimal.valueOf(400), d(11, 24)));
        PeopleLedger.PartView two = part(RAHUL, 0, 500, false, new PeopleLedger.PayView(null, BigDecimal.valueOf(500), d(11, 22)));
        LoanEntry cash = savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 400), "2026-11-22T06:00:00Z");
        assertThat(buildSplits(List.of(), List.of(cash), split(first, one), split(second, two)).balances()).doesNotContainKey(RAHUL);
    }

    /** Cash that used to do nothing, then the real repayment marked paid back: the two never leave the user owing. */
    @Test
    void cashThatDidNothingBeforeDoesNotAddToALaterRepayment() {
        PeopleLedger.PartView one = part(RAHUL, 0, 400, false);
        PeopleLedger.PartView two = part(RAHUL, 0, 400, false);
        LoanEntry cash = savedAt(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 400), "2026-11-22T06:00:00Z");
        LoanEntry back = savedAt(entryFor(RAHUL, from(RAHUL, 500, d(11, 26)), LoanEntry.Direction.PAID_BACK, 500), "2026-11-26T06:00:00Z");
        assertThat(buildSplits(List.of(), List.of(cash, back), splitOn("2026-11-22T05:00:00Z", dinner(1000, d(11, 23)), one),
                splitOn("2026-11-24T05:00:00Z", dinner(1000, d(11, 25)), two)).balances()).doesNotContainKey(RAHUL);
    }

    /** Money marked paid back did nothing, so 100 of it was marked on the bill too: he paid 500, not 600. */
    @Test
    void moneyMarkedPaidBackAndOnItsPartTheSameDayCountsOnce() {
        PeopleLedger.PartView rahul = part(RAHUL, 0, 500, false, new PeopleLedger.PayView(null, BigDecimal.valueOf(100), d(11, 21)));
        LoanEntry back = savedAt(entryFor(RAHUL, from(RAHUL, 500, d(11, 21)), LoanEntry.Direction.PAID_BACK, 500), "2026-11-21T06:00:00Z");
        PeopleLedger l = buildSplits(List.of(), List.of(back), splitOn("2026-11-21T05:00:00Z", dinner(1000, d(11, 22)), rahul));
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.openParts()).isEmpty();
    }

    /** The same for a loan let go after the cash tap, whichever order the entries are read in. */
    @Test
    void cashThatDidNothingBeforeDoesNotCloseALetGoLoanTwice() {
        Transaction lent = toFriend(1000, d(11, 29));
        LoanEntry loan = savedAt(entry(lent, LoanEntry.Direction.LENT, 1000), "2026-11-28T06:00:00Z");
        LoanEntry cash = savedAt(entry(null, LoanEntry.Direction.CASH_SETTLED, 1000), "2026-11-28T07:00:00Z");
        LoanEntry letGo = savedAt(entry(lent, LoanEntry.Direction.LET_GO, 1000), "2026-11-28T08:00:00Z");
        for (List<LoanEntry> order : List.of(List.of(loan, cash, letGo), List.of(letGo, cash, loan))) {
            assertThat(owed(build(List.of(), List.of(), order, Set.of()))).isEqualByComparingTo("0");
        }
    }

    /** A cash settle still closes only its own amount when more was lent after it was made. */
    @Test
    void cashSettleClosesNoMoreThanItsAmount() {
        Transaction first = row(Transaction.Type.EXPENSE, 1000, d(8, 1), FRIEND, null);
        Transaction second = row(Transaction.Type.EXPENSE, 500, d(9, 1), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(first, LoanEntry.Direction.LENT, 1000),
                entry(second, LoanEntry.Direction.LENT, 500), entry(null, LoanEntry.Direction.CASH_SETTLED, 1000)), Set.of());
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("500");
    }

    /** Lent 500 and let it go, then they paid it back and the user marked it. Measured before the
     *  fix: the 500 stayed a gift in spending and the repayment left income, so 500 vanished from the
     *  figures. The repayment takes the let-go back: the lent payment is a loan again, out of spending. */
    @Test
    void repaymentAfterALetGoTakesItBack() {
        Transaction lent = row(Transaction.Type.EXPENSE, 500, d(8, 2), FRIEND, null);
        Transaction back = row(Transaction.Type.INCOME, 500, d(10, 1), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500),
                entry(lent, LoanEntry.Direction.LET_GO, 500), entry(back, LoanEntry.Direction.PAID_BACK, 500)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.droppedIds()).contains(lent.getId());
        assertThat(l.sharedByBillId()).doesNotContainKey(lent.getId());
        assertThat(l.creditDecision(back)).isNotNull();
    }

    /** Part of a let-go coming back: only the rest stays a gift. */
    @Test
    void partRepaymentAfterALetGoLeavesTheRestAGift() {
        Transaction lent = row(Transaction.Type.EXPENSE, 500, d(8, 2), FRIEND, null);
        Transaction back = row(Transaction.Type.INCOME, 200, d(10, 1), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500),
                entry(lent, LoanEntry.Direction.LET_GO, 500), entry(back, LoanEntry.Direction.PAID_BACK, 200)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.droppedIds()).doesNotContain(lent.getId());
        // 200 came back, so 300 of the 500 counts as spending.
        assertThat(l.sharedByBillId().get(lent.getId())).isEqualByComparingTo("200");
    }

    /** More back than is open: the excess takes back an earlier let-go before it flips the balance. */
    @Test
    void excessRepaymentTakesBackALetGoBeforeFlipping() {
        Transaction gone = row(Transaction.Type.EXPENSE, 500, d(8, 1), FRIEND, null);
        Transaction open = row(Transaction.Type.EXPENSE, 300, d(9, 1), FRIEND, null);
        Transaction back = row(Transaction.Type.INCOME, 800, d(9, 20), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(gone, LoanEntry.Direction.LENT, 500),
                entry(gone, LoanEntry.Direction.LET_GO, 500), entry(open, LoanEntry.Direction.LENT, 300),
                entry(back, LoanEntry.Direction.PAID_BACK, 800)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.droppedIds()).contains(gone.getId(), open.getId());
        // More again, with nothing owed and nothing let go left: a debt Fynora never saw, as before --
        // never the user owing them.
        Transaction more = row(Transaction.Type.INCOME, 100, d(9, 25), FRIEND, null);
        PeopleLedger past = build(List.of(), List.of(), List.of(entry(gone, LoanEntry.Direction.LENT, 500),
                entry(gone, LoanEntry.Direction.LET_GO, 500), entry(open, LoanEntry.Direction.LENT, 300),
                entry(back, LoanEntry.Direction.PAID_BACK, 800), entry(more, LoanEntry.Direction.PAID_BACK, 100)), Set.of());
        assertThat(past.balances()).doesNotContainKey(FRIEND);
    }

    /** Lent 1000, then the payment's amount was corrected to 100. Measured before the fix: they still
     *  owed 1000. A whole-payment entry follows its payment. */
    @Test
    void aCorrectedLentAmountMovesTheBalance() {
        Transaction lent = row(Transaction.Type.EXPENSE, 100, d(9, 3), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 1000)), Set.of());
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("100");
        assertThat(PeopleLedger.entryAmount(entry(lent, LoanEntry.Direction.LENT, 1000), lent, BigDecimal.ZERO))
                .isEqualByComparingTo("100");
    }

    /** A lent payment edited into money in. Measured before the fix: still owed, and counted as
     *  income too. The entry no longer fits its payment, so it counts for nothing. */
    @Test
    void aLentPaymentEditedIntoMoneyInLeavesTheBalance() {
        Transaction flipped = row(Transaction.Type.INCOME, 700, d(9, 3), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(flipped, LoanEntry.Direction.LENT, 700)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.droppedIds()).isEmpty();
    }

    /** The leftover beside a credit's shares never counts past what the corrected credit still holds. */
    @Test
    void aLeftoverAnswerFollowsACorrectedCredit() {
        Transaction bill = bill(1000, d(9, 1));
        Transaction credit = row(Transaction.Type.INCOME, 1200, d(9, 3), FRIEND, RENT);
        LoanEntry leftover = entry(credit, LoanEntry.Direction.PAID_BACK, 500);
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(8, 1), FRIEND, null);
        PeopleLedger l = build(List.of(link(credit, bill, "1000")), List.of(),
                List.of(entry(lent, LoanEntry.Direction.LENT, 1000), leftover), Set.of());
        assertThat(PeopleLedger.entryAmount(leftover, credit, new BigDecimal("1000"))).isEqualByComparingTo("200");
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("800");
    }

    /** "They owed you" (spec §6 D): money back for a debt Fynora never saw. It leaves income, and it
     *  must not read as the user now owing them -- only money back past an open loan flips. */
    @Test
    void paidBackWithNothingLentOpensNoBalance() {
        Transaction back = row(Transaction.Type.INCOME, 500, d(9, 20), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(back, LoanEntry.Direction.PAID_BACK, 500)), Set.of());
        assertThat(l.balances()).doesNotContainKey(FRIEND);
        assertThat(l.creditDecision(back)).isNotNull();
    }

    @Test
    void repaymentRuleStopsAtZero() {
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(9, 1), FRIEND, null);
        row(Transaction.Type.INCOME, 600, d(9, 5), FRIEND, null);
        row(Transaction.Type.INCOME, 600, d(9, 9), FRIEND, null);
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 1000)), Set.of(FRIEND));
        // 600 then 400 of the second: the balance stops at zero, never flips through a rule.
        assertThat(l.balances()).doesNotContainKey(FRIEND);
    }

    /** A bill the user answered as a loan is not a shared bill: a rule must not hang shares on it,
     *  or the flatmates' money would leave every figure along with the lent payment. */
    @Test
    void ruleSkipsABillMarkedLent() {
        Transaction bill = bill(30000, d(9, 1));
        share(7500, d(9, 4));
        PeopleLedger l = build(List.of(), List.of(rentRule()),
                List.of(new LoanEntry(USER, OWNER, bill.getId(), LoanEntry.Direction.LENT, bd("30000"))), Set.of());
        assertThat(l.sharesOf(bill.getId())).isEmpty();
        assertThat(l.droppedIds()).containsExactly(bill.getId());
    }

    /** A row matched as a transfer, refund or reversal after a share was linked (or that a rule would
     *  reach) takes no share: it is not spending, so the credit would leave every figure for nothing. */
    @Test
    void pairedRowsTakeNoShare() {
        Transaction pairedBill = bill(30000, d(9, 1));
        Transaction credit = share(7500, d(9, 4));
        pairedBill.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        PeopleLedger linked = build(List.of(link(credit, pairedBill, "7500")), List.of(), List.of(), Set.of());
        assertThat(linked.sharesOf(pairedBill.getId())).isEmpty();
        assertThat(linked.droppedIds()).doesNotContain(credit.getId());

        rows.clear();
        Transaction realBill = bill(30000, d(9, 1));
        Transaction reversal = bill(30000, d(9, 2));
        reversal.setReconciliationStatus(Transaction.ReconciliationStatus.REVERSAL);
        Transaction refundCredit = share(7500, d(9, 4));
        refundCredit.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        Transaction plainCredit = share(7500, d(9, 5));
        PeopleLedger ruled = build(List.of(), List.of(rentRule()), List.of(), Set.of());
        assertThat(ruled.sharesOf(reversal.getId())).isEmpty();
        assertThat(ruled.droppedIds()).doesNotContain(refundCredit.getId()).contains(plainCredit.getId());
        assertThat(ruled.sharesOf(realBill.getId())).extracting(PeopleLedger.Share::creditId).containsExactly(plainCredit.getId());
    }

    @Test
    void weakKeyGetsNoRuleMatch() {
        row(Transaction.Type.EXPENSE, 30000, d(9, 1), OWNER, RENT);
        row(Transaction.Type.INCOME, 7500, d(9, 4), "cut:abc", RENT);
        PeopleLedger l = build(List.of(), List.of(new SplitRule(USER, "cut:abc", RENT, OWNER, null)), List.of(), Set.of());
        assertThat(l.sharedByBillId()).isEmpty();
    }

    // ---- the user owes: repaying and settling in cash (Part 3) ----

    private Transaction toFriend(int amount, LocalDate date) { return row(Transaction.Type.EXPENSE, amount, date, FRIEND, null); }
    private Transaction fromFriend(int amount, LocalDate date) { return row(Transaction.Type.INCOME, amount, date, FRIEND, null); }
    private static LoanEntry cashFromUser(int amount) {
        LoanEntry e = entry(null, LoanEntry.Direction.CASH_SETTLED, amount);
        e.setCashFromUser(true);
        return e;
    }
    private BigDecimal owed(PeopleLedger l) {
        PeopleLedger.Balance b = l.balances().get(FRIEND);
        return b == null ? BigDecimal.ZERO : b.owedToUser();
    }

    @Test
    void repaidMovesWhatTheUserOwesTowardZero() {
        Transaction borrowed = fromFriend(500, d(10, 1));
        Transaction repaid = toFriend(300, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 500),
                entry(repaid, LoanEntry.Direction.REPAID, 300)), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("-200");
        assertThat(l.droppedIds()).contains(repaid.getId());
    }

    @Test
    void repaidPastWhatIsOwedFlipsTheBalance() {
        Transaction borrowed = fromFriend(500, d(10, 1));
        Transaction repaid = toFriend(700, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 500),
                entry(repaid, LoanEntry.Direction.REPAID, 700)), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("200");
    }

    @Test
    void repaidWithNothingOwedLeavesTheBalanceAlone() {
        Transaction repaid = toFriend(400, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(repaid, LoanEntry.Direction.REPAID, 400)), Set.of());
        assertThat(l.balances()).isEmpty();
        assertThat(l.droppedIds()).contains(repaid.getId());
    }

    @Test
    void repaidWhileTheyOweTheUserLeavesTheBalanceAlone() {
        Transaction lent = toFriend(500, d(10, 1));
        Transaction repaid = toFriend(200, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500),
                entry(repaid, LoanEntry.Direction.REPAID, 200)), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("500");
    }

    @Test
    void cashFromUserClosesWhatTheUserOwes() {
        Transaction borrowed = fromFriend(500, d(10, 1));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 500),
                cashFromUser(500)), Set.of());
        assertThat(l.balances()).isEmpty();
    }

    @Test
    void cashFromUserNeverCrossesZero() {
        Transaction borrowed = fromFriend(500, d(10, 1));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 500),
                cashFromUser(800)), Set.of());
        assertThat(l.balances()).isEmpty();
    }

    @Test
    void cashFromUserIgnoredWhenNothingOwed() {
        Transaction lent = toFriend(500, d(10, 1));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500),
                cashFromUser(200)), Set.of());
        assertThat(owed(l)).isEqualByComparingTo("500");
    }

    /** Borrowed and paid back on the same day: the borrowing opens the debt before the repayment closes it. */
    @Test
    void sameDayBorrowAndRepayCloses() {
        Transaction repaid = toFriend(500, d(10, 5));
        Transaction borrowed = fromFriend(500, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(repaid, LoanEntry.Direction.REPAID, 500),
                entry(borrowed, LoanEntry.Direction.BORROWED, 500)), Set.of());
        assertThat(l.balances()).isEmpty();
    }

    /** The mirror, which already held: lent and paid back on the same day. */
    @Test
    void sameDayLendAndPaidBackCloses() {
        Transaction back = fromFriend(500, d(10, 5));
        Transaction lent = toFriend(500, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(back, LoanEntry.Direction.PAID_BACK, 500),
                entry(lent, LoanEntry.Direction.LENT, 500)), Set.of());
        assertThat(l.balances()).isEmpty();
    }

    // ---- open items (Part 10: the summary to share) ----


    private static void item(PeopleLedger.OpenItem i, LocalDate date, String left, String original, UUID txnId, String kind) {
        assertThat(i.date()).isEqualTo(date);
        assertThat(i.left()).isEqualByComparingTo(left);
        assertThat(i.original()).isEqualByComparingTo(original);
        assertThat(i.txnId()).isEqualTo(txnId);
        assertThat(i.kind()).isEqualTo(kind);
    }

    /** Money back closes the oldest loan first: the dinner has 700 left, the cab all 500. */
    @Test
    void openItemsArePaidOldestFirst() {
        Transaction dinner = toFriend(1000, d(11, 2));
        Transaction cab = toFriend(500, d(11, 9));
        Transaction back = fromFriend(300, d(11, 12));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(dinner, LoanEntry.Direction.LENT, 1000),
                entry(cab, LoanEntry.Direction.LENT, 500), entry(back, LoanEntry.Direction.PAID_BACK, 300)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(2);
        item(open.get(0), d(11, 2), "700", "1000", dinner.getId(), "LENT");
        item(open.get(1), d(11, 9), "500", "500", cab.getId(), "LENT");
        assertThat(owed(l)).isEqualByComparingTo("1200");
    }

    /** Part 13: a loan partly paid back keeps its due date and its entry on what is still open of it. */
    @Test
    void partlyPaidLoanKeepsItsDueDate() {
        Transaction dinner = toFriend(1000, d(11, 2));
        Transaction back = fromFriend(300, d(11, 12));
        LoanEntry lent = entry(dinner, LoanEntry.Direction.LENT, 1000);
        UUID id = UUID.randomUUID();
        ReflectionTestUtils.setField(lent, "id", id);
        lent.setDueDate(d(12, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(lent, entry(back, LoanEntry.Direction.PAID_BACK, 300)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(1);
        assertThat(open.get(0).left()).isEqualByComparingTo("700");
        assertThat(open.get(0).dueDate()).isEqualTo(d(12, 5));
        assertThat(open.get(0).entryId()).isEqualTo(id);
        assertThat(open.get(0).partId()).isNull();
    }

    /** Only what is open since the balance was last zero: a loan paid back in full is gone. */
    @Test
    void openItemsStartWhereTheBalanceWasLastZero() {
        Transaction movie = toFriend(400, d(10, 20));
        Transaction back = fromFriend(400, d(10, 25));
        Transaction borrowed = fromFriend(800, d(11, 4));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(movie, LoanEntry.Direction.LENT, 400),
                entry(back, LoanEntry.Direction.PAID_BACK, 400), entry(borrowed, LoanEntry.Direction.BORROWED, 800)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(1);
        item(open.get(0), d(11, 4), "800", "800", borrowed.getId(), "BORROWED");
        assertThat(owed(l)).isEqualByComparingTo("-800");
    }

    /** More back than was owed flips the balance: the excess of that payment is the open item. */
    @Test
    void anExcessPaymentBackIsTheOpenItemOnTheOtherSide() {
        Transaction lent = toFriend(2000, d(9, 3));
        Transaction back1 = fromFriend(1500, d(9, 20));
        Transaction back2 = fromFriend(800, d(9, 25));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 2000),
                entry(back1, LoanEntry.Direction.PAID_BACK, 1500), entry(back2, LoanEntry.Direction.PAID_BACK, 800)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(1);
        item(open.get(0), d(9, 25), "300", "800", back2.getId(), "PAID_BACK");
    }

    /** A settled person has nothing open; an unknown one neither. */
    @Test
    void aSettledPersonHasNoOpenItems() {
        Transaction lent = toFriend(500, d(11, 1));
        Transaction back = fromFriend(500, d(11, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(lent, LoanEntry.Direction.LENT, 500),
                entry(back, LoanEntry.Direction.PAID_BACK, 500)), Set.of());
        assertThat(l.openItems(FRIEND)).isEmpty();
        assertThat(l.openItems("vpa:nobody")).isEmpty();
        assertThat(PeopleLedger.EMPTY.openItems(FRIEND)).isEmpty();
    }

    /** "Paid in cash" closes part of the oldest loan, never opens one; what is left still adds up. */
    @Test
    void openItemsAddUpToTheBalanceAfterACashSettleAndALetGo() {
        Transaction a = toFriend(1000, d(11, 1));
        Transaction b = toFriend(600, d(11, 3));
        Transaction c = toFriend(400, d(11, 6));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(a, LoanEntry.Direction.LENT, 1000),
                entry(b, LoanEntry.Direction.LENT, 600), entry(c, LoanEntry.Direction.LENT, 400),
                entry(null, LoanEntry.Direction.CASH_SETTLED, 1200), entry(c, LoanEntry.Direction.LET_GO, 100)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        BigDecimal sum = open.stream().map(PeopleLedger.OpenItem::left).reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(sum).isEqualByComparingTo(owed(l));
        assertThat(open).allSatisfy(i -> assertThat(i.left()).isPositive());
    }

    /** The user owed 800, then lent 500: the loan closes part of the debt, 300 of the 800 stays open. */
    @Test
    void aLoanAgainstADebtLeavesPartOfTheDebtOpen() {
        Transaction borrowed = fromFriend(800, d(11, 4));
        Transaction lent = toFriend(500, d(11, 8));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 800),
                entry(lent, LoanEntry.Direction.LENT, 500)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(1);
        item(open.get(0), d(11, 4), "300", "800", borrowed.getId(), "BORROWED");
        assertThat(owed(l)).isEqualByComparingTo("-300");
    }

    /** The user paid back more than they borrowed: the excess is open, the other way. */
    @Test
    void theUsersOwnOverpaymentIsOpenTheOtherWay() {
        Transaction borrowed = fromFriend(300, d(10, 1));
        Transaction repaid = toFriend(500, d(10, 5));
        PeopleLedger l = build(List.of(), List.of(), List.of(entry(borrowed, LoanEntry.Direction.BORROWED, 300),
                entry(repaid, LoanEntry.Direction.REPAID, 500)), Set.of());
        List<PeopleLedger.OpenItem> open = l.openItems(FRIEND);
        assertThat(open).hasSize(1);
        item(open.get(0), d(10, 5), "200", "500", repaid.getId(), "REPAID");
        assertThat(owed(l)).isEqualByComparingTo("200");
    }

    // ---- Payee joins (design 2026-12-01, section 6): a joined person is one person ----

    private static final String FRIEND_BY_NAME = "name:friend kumar";
    private static final String OWNER_BY_NAME = "name:owner b";

    private static com.finora.util.PayeeJoins joined(String payee, String main) {
        return com.finora.util.PayeeJoins.of(List.of(new com.finora.entity.PayeeJoin(USER, payee, main, null)));
    }

    private PeopleLedger build(Collection<ShareLink> links, Collection<SplitRule> rules, Collection<LoanEntry> entries,
                               Set<String> repaymentKeys, com.finora.util.PayeeJoins joins) {
        return PeopleLedger.build(rows, links, rules, entries, repaymentKeys, com.finora.util.UserZone.DEFAULT, joins);
    }

    private static LoanEntry entryFor(String key, Transaction t, LoanEntry.Direction dir, int amount) {
        return new LoanEntry(USER, key, t == null ? null : t.getId(), dir, BigDecimal.valueOf(amount));
    }

    @Test
    void aJoinedPersonHasOneBalance_lentUnderOneSpellingPaidBackFromTheOther() {
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(9, 1), FRIEND_BY_NAME, null);
        Transaction back = row(Transaction.Type.INCOME, 1000, d(9, 5), FRIEND, null);
        List<LoanEntry> entries = List.of(entryFor(FRIEND_BY_NAME, lent, LoanEntry.Direction.LENT, 1000),
                entryFor(FRIEND, back, LoanEntry.Direction.PAID_BACK, 1000));

        // Apart, the money back meets nothing owed under its own spelling, and the loan stays open.
        assertThat(build(List.of(), List.of(), entries, Set.of()).balances()).containsOnlyKeys(FRIEND_BY_NAME);
        assertThat(build(List.of(), List.of(), entries, Set.of(), joined(FRIEND_BY_NAME, FRIEND)).balances()).isEmpty();
    }

    @Test
    void theZeroCapAppliesToTheJoinedPerson() {
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(9, 1), FRIEND_BY_NAME, null);
        row(Transaction.Type.INCOME, 600, d(9, 3), FRIEND, null);
        row(Transaction.Type.INCOME, 600, d(9, 4), FRIEND, null);
        List<LoanEntry> entries = List.of(entryFor(FRIEND_BY_NAME, lent, LoanEntry.Direction.LENT, 1000));

        PeopleLedger l = build(List.of(), List.of(), entries, Set.of(FRIEND), joined(FRIEND_BY_NAME, FRIEND));

        // "Always pays me back" from either spelling closes the loan, and no further.
        assertThat(l.balances()).isEmpty();
        assertThat(build(List.of(), List.of(), entries, Set.of(FRIEND)).balances().get(FRIEND_BY_NAME).owedToUser())
                .isEqualByComparingTo("1000");
    }

    @Test
    void aSplitRuleOnOneSpellingCoversTheOthersCreditOnce() {
        Transaction bill = bill(3000, d(9, 1));
        Transaction credit = row(Transaction.Type.INCOME, 1000, d(9, 2), "name:flatmate a", RENT);

        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of(), joined("name:flatmate a", FLATMATE));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
        assertThat(l.sharesOf(bill.getId())).singleElement().extracting(PeopleLedger.Share::creditId).isEqualTo(credit.getId());
        assertThat(build(List.of(), List.of(rentRule()), List.of(), Set.of()).sharedByBillId()).isEmpty();
    }

    @Test
    void aSplitRulesBillPayeeMatchesEitherSpelling() {
        Transaction bill = row(Transaction.Type.EXPENSE, 3000, d(9, 1), OWNER_BY_NAME, RENT);
        share(1000, d(9, 2));

        PeopleLedger l = build(List.of(), List.of(rentRule()), List.of(), Set.of(), joined(OWNER_BY_NAME, OWNER));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
    }

    @Test
    void aThreeKeyChainIsOnePerson() {
        Transaction a = row(Transaction.Type.EXPENSE, 300, d(9, 1), "name:friend k", null);
        Transaction b = row(Transaction.Type.EXPENSE, 200, d(9, 2), FRIEND_BY_NAME, null);
        List<LoanEntry> entries = List.of(entryFor("name:friend k", a, LoanEntry.Direction.LENT, 300),
                entryFor(FRIEND_BY_NAME, b, LoanEntry.Direction.LENT, 200),
                entryFor(FRIEND, null, LoanEntry.Direction.CASH_SETTLED, 100));
        var chain = com.finora.util.PayeeJoins.of(List.of(
                new com.finora.entity.PayeeJoin(USER, "name:friend k", FRIEND_BY_NAME, null),
                new com.finora.entity.PayeeJoin(USER, FRIEND_BY_NAME, FRIEND, null)));

        PeopleLedger l = build(List.of(), List.of(), entries, Set.of(), chain);

        assertThat(l.balances()).containsOnlyKeys(FRIEND);
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("400");
        assertThat(l.balances().get(FRIEND).since()).isEqualTo(d(9, 1));
        assertThat(l.openItems(FRIEND)).hasSize(2);
    }

    @Test
    void noJoinsReadsExactlyAsBefore() {
        Transaction lent = row(Transaction.Type.EXPENSE, 1000, d(9, 1), FRIEND, null);
        List<LoanEntry> entries = List.of(entryFor(FRIEND, lent, LoanEntry.Direction.LENT, 1000));

        assertThat(build(List.of(), List.of(), entries, Set.of(), com.finora.util.PayeeJoins.NONE).balances())
                .isEqualTo(build(List.of(), List.of(), entries, Set.of()).balances());
    }

    // ---- Part 7: splitting a bill ----

    private static final String RAHUL = "vpa:rahul.k";
    private static final String PRIYA = "vpa:priya.k";

    private static PeopleLedger.PartView part(String key, int position, int amount, boolean letGo, PeopleLedger.PayView... pays) {
        return new PeopleLedger.PartView(UUID.randomUUID(), key, position, BigDecimal.valueOf(amount), letGo, List.of(pays));
    }
    private static PeopleLedger.PayView pay(Transaction credit, int amount) {
        return new PeopleLedger.PayView(credit.getId(), BigDecimal.valueOf(amount), null);
    }
    private static PeopleLedger.SplitView split(Transaction bill, PeopleLedger.PartView... parts) {
        return new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(parts));
    }
    private static PeopleLedger.SplitView splitOn(String savedAt, Transaction bill, PeopleLedger.PartView... parts) {
        return new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(parts), false, java.time.Instant.parse(savedAt));
    }
    private static BigDecimal owedBy(PeopleLedger l, String key) {
        PeopleLedger.Balance b = l.balances().get(key);
        return b == null ? BigDecimal.ZERO : b.owedToUser();
    }
    private PeopleLedger buildSplits(Collection<ShareLink> links, Collection<LoanEntry> entries, PeopleLedger.SplitView... splits) {
        return PeopleLedger.build(rows, links, List.of(), entries, List.of(splits), Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);
    }
    private Transaction dinner(int amount, LocalDate date) { return row(Transaction.Type.EXPENSE, amount, date, "vpa:cafe.x", RENT); }
    private Transaction from(String key, int amount, LocalDate date) { return row(Transaction.Type.INCOME, amount, date, key, null); }

    // ---- Part 12: office reimbursements ----

    private static final String EMPLOYER = "name:acme tech";

    private static PeopleLedger.SplitView reimbursement(Transaction bill, PeopleLedger.PartView part) {
        return new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(), List.of(part), true);
    }

    @Test
    void aReimbursableBillIsOutOfSpendingAndOwesNoOne() {
        Transaction bill = dinner(2400, d(11, 4));
        PeopleLedger.PartView employer = part(EMPLOYER, 0, 2400, false);
        PeopleLedger l = buildSplits(List.of(), List.of(), reimbursement(bill, employer));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("2400");
        assertThat(l.balances()).doesNotContainKey(EMPLOYER);
        assertThat(l.openParts()).isEmpty();
        assertThat(l.waitingReimbursements()).singleElement().satisfies(w -> {
            assertThat(w.partId()).isEqualTo(employer.partId());
            assertThat(w.billId()).isEqualTo(bill.getId());
            assertThat(w.employerKey()).isEqualTo(EMPLOYER);
            assertThat(w.billDate()).isEqualTo(d(11, 4));
            assertThat(w.left()).isEqualByComparingTo("2400");
        });
        assertThat(l.partStatus().get(employer.partId()).left()).isEqualByComparingTo("2400");
    }

    @Test
    void aSalaryThatCarriesAReimbursementLosesOnlyThatMuchIncome() {
        Transaction bill = dinner(2400, d(11, 4));
        Transaction salary = from(EMPLOYER, 80000, d(11, 30));
        PeopleLedger.PartView employer = part(EMPLOYER, 0, 2400, false, pay(salary, 2400));
        PeopleLedger l = buildSplits(List.of(), List.of(), reimbursement(bill, employer));

        assertThat(l.droppedIds()).doesNotContain(salary.getId());
        assertThat(l.creditDecision(salary)).isNull();
        assertThat(l.incomeTakenByCredit()).containsOnlyKeys(salary.getId());
        assertThat(l.incomeTakenByCredit().get(salary.getId())).isEqualByComparingTo("2400");
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("2400");
        assertThat(l.waitingReimbursements()).isEmpty();
        assertThat(l.balances()).doesNotContainKey(EMPLOYER);
        assertThat(l.usedFromCredit(salary.getId())).isEqualByComparingTo("2400");
    }

    @Test
    void aPayoutUsedWhollyLeavesIncomeLikeAPaidPart() {
        Transaction bill = dinner(2400, d(11, 4));
        Transaction payout = from(EMPLOYER, 2400, d(11, 20));
        PeopleLedger l = buildSplits(List.of(), List.of(), reimbursement(bill, part(EMPLOYER, 0, 2400, false, pay(payout, 2400))));

        assertThat(l.droppedIds()).contains(payout.getId());
        assertThat(l.creditDecision(payout)).isEqualTo(new FlowClassifier.FlowDecision(
                FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.PAID_BACK));
        assertThat(l.incomeTakenByCredit()).isEmpty();
        assertThat(l.balances()).doesNotContainKey(EMPLOYER);
    }

    @Test
    void notReimbursedPutsTheBillBackIntoSpending() {
        Transaction bill = dinner(2400, d(11, 4));
        PeopleLedger l = buildSplits(List.of(), List.of(), reimbursement(bill, part(EMPLOYER, 0, 2400, true)));

        assertThat(l.sharedByBillId().getOrDefault(bill.getId(), BigDecimal.ZERO)).isEqualByComparingTo("0");
        assertThat(l.waitingReimbursements()).isEmpty();
        assertThat(l.balances()).doesNotContainKey(EMPLOYER);
    }

    @Test
    void partlyReimbursedThenNotReimbursedKeepsWhatCame() {
        Transaction bill = dinner(2400, d(11, 4));
        Transaction payout = from(EMPLOYER, 1000, d(11, 20));
        PeopleLedger l = buildSplits(List.of(), List.of(), reimbursement(bill, part(EMPLOYER, 0, 2400, true, pay(payout, 1000))));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
        assertThat(l.waitingReimbursements()).isEmpty();
        assertThat(l.droppedIds()).contains(payout.getId());
    }

    @Test
    void aCreditThatAlsoPaysAFriendsPartIsDroppedAsBefore() {
        Transaction dinnerBill = dinner(3000, d(11, 12));
        Transaction cab = dinner(2400, d(11, 4));
        Transaction credit = from(EMPLOYER, 5000, d(11, 20));
        PeopleLedger l = buildSplits(List.of(), List.of(),
                split(dinnerBill, part(RAHUL, 0, 1200, false, pay(credit, 1200))),
                reimbursement(cab, part(EMPLOYER, 0, 2400, false, pay(credit, 2400))));

        assertThat(l.droppedIds()).contains(credit.getId());
        assertThat(l.incomeTakenByCredit()).isEmpty();
    }

    @Test
    void aSplitLowersTheBillAndRaisesEachBalance() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(RAHUL, 0, 1200, false), part(PRIYA, 1, 800, false)));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("2000");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("1200");
        assertThat(l.balances().get(RAHUL).since()).isEqualTo(d(11, 12));
        assertThat(l.balances().get(PRIYA).owedToUser()).isEqualByComparingTo("800");
        assertThat(l.droppedIds()).doesNotContain(bill.getId());
    }

    @Test
    void aPaymentClosesItsPartAndLeavesIncome() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1200));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, rahul, part(PRIYA, 1, 800, false)));

        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.droppedIds()).contains(credit.getId());
        assertThat(l.creditDecision(credit)).isEqualTo(new FlowClassifier.FlowDecision(
                FlowClassifier.FlowClass.ADJUSTMENT, FlowClassifier.FlowReason.PAID_BACK));
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("2000");
        assertThat(l.partStatus().get(rahul.partId()).left()).isEqualByComparingTo("0");
        assertThat(l.partStatus().get(rahul.partId()).paid()).isEqualByComparingTo("1200");
    }

    @Test
    void payingLessLeavesTheRestOwed() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1000, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1000));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, rahul));

        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("200");
        assertThat(l.partStatus().get(rahul.partId()).left()).isEqualByComparingTo("200");
    }

    @Test
    void payingMoreUsesOnlyThePart_theRestIsLeftover() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1500, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1500));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, rahul));

        assertThat(l.splitPaidFromCredit(credit.getId())).isEqualByComparingTo("1200");
        assertThat(l.usedFromCredit(credit.getId())).isEqualByComparingTo("1200");
        assertThat(l.balances()).doesNotContainKey(RAHUL);
    }

    @Test
    void aCreditBothSharedAndPayingAPartIsUsedOnce() {
        Transaction other = dinner(500, d(11, 10));
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1500, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1200));
        PeopleLedger l = buildSplits(List.of(link(credit, other, "500")), List.of(), split(bill, rahul));

        assertThat(l.usedFromCredit(credit.getId())).isEqualByComparingTo("1500");
        assertThat(l.splitPaidFromCredit(credit.getId())).isEqualByComparingTo("1000");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("200");
    }

    @Test
    void letGoReturnsTheUnpaidRestToTheBill() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(PRIYA, 300, d(11, 14));
        PeopleLedger.PartView priya = part(PRIYA, 1, 800, true, pay(credit, 300));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(RAHUL, 0, 1200, false), priya));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1500");
        assertThat(l.balances()).doesNotContainKey(PRIYA);
        assertThat(l.partStatus().get(priya.partId()).counted()).isEqualByComparingTo("300");
        assertThat(l.partStatus().get(priya.partId()).left()).isEqualByComparingTo("0");
    }

    // Sid 2026-12-04: "Paid in cash" and "Let go" on the person's page count on their parts too. They
    // close what is open with the person oldest first, as the balance does; a part shows what reached it.

    @Test
    void cashOnThePersonPageReachesTheirPart() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false);
        PeopleLedger l = buildSplits(List.of(), List.of(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 500)),
                split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.paid()).isEqualByComparingTo("500");
        assertThat(s.left()).isEqualByComparingTo("700");
        assertThat(s.cashOnPersonPage()).isEqualByComparingTo("500");
        assertThat(s.letGoOnPersonPage()).isEqualByComparingTo("0");
        assertThat(s.counted()).isEqualByComparingTo("1200");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("700");
        // The bill stays lowered by the whole part: cash is money back, not the user's spending.
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1200");
    }

    @Test
    void letGoOnThePersonPageClosesTheirPart() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false);
        PeopleLedger l = buildSplits(List.of(), List.of(entryFor(RAHUL, null, LoanEntry.Direction.LET_GO, 1200)),
                split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.left()).isEqualByComparingTo("0");
        assertThat(s.paid()).isEqualByComparingTo("0");
        assertThat(s.letGoOnPersonPage()).isEqualByComparingTo("1200");
        assertThat(l.balances()).doesNotContainKey(RAHUL);
    }

    @Test
    void personPageCashClosesAnOlderLoanBeforeThePart() {
        Transaction lent = row(Transaction.Type.EXPENSE, 500, d(11, 1), RAHUL, null);
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false);
        PeopleLedger l = buildSplits(List.of(), List.of(entryFor(RAHUL, lent, LoanEntry.Direction.LENT, 500),
                entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 700)), split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.cashOnPersonPage()).isEqualByComparingTo("200");
        assertThat(s.left()).isEqualByComparingTo("1000");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("1000");
    }

    @Test
    void aPaidPartTakesNothingMoreFromThePersonPage() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1200));
        PeopleLedger l = buildSplits(List.of(), List.of(entryFor(RAHUL, null, LoanEntry.Direction.CASH_SETTLED, 300)),
                split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.paid()).isEqualByComparingTo("1200");
        assertThat(s.cashOnPersonPage()).isEqualByComparingTo("0");
        assertThat(s.left()).isEqualByComparingTo("0");
    }

    // Part 7b: money answered "paid back" (or filed by the always-paid-back rule) closes a part the same way.

    @Test
    void aPaidBackAnswerReachesTheirPart() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 500, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false);
        PeopleLedger l = buildSplits(List.of(), List.of(entryFor(RAHUL, credit, LoanEntry.Direction.PAID_BACK, 500)),
                split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.paid()).isEqualByComparingTo("500");
        assertThat(s.left()).isEqualByComparingTo("700");
        assertThat(s.paidBackOnPersonPage()).isEqualByComparingTo("500");
        assertThat(s.cashOnPersonPage()).isEqualByComparingTo("0");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("700");
        assertThat(l.partsLeftOf(RAHUL)).isEqualByComparingTo("700");
    }

    @Test
    void theAlwaysPaidBackRuleReachesTheirPart() {
        Transaction bill = dinner(3000, d(11, 12));
        from(RAHUL, 1200, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false);
        PeopleLedger l = PeopleLedger.build(rows, List.of(), List.of(), List.of(), List.of(split(bill, rahul)), Set.of(RAHUL),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.left()).isEqualByComparingTo("0");
        assertThat(s.paidBackOnPersonPage()).isEqualByComparingTo("1200");
        assertThat(l.balances()).doesNotContainKey(RAHUL);
    }

    @Test
    void aPartsOwnPaymentIsNotAlsoCountedAsPaidBackOnThePage() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 14));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false, pay(credit, 1200));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, rahul));

        PeopleLedger.PartStatus s = l.partStatus().get(rahul.partId());
        assertThat(s.paid()).isEqualByComparingTo("1200");
        assertThat(s.paidBackOnPersonPage()).isEqualByComparingTo("0");
        assertThat(s.left()).isEqualByComparingTo("0");
    }

    @Test
    void aLetGoPartWithNothingPaidLowersNothing() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(PRIYA, 0, 800, true)));

        assertThat(l.sharedByBillId()).doesNotContainKey(bill.getId());
        assertThat(l.balances()).isEmpty();
    }

    @Test
    void partsNeverPassTheBillAfterShares() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction shared = from(FRIEND, 1000, d(11, 13));
        PeopleLedger.PartView first = part(RAHUL, 0, 2500, false);
        PeopleLedger.PartView second = part(PRIYA, 1, 500, false);
        PeopleLedger l = buildSplits(List.of(link(shared, bill, "1000")), List.of(), split(bill, first, second));

        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("3000");
        assertThat(l.partStatus().get(first.partId()).counted()).isEqualByComparingTo("2000");
        assertThat(l.partStatus().get(second.partId()).counted()).isEqualByComparingTo("0");
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("2000");
        assertThat(l.balances()).doesNotContainKey(PRIYA);
    }

    @Test
    void aGoneBillTakesItsSplitWithIt() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 14));
        bill.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(RAHUL, 0, 1200, false, pay(credit, 1200))));

        assertThat(l.sharedByBillId()).isEmpty();
        assertThat(l.balances()).isEmpty();
        assertThat(l.droppedIds()).doesNotContain(credit.getId());
        assertThat(l.creditDecision(credit)).isNull();
    }

    @Test
    void aGoneCreditTakesItsPaymentWithIt() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 14));
        credit.setIsDuplicateOf(UUID.randomUUID());
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(RAHUL, 0, 1200, false, pay(credit, 1200))));

        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("1200");
        assertThat(l.droppedIds()).doesNotContain(credit.getId());
    }

    @Test
    void cashClosesThePart() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger.PartView rahul = part(RAHUL, 0, 1200, false,
                new PeopleLedger.PayView(null, BigDecimal.valueOf(1200), d(11, 20)));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, rahul));

        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.partStatus().get(rahul.partId()).paid()).isEqualByComparingTo("1200");
    }

    @Test
    void aBillAnsweredAsLentIsNotAlsoSplit() {
        Transaction bill = dinner(3000, d(11, 12));
        PeopleLedger l = buildSplits(List.of(), List.of(entry(bill, LoanEntry.Direction.LENT, 3000)),
                split(bill, part(RAHUL, 0, 1200, false)));

        assertThat(l.sharedByBillId()).doesNotContainKey(bill.getId());
        assertThat(l.balances()).doesNotContainKey(RAHUL);
        assertThat(l.balances().get(FRIEND).owedToUser()).isEqualByComparingTo("3000");
    }

    @Test
    void aPartPaidBeforeTheBillStillCloses() {
        Transaction bill = dinner(3000, d(11, 12));
        Transaction credit = from(RAHUL, 1200, d(11, 10));
        PeopleLedger l = buildSplits(List.of(), List.of(), split(bill, part(RAHUL, 0, 1200, false, pay(credit, 1200))));

        assertThat(l.balances()).doesNotContainKey(RAHUL);
    }

    @Test
    void aCreditPayingAPartIsNotReadAgainByARule() {
        Transaction bill = bill(3000, d(11, 1));
        Transaction credit = share(1000, d(11, 3));
        PeopleLedger l = PeopleLedger.build(rows, List.of(), List.of(rentRule()), List.of(),
                List.of(split(bill, part(FLATMATE, 0, 1000, false, pay(credit, 1000)))), Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);

        assertThat(l.sharesOf(bill.getId())).isEmpty();
        assertThat(l.sharedByBillId().get(bill.getId())).isEqualByComparingTo("1000");
        assertThat(l.balances()).doesNotContainKey(FLATMATE);
    }
}
