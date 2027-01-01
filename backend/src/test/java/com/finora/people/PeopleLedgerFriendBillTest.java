package com.finora.people;

import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Bills a friend paid (people spec Part 16 §6, D3, D5): the user's part is money the user owes the payer,
 *  and what closes it -- money back, cash, or what the payer owes the user -- is the user's spending then. */
class PeopleLedgerFriendBillTest {

    private static final UUID USER = UUID.randomUUID();
    private static final UUID DINING = UUID.randomUUID();
    private static final String PRIYA = "vpa:priya.sample";
    private static final String RAHUL = "vpa:rahul.sample";
    private static final String HOTEL = "vpa:sample.hotel";

    private final List<Transaction> rows = new ArrayList<>();

    private static LocalDate dec(int day) { return LocalDate.of(2026, 12, day); }
    private static LocalDate nov(int day) { return LocalDate.of(2026, 11, day); }
    private static BigDecimal bd(int v) { return BigDecimal.valueOf(v); }

    private Transaction row(Transaction.Type type, int amount, LocalDate date, String key) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(USER);
        t.setTxnType(type);
        t.setAmount(bd(amount));
        t.setTxnDate(date);
        t.setCounterpartyKey(key);
        rows.add(t);
        return t;
    }

    private static LoanEntry entry(String person, Transaction t, LoanEntry.Direction dir, int amount) {
        LoanEntry e = new LoanEntry(USER, person, t == null ? null : t.getId(), dir, bd(amount));
        ReflectionTestUtils.setField(e, "id", UUID.randomUUID());
        return e;
    }

    private static LoanEntry cashFromUser(String person, int amount, LocalDate day) {
        LoanEntry e = entry(person, null, LoanEntry.Direction.CASH_SETTLED, amount);
        e.setCashFromUser(true);
        ReflectionTestUtils.setField(e, "createdAt", day.atTime(12, 0).atZone(com.finora.util.UserZone.DEFAULT).toInstant());
        return e;
    }

    private static PeopleLedger.OtherBillView friendBill(String payer, LocalDate date, int userPart) {
        return new PeopleLedger.OtherBillView(UUID.randomUUID(), payer, date, DINING, bd(userPart));
    }

    /** A hotel the user paid, with {@code person}'s part of it. */
    private PeopleLedger.SplitView hotel(int total, LocalDate date, String person, int part) {
        Transaction bill = row(Transaction.Type.EXPENSE, total, date, HOTEL);
        return new PeopleLedger.SplitView(UUID.randomUUID(), bill.getId(),
                List.of(new PeopleLedger.PartView(UUID.randomUUID(), person, 0, bd(part), false, List.of())));
    }

    private PeopleLedger build(List<LoanEntry> entries, List<PeopleLedger.SplitView> splits,
                               List<PeopleLedger.OtherBillView> otherBills) {
        return PeopleLedger.build(rows, List.of(), List.of(), entries, splits, otherBills, Set.of(),
                com.finora.util.UserZone.DEFAULT, com.finora.util.PayeeJoins.NONE);
    }

    /** The bill's date was corrected to after the cash that paid it: still paid, and spent on the bill's day. */
    @Test
    void cashStillPaysAFriendsBillWhoseDateWasCorrectedLater() {
        LocalDate cashDay = LocalDate.of(2026, 11, 30);
        LocalDate billDay = LocalDate.of(2026, 12, 1);
        String friend = "vpa:sample.payer";
        PeopleLedger.OtherBillView bill = new PeopleLedger.OtherBillView(UUID.randomUUID(), friend, billDay, DINING, bd(500), null,
                cashDay.atStartOfDay(com.finora.util.UserZone.DEFAULT).toInstant());
        PeopleLedger l = build(List.of(cashFromUser(friend, 500, cashDay)), List.of(), List.of(bill));
        assertThat(l.balances()).doesNotContainKey(friend);
        assertThat(l.friendSpending()).singleElement().satisfies(f -> {
            assertThat(f.date()).isEqualTo(billDay);
            assertThat(f.amount()).isEqualByComparingTo("500");
        });
    }

    @Test
    void youOweOnFriendBill() {
        PeopleLedger.OtherBillView dinner = friendBill(PRIYA, dec(6), 2000);
        PeopleLedger l = build(List.of(), List.of(), List.of(dinner));

        assertThat(l.balances().get(PRIYA).owedToUser()).isEqualByComparingTo("-2000");
        assertThat(l.openItems(PRIYA)).singleElement().satisfies(i -> {
            assertThat(i.kind()).isEqualTo("BORROWED");
            assertThat(i.left()).isEqualByComparingTo("2000");
            assertThat(i.otherBillId()).isEqualTo(dinner.otherBillId());
        });
        assertThat(l.friendSpending()).isEmpty();
        assertThat(l.otherBillLeft()).containsEntry(dinner.otherBillId(), new BigDecimal("2000"));
    }

    @Test
    void repaidCountsInBillCategory() {
        PeopleLedger.OtherBillView dinner = friendBill(PRIYA, dec(6), 2000);
        Transaction debit = row(Transaction.Type.EXPENSE, 2000, dec(10), PRIYA);
        PeopleLedger l = build(List.of(entry(PRIYA, debit, LoanEntry.Direction.REPAID, 2000)), List.of(), List.of(dinner));

        assertThat(l.friendSpending()).containsExactly(new PeopleLedger.FriendSpend(dinner.otherBillId(), DINING, dec(10),
                bd(2000), PeopleLedger.CoverKind.REPAID, debit.getId()));
        assertThat(l.droppedIds()).contains(debit.getId());
        assertThat(l.balances()).doesNotContainKey(PRIYA);
        assertThat(l.otherBillPaidWithMoney()).containsEntry(dinner.otherBillId(), bd(2000));
        assertThat(l.otherBillLeft()).doesNotContainKey(dinner.otherBillId());
    }

    @Test
    void repaidClosesOldestFirst() {
        Transaction borrowed = row(Transaction.Type.INCOME, 1000, dec(1), PRIYA);
        PeopleLedger.OtherBillView dinner = friendBill(PRIYA, dec(6), 2000);
        Transaction debit = row(Transaction.Type.EXPENSE, 2500, dec(10), PRIYA);
        PeopleLedger l = build(List.of(entry(PRIYA, borrowed, LoanEntry.Direction.BORROWED, 1000),
                entry(PRIYA, debit, LoanEntry.Direction.REPAID, 2500)), List.of(), List.of(dinner));

        assertThat(l.friendSpending()).singleElement().satisfies(s -> {
            assertThat(s.amount()).isEqualByComparingTo("1500");
            assertThat(s.via()).isEqualTo(PeopleLedger.CoverKind.REPAID);
        });
        assertThat(l.balances().get(PRIYA).owedToUser()).isEqualByComparingTo("-500");
        assertThat(l.otherBillLeft()).containsEntry(dinner.otherBillId(), new BigDecimal("500"));
    }

    @Test
    void cashCovers() {
        PeopleLedger.OtherBillView dinner = friendBill(PRIYA, dec(6), 2000);
        LoanEntry cash = cashFromUser(PRIYA, 2000, dec(11));
        PeopleLedger l = build(List.of(cash), List.of(), List.of(dinner));

        assertThat(l.friendSpending()).containsExactly(new PeopleLedger.FriendSpend(dinner.otherBillId(), DINING, dec(11),
                bd(2000), PeopleLedger.CoverKind.CASH, cash.getId()));
        assertThat(l.otherBillPaidWithMoney()).containsEntry(dinner.otherBillId(), bd(2000));
    }

    @Test
    void cancelOutWithSplitPart() {
        PeopleLedger.SplitView stay = hotel(6000, nov(20), RAHUL, 3000);
        UUID partId = stay.parts().get(0).partId();
        PeopleLedger.OtherBillView dinner = friendBill(RAHUL, dec(6), 2000);
        PeopleLedger l = build(List.of(), List.of(stay), List.of(dinner));

        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("1000");
        assertThat(l.friendSpending()).containsExactly(new PeopleLedger.FriendSpend(dinner.otherBillId(), DINING, dec(6),
                bd(2000), PeopleLedger.CoverKind.COVERED, partId));
        PeopleLedger.PartStatus st = l.partStatus().get(partId);
        assertThat(st.left()).isEqualByComparingTo("1000");
        assertThat(st.cancelledOut()).isEqualByComparingTo("2000");
        assertThat(st.paid()).isEqualByComparingTo("0");
        assertThat(l.otherBillPaidWithMoney()).doesNotContainKey(dinner.otherBillId());
    }

    @Test
    void cancelOutDatedLater() {
        PeopleLedger.OtherBillView dinner = friendBill(RAHUL, dec(1), 2000);
        PeopleLedger.SplitView stay = hotel(6000, dec(8), RAHUL, 3000);
        UUID partId = stay.parts().get(0).partId();
        PeopleLedger l = build(List.of(), List.of(stay), List.of(dinner));

        assertThat(l.friendSpending()).singleElement().satisfies(s -> {
            assertThat(s.date()).isEqualTo(dec(8));
            assertThat(s.via()).isEqualTo(PeopleLedger.CoverKind.COVERED);
            assertThat(s.amount()).isEqualByComparingTo("2000");
        });
        assertThat(l.partStatus().get(partId).cancelledOut()).isEqualByComparingTo("2000");
        assertThat(l.partStatus().get(partId).left()).isEqualByComparingTo("1000");
    }

    /** Borrowed from Rahul and split a bill with him, in either order: his page and the bill say the same is left. */
    @Test
    void borrowedMoneyCancelsOutASplitPart() {
        for (LocalDate borrowedOn : List.of(nov(10), dec(6))) {
            rows.clear();
            Transaction in = row(Transaction.Type.INCOME, 2000, borrowedOn, RAHUL);
            PeopleLedger.SplitView stay = hotel(6000, nov(20), RAHUL, 3000);
            PeopleLedger.SplitView small = hotel(6000, nov(20), RAHUL, 1500);
            List<LoanEntry> borrowed = List.of(entry(RAHUL, in, LoanEntry.Direction.BORROWED, 2000));

            PeopleLedger l = build(borrowed, List.of(stay), List.of());
            assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("1000");
            PeopleLedger.PartStatus st = l.partStatus().get(stay.parts().get(0).partId());
            assertThat(st.left()).isEqualByComparingTo("1000");
            assertThat(st.cancelledOut()).isEqualByComparingTo("2000");
            assertThat(st.paid()).isEqualByComparingTo("0");

            PeopleLedger owing = build(borrowed, List.of(small), List.of());
            assertThat(owing.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("-500");
            assertThat(owing.openParts()).isEmpty();
        }
    }

    @Test
    void cancelOutWithLent() {
        Transaction lent = row(Transaction.Type.EXPENSE, 5000, dec(1), RAHUL);
        PeopleLedger.OtherBillView dinner = friendBill(RAHUL, dec(6), 2000);
        PeopleLedger l = build(List.of(entry(RAHUL, lent, LoanEntry.Direction.LENT, 5000)), List.of(), List.of(dinner));

        assertThat(l.friendSpending()).containsExactly(new PeopleLedger.FriendSpend(dinner.otherBillId(), DINING, dec(6),
                bd(2000), PeopleLedger.CoverKind.COVERED, lent.getId()));
        assertThat(l.droppedIds()).contains(lent.getId());
        assertThat(l.balances().get(RAHUL).owedToUser()).isEqualByComparingTo("3000");
    }

    @Test
    void userLeftOut() {
        PeopleLedger l = build(List.of(), List.of(), List.of(friendBill(PRIYA, dec(6), 0)));

        assertThat(l.balances()).isEmpty();
        assertThat(l.openItems(PRIYA)).isEmpty();
        assertThat(l.friendSpending()).isEmpty();
    }

    @Test
    void oneCoverPerRupee() {
        PeopleLedger.SplitView stay = hotel(6000, nov(20), RAHUL, 3000);
        PeopleLedger.OtherBillView dinner = friendBill(RAHUL, dec(6), 2000);
        Transaction debit = row(Transaction.Type.EXPENSE, 1000, dec(10), RAHUL);
        PeopleLedger l = build(List.of(entry(RAHUL, debit, LoanEntry.Direction.REPAID, 1000)), List.of(stay), List.of(dinner));

        BigDecimal covered = l.friendSpending().stream().map(PeopleLedger.FriendSpend::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(covered).isLessThanOrEqualTo(bd(2000));
        assertThat(l.friendSpending()).extracting(PeopleLedger.FriendSpend::date).isSorted();
    }
}
