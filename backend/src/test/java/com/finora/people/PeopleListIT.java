package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.BillSplit;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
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

/** The People list (2026-12-06 design): everyone the apps treat as a person, with tag, balance and
 *  latest payment, newest first, with no cap. Synthetic payees only. */
class PeopleListIT extends AbstractIntegrationTest {

    @Autowired private PeopleService people;
    @Autowired private BillSplitService splits;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private org.springframework.transaction.support.TransactionTemplate tx;

    private UUID userId;
    private UUID accountId;
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @BeforeEach
    void setUp() {
        userId = newUser();
        accountId = newAccount(userId);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("people-list-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("People List User");
        return userRepository.save(u).getId();
    }

    private UUID newAccount(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accountRepository.save(a).getId();
    }

    private Transaction txn(UUID owner, UUID account, Transaction.Type type, int amount, String key,
                            CounterpartyType who, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(owner);
        t.setAccountId(account);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(who);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Transaction paid(int amount, String key, LocalDate date) {
        return txn(userId, accountId, Transaction.Type.EXPENSE, amount, key, CounterpartyType.PERSON, date);
    }

    private String typedIn(String name) {
        return tx.execute(status -> people.newTypedPerson(userId, name));
    }

    private List<String> keys() {
        return people.everyone(userId).stream().map(PeopleDtos.PeopleListItem::personKey).toList();
    }

    private PeopleDtos.PeopleListItem item(String key) {
        return people.everyone(userId).stream().filter(p -> p.personKey().equals(key)).findFirst().orElseThrow();
    }

    @Test
    void all_listsPeopleWithAndWithoutBalances_newestFirst() {
        paid(100, "vpa:sample.one", today.minusDays(9));
        Transaction lent = paid(700, "vpa:sample.three", today.minusDays(3));
        paid(200, "vpa:sample.two", today.minusDays(6));
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));

        assertThat(keys()).containsExactly("vpa:sample.three", "vpa:sample.two", "vpa:sample.one");
        assertThat(item("vpa:sample.three").owedToUser()).isEqualByComparingTo("700");
        assertThat(item("vpa:sample.three").latest()).isEqualTo(today.minusDays(3));
        assertThat(item("vpa:sample.two").owedToUser()).isEqualByComparingTo("0");
        assertThat(item("vpa:sample.one").label()).isNotBlank();
        assertThat(item("vpa:sample.one").typed()).isFalse();
    }

    @Test
    void all_aBorrowedBalanceIsNegative() {
        Transaction in = txn(userId, accountId, Transaction.Type.INCOME, 1200, "vpa:sample.lender",
                CounterpartyType.PERSON, today.minusDays(2));
        people.addEntry(userId, new PeopleDtos.EntryRequest(in.getId(), LoanEntry.Direction.BORROWED));

        assertThat(item("vpa:sample.lender").owedToUser()).isEqualByComparingTo("-1200");
    }

    @Test
    void all_joinedIdsShowOnce() {
        paid(100, "vpa:sample.main", today.minusDays(5));
        paid(100, "vpa:sample.other", today.minusDays(1));
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)",
                userId, "vpa:sample.other", "vpa:sample.main");

        assertThat(keys()).containsExactly("vpa:sample.main");
        assertThat(item("vpa:sample.main").latest()).isEqualTo(today.minusDays(1));
    }

    @Test
    void all_skipsShopsAndTypedInEmployersOnly() {
        txn(userId, accountId, Transaction.Type.EXPENSE, 400, "vpa:sample.store", CounterpartyType.BUSINESS, today.minusDays(4));
        Transaction taxi = txn(userId, accountId, Transaction.Type.EXPENSE, 900, "vpa:sample.cabs", CounterpartyType.BUSINESS, today.minusDays(3));
        Transaction taxi2 = txn(userId, accountId, Transaction.Type.EXPENSE, 500, "vpa:sample.cabs", CounterpartyType.BUSINESS, today.minusDays(2));
        Transaction dinner = txn(userId, accountId, Transaction.Type.EXPENSE, 1000, "vpa:sample.cafe", CounterpartyType.BUSINESS, today.minusDays(3));
        String office = typedIn("Sample Office");
        String both = typedIn("Sample Both");
        splits.save(userId, taxi.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, office, null, null, 1)), null, true));
        splits.save(userId, taxi2.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 0,
                List.of(new PeopleDtos.PartRequest(null, both, null, null, 1)), null, true));
        splits.save(userId, dinner.getId(), new PeopleDtos.SplitRequest(BillSplit.Mode.PARTS, 1,
                List.of(new PeopleDtos.PartRequest(null, both, null, null, 1)), null, false));

        // Same rule as the pickers: an employer typed in only for office bills is not a person in the list.
        assertThat(keys()).contains(both)
                .doesNotContain("vpa:sample.store", "vpa:sample.cabs", "vpa:sample.cafe", office);
    }

    @Test
    void all_includesTypedInPerson_last() {
        paid(100, "vpa:sample.real", today.minusDays(30));
        Transaction unclear = txn(userId, accountId, Transaction.Type.EXPENSE, 300, "masked:xx77",
                CounterpartyType.UNKNOWN, today.minusDays(1));
        String typedWithPayment = people.choosePerson(userId, unclear.getId(),
                new PeopleDtos.ChoosePersonRequest(null, "Sample Typed")).person().personKey();
        String typedAlone = typedIn("Sample Alone");
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(typedAlone, null, PersonRelationship.COOK, null));

        assertThat(keys()).containsExactly(typedWithPayment, "vpa:sample.real", typedAlone);
        assertThat(item(typedWithPayment).typed()).isTrue();
        assertThat(item(typedWithPayment).latest()).isEqualTo(today.minusDays(1));
        assertThat(item(typedAlone).typed()).isTrue();
        assertThat(item(typedAlone).latest()).isNull();
        assertThat(item(typedAlone).label()).isEqualTo("Sample Alone");
    }

    @Test
    void all_hasNoCap() {
        for (int i = 0; i < 55; i++) paid(100 + i, "vpa:sample.p" + i, today.minusDays(1 + i % 20));

        assertThat(people.everyone(userId)).hasSize(55);
    }

    @Test
    void all_carriesTagAndFamily() {
        paid(3000, "vpa:sample.cook", today.minusDays(2));
        paid(500, "vpa:sample.mother", today.minusDays(3));
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:sample.cook", null, PersonRelationship.COOK, null));
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("vpa:sample.mother", true));

        assertThat(item("vpa:sample.cook").relationship()).isEqualTo(PersonRelationship.COOK);
        assertThat(item("vpa:sample.cook").family()).isFalse();
        assertThat(item("vpa:sample.mother").family()).isTrue();
    }

    @Test
    void all_onlyOwnPeople() {
        UUID other = newUser();
        UUID otherAccount = newAccount(other);
        txn(other, otherAccount, Transaction.Type.EXPENSE, 100, "vpa:sample.theirs", CounterpartyType.PERSON, today.minusDays(1));
        paid(100, "vpa:sample.mine", today.minusDays(1));

        assertThat(keys()).containsExactly("vpa:sample.mine");
    }

    @Test
    void all_emptyForANewUser() {
        assertThat(people.everyone(userId)).isEmpty();
    }
}
