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
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * People Part 17 PR 2: the reminders a user has on a given day, read from the same settle questions and
 * waiting reimbursements Insights shows. Invented people and amounts.
 */
class PeopleRemindersIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private BillSplitService splits;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private FriendBillService friendBills;
    @Autowired private EventService events;

    private static final String ASHA = "vpa:asha.verma.test";
    private static final String RAVI = "vpa:ravi.menon.test";
    private static final String ACME = "name:acme widgets";
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);
    private final LocalDate longAgo = today.minusYears(1);

    private UUID userId;
    private UUID accountId;
    private Category travel;

    @BeforeEach
    void setUp() {
        newUser();
    }

    private void newUser() {
        User u = new User();
        u.setEmail("reminders-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Reminder User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Reminder Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        travel = new Category();
        travel.setUserId(userId);
        travel.setName("Travel");
        travel = categoryRepository.save(travel);
    }

    private Transaction txn(Transaction.Type type, int amount, String key, LocalDate day) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private PeopleDtos.EntryDto lent(String key, int amount, LocalDate day, LocalDate due) {
        Transaction t = txn(Transaction.Type.EXPENSE, amount, key, day);
        PeopleDtos.EntryDto e = people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), LoanEntry.Direction.LENT));
        return due == null ? e : people.setEntryDueDate(userId, e.id(), due);
    }

    private UUID reimbursable(LocalDate billDay) {
        // The employer is someone the user's bank shows: their salary comes from them.
        Transaction salary = txn(Transaction.Type.INCOME, 80000, ACME, billDay.minusDays(20));
        salary.setCounterpartyType(CounterpartyType.BUSINESS);
        transactionRepository.save(salary);
        Transaction taxi = txn(Transaction.Type.EXPENSE, 2400, "vpa:cabs.test", billDay);
        taxi.setCounterpartyType(CounterpartyType.BUSINESS);
        taxi.setCategoryId(travel.getId());
        transactionRepository.save(taxi);
        return splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, ACME, null, null, 1)), null, true)).parts().get(0).partId();
    }

    private List<PeopleReminder> on(LocalDate day) { return people.reminders(userId, day, longAgo); }

    @Test
    void dueDatePassedGivesDueReminderDayAfter() {
        LocalDate due = today.plusDays(10);
        lent(ASHA, 1000, today.minusDays(5), due);

        assertThat(on(due)).isEmpty();
        assertThat(on(due.plusDays(1))).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.DUE_PASSED);
            assertThat(r.day()).isEqualTo(due.plusDays(1));
            assertThat(r.personKey()).isEqualTo(ASHA);
            assertThat(r.outboxKey()).startsWith("PEOPLE_DUE_PASSED_").doesNotContain("asha").doesNotContain("vpa");
            assertThat(r.outboxKey()).hasSize("PEOPLE_DUE_PASSED_".length() + 32);
        });
    }

    @Test
    void borrowedWithDueGivesRepayReminder() {
        Transaction in = txn(Transaction.Type.INCOME, 800, RAVI, today.minusDays(2));
        PeopleDtos.EntryDto e = people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.BORROWED));
        LocalDate due = today.plusDays(3);
        people.setEntryDueDate(userId, e.id(), due);

        assertThat(on(due.plusDays(1))).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.REPAY_DUE_PASSED);
            assertThat(r.personKey()).isEqualTo(RAVI);
            assertThat(r.outboxKey()).startsWith("PEOPLE_REPAY_DUE_PASSED_");
        });
    }

    /** Part 16 PR 3: the user's part of a bill a friend paid is money the user owes them. With no due date it
     *  is asked about as "you owe" (SETTLE_OWED) once it has been open a while, and never pushed -- as money
     *  borrowed with no due date. */
    @Test
    void friendBillPartAsksYouOweButNeverPushes() {
        txn(Transaction.Type.EXPENSE, 10, RAVI, today.minusDays(90));
        UUID trip = events.create(userId, new PeopleDtos.EventRequest("Sample trip", null, null, null)).id();
        friendBills.add(userId, trip, new PeopleDtos.OtherBillRequest(RAVI, null, today.minusDays(70),
                BigDecimal.valueOf(1600), "Sample dinner", null, com.finora.entity.BillSplit.Mode.EQUAL, null, true, null,
                null, List.of()));

        assertThat(on(today)).isEmpty();
        assertThat(people.suggestions(userId, java.util.Set.of("SETTLE_OWED")).items())
                .filteredOn(q -> "SETTLE_OWED".equals(q.kind())).singleElement().satisfies(q -> {
                    assertThat(q.personKey()).isEqualTo(RAVI);
                    assertThat(q.owed()).isEqualByComparingTo("800");
                });
    }

    @Test
    void borrowedWithoutDueNeverReminds() {
        Transaction in = txn(Transaction.Type.INCOME, 800, RAVI, today.minusDays(70));
        people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.BORROWED));

        assertThat(on(today)).isEmpty();
    }

    @Test
    void owedSixtyDaysGivesOwedAWhile() {
        lent(ASHA, 1500, today.minusDays(10), null);

        assertThat(on(today.plusDays(49))).isEmpty();
        assertThat(on(today.plusDays(50))).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.OWED_A_WHILE);
            assertThat(r.day()).isEqualTo(today.plusDays(50));
            assertThat(r.outboxKey()).startsWith("PEOPLE_OWED_A_WHILE_");
        });
    }

    @Test
    void familyNeverReminded() {
        lent(ASHA, 1000, today.minusDays(5), today.plusDays(1));
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(ASHA, true));

        assertThat(on(today.plusDays(5))).isEmpty();
    }

    @Test
    void keepWaitingStopsIt() {
        LocalDate due = today.plusDays(1);
        PeopleDtos.EntryDto e = lent(ASHA, 1000, today.minusDays(5), due);
        jdbc.update("INSERT INTO insight_acknowledgements (id, user_id, kind, item_key, acknowledged_at)"
                + " VALUES (gen_random_uuid(), ?, 'SETTLE', ?, now())", userId, ASHA + "|" + e.id() + "|due:" + due);

        assertThat(on(due.plusDays(1))).isEmpty();
    }

    @Test
    void newDueDateMakesNewKey() {
        PeopleDtos.EntryDto e = lent(ASHA, 1000, today.minusDays(5), today.plusDays(1));
        String first = on(today.plusDays(3)).get(0).outboxKey();

        people.setEntryDueDate(userId, e.id(), today.plusDays(2));

        assertThat(on(today.plusDays(3)).get(0).outboxKey()).isNotEqualTo(first);
    }

    @Test
    void reimbursementOnDayThirty() {
        UUID partId = reimbursable(today.minusDays(5));

        assertThat(on(today.plusDays(24))).isEmpty();
        assertThat(on(today.plusDays(25))).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.REIMBURSEMENT_WAITING);
            assertThat(r.day()).isEqualTo(today.plusDays(25));
            assertThat(r.personKey()).isEqualTo(ACME);
            assertThat(r.outboxKey()).isEqualTo("PEOPLE_REIMBURSEMENT_WAITING_" + partId);
        });

        splits.letGo(userId, partId);
        assertThat(on(today.plusDays(25))).isEmpty();
    }

    @Test
    void oneQuestionOnePushEvenWithMixedItems() {
        lent(ASHA, 700, today.minusDays(10), null);
        lent(ASHA, 300, today.minusDays(5), today.plusDays(1));

        assertThat(on(today.plusDays(2))).singleElement()
                .satisfies(r -> assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.DUE_PASSED));
        assertThat(on(today.plusDays(60))).singleElement()
                .satisfies(r -> assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.DUE_PASSED));
    }

    @Test
    void questionDueBeforeLaunchNeverPushes() {
        lent(ASHA, 1000, today.minusDays(5), today.plusDays(1));
        lent(RAVI, 900, today.minusDays(70), null);

        assertThat(people.reminders(userId, today.plusDays(10), today.plusDays(5))).isEmpty();
        // Insights still asks about Ravi: only the push leaves it alone.
        assertThat(people.suggestions(userId).items()).anySatisfy(s -> assertThat(s.kind()).isEqualTo("SETTLE"));
        assertThat(people.reminders(userId, today, today)).isEmpty();
    }

    @Test
    void orderedDueThenReimbursementThenOwed() {
        lent(ASHA, 1200, today.minusDays(70), null);
        lent(RAVI, 600, today.minusDays(5), today.plusDays(1));
        reimbursable(today.minusDays(40));

        assertThat(people.reminders(userId, today.plusDays(2), today.minusDays(30)))
                .extracting(PeopleReminder::kind)
                .containsExactly(PeopleReminder.Kind.DUE_PASSED, PeopleReminder.Kind.REIMBURSEMENT_WAITING,
                        PeopleReminder.Kind.OWED_A_WHILE);
    }

    @Test
    void nothingWithoutLiveAccounts() {
        lent(ASHA, 1000, today.minusDays(70), null);
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", accountId);

        assertThat(on(today)).isEmpty();
    }

    /** Outbox keys are unique across every user (V125): two users who split with the same friend, with no
     *  loan entry to tell them apart, must still each get their own reminder. */
    @Test
    void twoUsersSplittingWithTheSameFriendGetDifferentKeys() {
        String first = splitWithAshaDue(today.plusDays(1));
        UUID firstUser = userId;
        newUser();
        String second = splitWithAshaDue(today.plusDays(1));

        assertThat(first).isNotEqualTo(second);
        assertThat(userId).isNotEqualTo(firstUser);
    }

    private String splitWithAshaDue(LocalDate due) {
        txn(Transaction.Type.EXPENSE, 10, ASHA, today.minusDays(40));
        Transaction bill = txn(Transaction.Type.EXPENSE, 1200, "vpa:cafe.test", today.minusDays(3));
        bill.setCounterpartyType(CounterpartyType.BUSINESS);
        bill.setCategoryId(travel.getId());
        transactionRepository.save(bill);
        splits.save(userId, bill.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.EQUAL, null,
                List.of(new PeopleDtos.PartRequest(null, ASHA, null, null, null)), null, null, due, true));
        List<PeopleReminder> due2 = on(due.plusDays(1));
        assertThat(due2).singleElement().satisfies(r -> assertThat(r.kind()).isEqualTo(PeopleReminder.Kind.DUE_PASSED));
        return due2.get(0).outboxKey();
    }

    /** Like Insights: a reimbursement whose bill is no longer in a live account is not reminded about. */
    @Test
    void reimbursementWhoseBillAccountWasDeletedIsNotReminded() {
        UUID keep = accountId;
        Account other = new Account();
        other.setUserId(userId);
        other.setName("Reminder Card");
        other.setAccountType(Account.Type.SAVINGS);
        other.setBalance(BigDecimal.valueOf(1000));
        accountId = accountRepository.save(other).getId();
        reimbursable(today.minusDays(40));
        assertThat(people.suggestions(userId, PeopleSuggestions.ASKED_FOR).waitingReimbursements()).hasSize(1);

        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", accountId);
        accountId = keep;

        assertThat(people.suggestions(userId, PeopleSuggestions.ASKED_FOR).waitingReimbursements()).isEmpty();
        assertThat(people.reminders(userId, today, longAgo)).isEmpty();
    }
}
