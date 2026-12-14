package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.Category;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ReportService;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** An event's figures (people spec Part 16, PR 1), checked at value level against Reports. */
class EventSummaryIT extends AbstractIntegrationTest {

    @Autowired private EventService events;
    @Autowired private BillSplitService splits;
    @Autowired private PeopleService people;
    @Autowired private ReportService reportService;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
    @Autowired private FriendBillService friendBills;
    @Autowired private com.finora.repository.LoanEntryRepository loanEntries;

    private static final String RAHUL = "vpa:rahul.k";
    private static final String RAHUL_OTHER = "vpa:rahul.k2";
    private static final String PRIYA = "vpa:priya.k";
    private static final String OFFICE = "vpa:acme.payroll";

    // Last month, so no row is dated after the latest date Reports count.
    private final YearMonth month = YearMonth.now().minusMonths(1);
    private UUID userId;
    private UUID accountId;
    private Category food;
    private UUID eventId;

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("event-summary-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Event Summary User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Trip Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        food = new Category();
        food.setUserId(userId);
        food.setName("Food and Dining");
        food = categoryRepository.save(food);
        // People the user has paid before: known, clear payees. Day 1, outside the tested bills.
        txn(Transaction.Type.EXPENSE, 10, RAHUL, CounterpartyType.PERSON, 1);
        txn(Transaction.Type.EXPENSE, 10, RAHUL_OTHER, CounterpartyType.PERSON, 1);
        txn(Transaction.Type.EXPENSE, 10, PRIYA, CounterpartyType.PERSON, 1);
        txn(Transaction.Type.INCOME, 10, OFFICE, CounterpartyType.BUSINESS, 1);
        eventId = events.create(userId, new PeopleDtos.EventRequest("Goa trip", null, null, null)).id();
    }

    private Transaction txn(Transaction.Type type, int amount, String key, CounterpartyType who, int day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(month.atDay(day));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(who);
        t.setCategoryId(food.getId());
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Transaction shopBill(int amount, int day) {
        return txn(Transaction.Type.EXPENSE, amount, "vpa:beach.shack", CounterpartyType.BUSINESS, day);
    }

    private void tag(UUID... ids) {
        events.addBills(userId, eventId, new PeopleDtos.EventBillsRequest(List.of(ids), false));
    }

    private PeopleDtos.EventDto summary() { return events.summary(userId, eventId); }

    private PeopleDtos.EventPersonDto person(String key) {
        return summary().people().stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow();
    }

    private PeopleDtos.EventBillDto billOf(UUID id) {
        return summary().bills().stream().filter(b -> b.txnId().equals(id)).findFirst().orElseThrow();
    }

    private static PeopleDtos.PartRequest part(String key) { return new PeopleDtos.PartRequest(null, key, null, null, null); }

    private BigDecimal reportsSpend() { return reportService.forMonth(userId, month.toString()).expense(); }

    private PeopleDtos.SplitDto splitEqually(Transaction bill, String... keys) {
        return splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                java.util.Arrays.stream(keys).map(EventSummaryIT::part).toList()));
    }

    private UUID partOf(PeopleDtos.SplitDto s, String key) {
        return s.parts().stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow().partId();
    }

    @Test
    void unsplitBillIsAllYours() {
        Transaction dinner = shopBill(1200, 3);
        tag(dinner.getId());

        PeopleDtos.EventFigures f = summary().figures();
        assertThat(f.total()).isEqualByComparingTo("1200");
        assertThat(f.youPaid()).isEqualByComparingTo("1200");
        assertThat(f.yourShare()).isEqualByComparingTo("1200");
        assertThat(f.owedToYou()).isEqualByComparingTo("0");
        assertThat(f.youOwe()).isEqualByComparingTo("0");
        assertThat(f.office()).isNull();
        assertThat(summary().people()).isEmpty();
        assertThat(billOf(dinner.getId())).satisfies(b -> {
            assertThat(b.counted()).isTrue();
            assertThat(b.split()).isFalse();
            assertThat(b.lent()).isFalse();
            assertThat(b.amount()).isEqualByComparingTo("1200");
            assertThat(b.date()).isEqualTo(month.atDay(3));
        });
    }

    @Test
    void splitBillGivesPeopleTheirParts() {
        Transaction hotel = shopBill(3000, 3);
        PeopleDtos.SplitDto s = splitEqually(hotel, RAHUL, PRIYA);
        tag(hotel.getId());

        assertThat(summary().figures().yourShare()).isEqualByComparingTo("1000");
        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.theirPart()).isEqualByComparingTo("1000");
            assertThat(p.paid()).isEqualByComparingTo("0");
            assertThat(p.owedToYou()).isEqualByComparingTo("1000");
            assertThat(p.youOwe()).isEqualByComparingTo("0");
        });

        Transaction fromRahul = txn(Transaction.Type.INCOME, 400, RAHUL, CounterpartyType.PERSON, 5);
        splits.pay(userId, partOf(s, RAHUL), new PeopleDtos.PartPaymentRequest(fromRahul.getId(), null));

        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.paid()).isEqualByComparingTo("400");
            assertThat(p.owedToYou()).isEqualByComparingTo("600");
        });
        PeopleDtos.EventFigures f = summary().figures();
        assertThat(f.owedToYou()).isEqualByComparingTo("1600");
        assertThat(f.net()).isEqualByComparingTo("1600");
        assertThat(billOf(hotel.getId()).split()).isTrue();
        assertThat(billOf(hotel.getId()).yourShare()).isEqualByComparingTo("1000");
    }

    @Test
    void lentPaymentCountsForThePerson() {
        Transaction toRahul = txn(Transaction.Type.EXPENSE, 500, RAHUL, CounterpartyType.PERSON, 4);
        people.addEntry(userId, new PeopleDtos.EntryRequest(toRahul.getId(), LoanEntry.Direction.LENT, null, null, null));
        tag(toRahul.getId());

        assertThat(summary().figures().total()).isEqualByComparingTo("500");
        assertThat(summary().figures().yourShare()).isEqualByComparingTo("0");
        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.theirPart()).isEqualByComparingTo("500");
            assertThat(p.owedToYou()).isEqualByComparingTo("500");
        });
        // The trip page labels it, so a row adding nothing to "Your share" is not a mystery.
        assertThat(billOf(toRahul.getId()).lent()).isTrue();
        assertThat(billOf(toRahul.getId()).payingBack()).isFalse();
    }

    @Test
    void letGoPart() {
        Transaction hotel = shopBill(3000, 3);
        PeopleDtos.SplitDto s = splitEqually(hotel, RAHUL, PRIYA);
        splits.letGo(userId, partOf(s, PRIYA));
        tag(hotel.getId());

        assertThat(person(PRIYA)).satisfies(p -> {
            assertThat(p.letGo()).isEqualByComparingTo("1000");
            assertThat(p.owedToYou()).isEqualByComparingTo("0");
        });
        // A let-go part is the user's own spending again.
        assertThat(summary().figures().yourShare()).isEqualByComparingTo("2000");
        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    @Test
    void officeBillShownApart() {
        Transaction taxi = shopBill(2400, 4);
        splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, OFFICE, null, null, 1)), null, true));
        tag(taxi.getId());

        PeopleDtos.EventFigures f = summary().figures();
        assertThat(f.total()).isEqualByComparingTo("2400");
        assertThat(f.yourShare()).isEqualByComparingTo("0");
        assertThat(f.office()).isNotNull();
        assertThat(f.office().total()).isEqualByComparingTo("2400");
        assertThat(f.office().received()).isEqualByComparingTo("0");
        assertThat(f.office().waiting()).isEqualByComparingTo("2400");
        // The employer is no one the user is owed by on the trip.
        assertThat(summary().people()).isEmpty();
        assertThat(f.owedToYou()).isEqualByComparingTo("0");
        assertThat(billOf(taxi.getId()).reimbursable()).isTrue();
    }

    /** Review focus 3: a tagged bill later deleted or turned into a transfer adds nothing. */
    @Test
    void deletedOrTransferBillDropsOut() {
        Transaction kept = shopBill(700, 3);
        Transaction deleted = shopBill(900, 3);
        Transaction moved = shopBill(1100, 3);
        tag(kept.getId(), deleted.getId(), moved.getId());

        deleted.setDeletedAt(Instant.now());
        transactionRepository.save(deleted);
        moved.setReconciliationStatus(Transaction.ReconciliationStatus.TRANSFER);
        transactionRepository.save(moved);

        PeopleDtos.EventDto e = summary();
        assertThat(e.figures().total()).isEqualByComparingTo("700");
        assertThat(e.figures().yourShare()).isEqualByComparingTo("700");
        assertThat(e.bills()).hasSize(2);
        assertThat(billOf(moved.getId()).counted()).isFalse();
        assertThat(billOf(moved.getId()).yourShare()).isEqualByComparingTo("0");
        assertThat(events.list(userId).get(0).total()).isEqualByComparingTo("700");
    }

    /** Review focus 4: a person reached by two joined UPI ids is one person. */
    @Test
    void joinedPersonAppearsOnce() {
        Transaction hotel = shopBill(3000, 3);
        splitEqually(hotel, RAHUL, RAHUL_OTHER);
        Transaction dinner = shopBill(900, 4);
        splits.save(userId, dinner.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.AMOUNT, null,
                List.of(new PeopleDtos.PartRequest(null, RAHUL_OTHER, null, new BigDecimal("300"), null))));
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, RAHUL_OTHER, RAHUL);
        tag(hotel.getId(), dinner.getId());

        assertThat(summary().people()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.theirPart()).isEqualByComparingTo("2300");
            assertThat(p.owedToYou()).isEqualByComparingTo("2300");
        });
    }

    /** Review focus 5: a refund on a tagged bill is netted, as Reports net it. */
    @Test
    void refundIsNetted() {
        Transaction hotel = shopBill(4000, 3);
        Transaction refund = txn(Transaction.Type.INCOME, 1000, "vpa:beach.shack", CounterpartyType.BUSINESS, 6);
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        refund.setRefundOfTransactionId(hotel.getId());
        transactionRepository.save(refund);
        tag(hotel.getId());

        assertThat(billOf(hotel.getId()).amount()).isEqualByComparingTo("3000");
        assertThat(billOf(hotel.getId()).paymentAmount()).isEqualByComparingTo("4000");
        assertThat(summary().figures().total()).isEqualByComparingTo("3000");
        assertThat(summary().figures().yourShare()).isEqualByComparingTo("3000");
        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    /** Your share is exactly what Reports count as spending for the tagged bills. The 30 is the three
     *  setUp payments to Rahul, Rahul's other id and Priya, which are in no event. */
    @Test
    void yourShareMatchesReports() {
        Transaction hotel = shopBill(3000, 3);
        splitEqually(hotel, RAHUL, PRIYA);
        Transaction dinner = shopBill(1200, 4);
        Transaction toRahul = txn(Transaction.Type.EXPENSE, 500, RAHUL, CounterpartyType.PERSON, 4);
        people.addEntry(userId, new PeopleDtos.EntryRequest(toRahul.getId(), LoanEntry.Direction.LENT, null, null, null));
        tag(hotel.getId(), dinner.getId(), toRahul.getId());

        assertThat(summary().figures().yourShare()).isEqualByComparingTo("2200");
        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    /** Spec §8: a deleted bill leaves the event -- not listed, not counted, not in the bill count. */
    @Test
    void deletedBillLeavesTheEvent() {
        Transaction kept = shopBill(700, 3);
        Transaction deleted = shopBill(900, 3);
        tag(kept.getId(), deleted.getId());
        deleted.setDeletedAt(Instant.now());
        transactionRepository.save(deleted);

        assertThat(summary().bills()).extracting(PeopleDtos.EventBillDto::txnId).containsExactly(kept.getId());
        assertThat(events.list(userId).get(0).billCount()).isEqualTo(1);
    }

    /** Lent, let go, then some came back after all: the trip shows what the person page shows. */
    @Test
    void lentLetGoThenPaidBack() {
        Transaction toRahul = txn(Transaction.Type.EXPENSE, 500, RAHUL, CounterpartyType.PERSON, 4);
        people.addEntry(userId, new PeopleDtos.EntryRequest(toRahul.getId(), LoanEntry.Direction.LENT, null, null, null));
        people.settle(userId, new PeopleDtos.SettleRequest(RAHUL, PeopleDtos.SettleHow.LET_GO));
        Transaction back = txn(Transaction.Type.INCOME, 200, RAHUL, CounterpartyType.PERSON, 6);
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK, null, null, null));
        tag(toRahul.getId());

        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.theirPart()).isEqualByComparingTo("500");
            assertThat(p.letGo()).isEqualByComparingTo("300");
            assertThat(p.paid()).isEqualByComparingTo("200");
            assertThat(p.owedToYou()).isEqualByComparingTo("0");
        });
        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    /** Money lent under a UPI id later joined to the person: one person on the trip. */
    @Test
    void lentToAJoinedIdAppearsOnce() {
        Transaction hotel = shopBill(3000, 3);
        splitEqually(hotel, RAHUL);
        Transaction toOther = txn(Transaction.Type.EXPENSE, 500, RAHUL_OTHER, CounterpartyType.PERSON, 4);
        people.addEntry(userId, new PeopleDtos.EntryRequest(toOther.getId(), LoanEntry.Direction.LENT, null, null, null));
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, RAHUL_OTHER, RAHUL);
        tag(hotel.getId(), toOther.getId());

        assertThat(summary().people()).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(RAHUL);
            assertThat(p.theirPart()).isEqualByComparingTo("2000");
            assertThat(p.owedToYou()).isEqualByComparingTo("2000");
        });
    }

    /** A refund after a friend paid their part: they paid more than their part now is, so the user owes
     *  them the difference (the overpay flip). It is never "owed to you" below zero. */
    @Test
    void refundAfterAFriendPaidShowsWhatYouOwe() {
        Transaction hotel = shopBill(3000, 3);
        PeopleDtos.SplitDto s = splitEqually(hotel, RAHUL);
        Transaction fromRahul = txn(Transaction.Type.INCOME, 1500, RAHUL, CounterpartyType.PERSON, 5);
        splits.pay(userId, partOf(s, RAHUL), new PeopleDtos.PartPaymentRequest(fromRahul.getId(), null));
        Transaction refund = txn(Transaction.Type.INCOME, 2000, "vpa:beach.shack", CounterpartyType.BUSINESS, 6);
        refund.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        refund.setRefundOfTransactionId(hotel.getId());
        transactionRepository.save(refund);
        tag(hotel.getId());

        BigDecimal balance = people.people(userId).stream().filter(p -> p.personKey().equals(RAHUL)).findFirst()
                .map(PeopleDtos.PersonDto::owedToUser).orElse(BigDecimal.ZERO);
        PeopleDtos.EventPersonDto p = person(RAHUL);
        assertThat(p.owedToYou()).isGreaterThanOrEqualTo(BigDecimal.ZERO);
        assertThat(p.youOwe()).isGreaterThanOrEqualTo(BigDecimal.ZERO);
        // The trip agrees with the person's balance: what they owe less what the user owes them.
        assertThat(p.owedToYou().subtract(p.youOwe())).isEqualByComparingTo(balance);
        assertThat(summary().figures().net()).isEqualByComparingTo(balance);
        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    @Test
    void officeBillYourShareMatchesReports() {
        Transaction taxi = shopBill(2400, 4);
        splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, OFFICE, null, null, 1)), null, true));
        Transaction dinner = shopBill(800, 4);
        tag(taxi.getId(), dinner.getId());

        assertThat(summary().figures().yourShare()).isEqualByComparingTo(reportsSpend().subtract(new BigDecimal("30")));
    }

    /** Family rules apply as everywhere: the trip says who is family, as the People list does. */
    @Test
    void familyIsMarked() {
        Transaction hotel = shopBill(3000, 3);
        splitEqually(hotel, RAHUL, PRIYA);
        jdbc.update("INSERT INTO person_settings (user_id, person_key, family) VALUES (?, ?, true)", userId, PRIYA);
        tag(hotel.getId());

        assertThat(person(PRIYA).family()).isTrue();
        assertThat(person(RAHUL).family()).isFalse();
    }

    @Test
    void taggingChangesNoFigure() {
        Transaction hotel = shopBill(3000, 3);
        PeopleDtos.SplitDto s = splitEqually(hotel, RAHUL, PRIYA);
        Transaction fromRahul = txn(Transaction.Type.INCOME, 400, RAHUL, CounterpartyType.PERSON, 5);
        splits.pay(userId, partOf(s, RAHUL), new PeopleDtos.PartPaymentRequest(fromRahul.getId(), null));
        Transaction toPriya = txn(Transaction.Type.EXPENSE, 500, PRIYA, CounterpartyType.PERSON, 4);
        people.addEntry(userId, new PeopleDtos.EntryRequest(toPriya.getId(), LoanEntry.Direction.LENT, null, null, null));
        Transaction dinner = shopBill(1200, 4);

        Object before = snapshot();
        tag(hotel.getId(), toPriya.getId(), dinner.getId());
        assertThat(snapshot()).isEqualTo(before);
        events.removeBill(userId, eventId, dinner.getId());
        assertThat(snapshot()).isEqualTo(before);
        events.edit(userId, eventId, new PeopleDtos.EventRequest("Goa trip", null, null, com.finora.entity.Event.Status.ARCHIVED));
        assertThat(snapshot()).isEqualTo(before);
        events.delete(userId, eventId);
        assertThat(snapshot()).isEqualTo(before);
    }

    private Object snapshot() {
        var report = reportService.forMonth(userId, month.toString());
        return List.of(report.expense().stripTrailingZeros().toPlainString(), report.income().stripTrailingZeros().toPlainString(),
                people.people(userId).stream().map(p -> p.personKey() + "=" + p.owedToUser().stripTrailingZeros().toPlainString())
                        .sorted().toList(),
                people.spendingAdjustments(userId).toString());
    }

    // ---- Bills a friend paid (Part 16, PR 3) ----

    /** {@code payer} paid {@code total}; the user's part is {@code mine}. */
    private UUID friendBill(String payer, int total, int mine, int day) {
        PeopleDtos.EventDto after = friendBills.add(userId, eventId, new PeopleDtos.OtherBillRequest(payer, null,
                month.atDay(day), BigDecimal.valueOf(total), "Sample dinner", food.getId(), BillSplit.Mode.AMOUNT, null,
                true, null, BigDecimal.valueOf(mine), List.of()));
        return after.otherBills().getFirst().id();
    }

    @Test
    void tripCountsFriendBill() {
        Transaction hotel = shopBill(6000, 3);
        splitEqually(hotel, RAHUL);
        tag(hotel.getId());
        UUID dinner = friendBill(PRIYA, 3000, 1000, 4);

        PeopleDtos.EventDto e = summary();
        PeopleDtos.EventFigures f = e.figures();
        assertThat(f.total()).isEqualByComparingTo("9000");
        assertThat(f.youPaid()).isEqualByComparingTo("6000");
        assertThat(f.yourShare()).isEqualByComparingTo("4000");
        assertThat(f.owedToYou()).isEqualByComparingTo("3000");
        assertThat(f.youOwe()).isEqualByComparingTo("1000");
        assertThat(f.net()).isEqualByComparingTo("2000");
        assertThat(person(PRIYA).youOwe()).isEqualByComparingTo("1000");
        assertThat(e.otherBills()).singleElement().satisfies(b -> {
            assertThat(b.id()).isEqualTo(dinner);
            assertThat(b.payerKey()).isEqualTo(PRIYA);
            assertThat(b.total()).isEqualByComparingTo("3000");
            assertThat(b.yourPart()).isEqualByComparingTo("1000");
            assertThat(b.youOwe()).isEqualByComparingTo("1000");
            assertThat(b.category()).isEqualTo("Food and Dining");
            assertThat(b.mode()).isEqualTo("AMOUNT");
            assertThat(b.editable()).isTrue();
            assertThat(b.parts()).singleElement().satisfies(p -> {
                assertThat(p.personKey()).isNull();
                assertThat(p.amount()).isEqualByComparingTo("1000");
            });
        });
        // The events list shows the same trip total.
        assertThat(events.list(userId)).singleElement().satisfies(i -> assertThat(i.total()).isEqualByComparingTo("9000"));
    }

    @Test
    void cancelOutShowsBothSides() {
        Transaction hotel = shopBill(6000, 3);
        splitEqually(hotel, RAHUL);
        tag(hotel.getId());
        friendBill(RAHUL, 4000, 2000, 5);

        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.owedToYou()).isEqualByComparingTo("3000");
            assertThat(p.youOwe()).isEqualByComparingTo("2000");
            assertThat(p.paid()).isEqualByComparingTo("0");
        });
        PeopleDtos.EventFigures f = summary().figures();
        assertThat(f.owedToYou()).isEqualByComparingTo("3000");
        assertThat(f.youOwe()).isEqualByComparingTo("2000");
        assertThat(f.net()).isEqualByComparingTo("1000");
        // The balance agrees: Rahul owes the user what is left after the cancel-out.
        assertThat(people.person(userId, RAHUL).owedToUser()).isEqualByComparingTo("1000");
    }

    @Test
    void cancelOutOnLentPaymentShowsBothSides() {
        Transaction cab = txn(Transaction.Type.EXPENSE, 3000, RAHUL, CounterpartyType.PERSON, 3);
        loanEntries.save(new LoanEntry(userId, RAHUL, cab.getId(), LoanEntry.Direction.LENT, cab.getAmount()));
        tag(cab.getId());
        friendBill(RAHUL, 4000, 2000, 5);

        assertThat(person(RAHUL)).satisfies(p -> {
            assertThat(p.owedToYou()).isEqualByComparingTo("3000");
            assertThat(p.youOwe()).isEqualByComparingTo("2000");
            assertThat(p.paid()).isEqualByComparingTo("0");
        });
        assertThat(summary().figures().net()).isEqualByComparingTo("1000");
    }

    @Test
    void repaidDebitNotCounted() {
        UUID dinner = friendBill(PRIYA, 3000, 1000, 4);
        Transaction back = txn(Transaction.Type.EXPENSE, 1000, PRIYA, CounterpartyType.PERSON, 8);
        loanEntries.save(new LoanEntry(userId, PRIYA, back.getId(), LoanEntry.Direction.REPAID, back.getAmount()));
        tag(back.getId());

        PeopleDtos.EventDto e = summary();
        assertThat(billOf(back.getId()).counted()).isFalse();
        assertThat(billOf(back.getId()).payingBack()).isTrue();
        assertThat(e.figures().total()).isEqualByComparingTo("3000");
        assertThat(e.figures().youPaid()).isEqualByComparingTo("0");
        assertThat(e.figures().yourShare()).isEqualByComparingTo("1000");
        assertThat(e.figures().youOwe()).isEqualByComparingTo("0");
        assertThat(e.otherBills()).singleElement().satisfies(b -> {
            assertThat(b.id()).isEqualTo(dinner);
            assertThat(b.youOwe()).isEqualByComparingTo("0");
            assertThat(b.editable()).isFalse();
        });
    }

    @Test
    void friendPartReachesOldAppsAsBorrowed() {
        UUID dinner = friendBill(PRIYA, 3000, 1000, 4);

        PeopleDtos.PersonDetailDto priya = people.person(userId, PRIYA);

        assertThat(priya.owedToUser()).isEqualByComparingTo("-1000");
        assertThat(priya.timeline()).filteredOn(i -> dinner.equals(i.otherBillId())).singleElement().satisfies(i -> {
            assertThat(i.kind()).isEqualTo("BORROWED");
            assertThat(i.amount()).isEqualByComparingTo("1000");
            assertThat(i.entryId()).isNull();
            assertThat(i.partId()).isNull();
            assertThat(i.open()).isTrue();
            assertThat(i.date()).isEqualTo(month.atDay(4));
        });
        assertThat(priya.openItems()).singleElement().satisfies(o -> {
            assertThat(o.kind()).isEqualTo("BORROWED");
            // The summary shared with them names the bill, not only "borrowed": there is no payment to take a note from.
            assertThat(o.note()).isEqualTo("Sample dinner");
        });
    }

    @Test
    void openItemsNameTheirBill() {
        Transaction hotel = shopBill(6000, 3);
        splitEqually(hotel, PRIYA);
        UUID dinner = friendBill(RAHUL, 4000, 2000, 5);

        // PR 4: the trip page's summary lists only the trip's own lines, so each open item names its bill.
        assertThat(people.person(userId, PRIYA).openItems()).singleElement().satisfies(o -> {
            assertThat(o.txnId()).isEqualTo(hotel.getId());
            assertThat(o.otherBillId()).isNull();
        });
        assertThat(people.person(userId, RAHUL).openItems()).singleElement().satisfies(o -> {
            assertThat(o.txnId()).isNull();
            assertThat(o.otherBillId()).isEqualTo(dinner);
        });
    }
}
