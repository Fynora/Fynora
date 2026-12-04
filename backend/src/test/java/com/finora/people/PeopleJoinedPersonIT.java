package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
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
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Payee joins design, sections 6 and 8: the People screens read a joined person as one, whichever
 * spelling a payment, an answer or a request is under. Joins are written straight into the table here;
 * the service that makes them is tested on its own.
 */
class PeopleJoinedPersonIT extends AbstractIntegrationTest {

    private static final String MAIN = "vpa:ravi.k";
    private static final String OTHER = "name:ravi kumar";

    @Autowired private PeopleService people;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;

    private UUID userId;
    private UUID accountId;
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("people-joined-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Joined Person User");
        userId = userRepository.save(u).getId();
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Joined Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
    }

    private Transaction txn(Transaction.Type type, int amount, String key, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(date);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private void join(String payee, String main) {
        jdbc.update("INSERT INTO payee_joins (user_id, payee_key, main_key) VALUES (?, ?, ?)", userId, payee, main);
    }

    private void entry(Transaction t, LoanEntry.Direction direction) {
        people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), direction));
    }

    @Test
    void eitherKeyOpensTheMainPersonWithBothTimelines() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(10));
        Transaction back = txn(Transaction.Type.INCOME, 400, MAIN, today.minusDays(5));
        entry(lent, LoanEntry.Direction.LENT);
        entry(back, LoanEntry.Direction.PAID_BACK);
        join(OTHER, MAIN);

        PeopleDtos.PersonDetailDto person = people.person(userId, OTHER);

        assertThat(person.personKey()).isEqualTo(MAIN);
        assertThat(person.owedToUser()).isEqualByComparingTo("600");
        assertThat(person.timeline()).extracting(PeopleDtos.TimelineItem::txnId).containsExactly(lent.getId(), back.getId());
        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(MAIN);
            assertThat(p.owedToUser()).isEqualByComparingTo("600");
        });
        assertThat(people.personOf(userId, lent.getId()).personKey()).isEqualTo(MAIN);
        assertThat(people.paymentPeople(userId, lent.getId()).person().personKey()).isEqualTo(MAIN);
    }

    @Test
    void familyIfEitherIs_andTurningItOffClearsBoth() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(10));
        entry(lent, LoanEntry.Direction.LENT);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(OTHER, true));
        join(OTHER, MAIN);

        assertThat(people.people(userId)).singleElement().extracting(PeopleDtos.PersonDto::family).isEqualTo(true);
        assertThat(people.person(userId, MAIN).family()).isTrue();

        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest(MAIN, false));

        assertThat(people.person(userId, OTHER).family()).isFalse();
        assertThat(people.familyKeys(userId)).isEmpty();
    }

    @Test
    void theMainsGivenNameWins_elseTheOthers() {
        txn(Transaction.Type.EXPENSE, 100, OTHER, today.minusDays(3));
        txn(Transaction.Type.EXPENSE, 100, MAIN, today.minusDays(2));
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest(OTHER, "Ravi"));
        join(OTHER, MAIN);

        assertThat(people.person(userId, MAIN).label()).isEqualTo("Ravi");

        people.renamePerson(userId, new PeopleDtos.PersonNameRequest(MAIN, "Ravi K"));

        assertThat(people.person(userId, OTHER).label()).isEqualTo("Ravi K");
    }

    @Test
    void paidInCashOnAJoinedPersonIsOneLineOnTheMainKey() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(10));
        entry(lent, LoanEntry.Direction.LENT);
        join(OTHER, MAIN);

        people.settle(userId, new PeopleDtos.SettleRequest(OTHER, PeopleDtos.SettleHow.CASH));

        assertThat(jdbc.queryForList("SELECT person_key FROM loan_entries WHERE user_id = ? AND direction = 'CASH_SETTLED'",
                String.class, userId)).containsExactly(MAIN);
        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void lettingGoCoversLoansUnderBothSpellings_eachKeepingItsPaymentsKey() {
        Transaction a = txn(Transaction.Type.EXPENSE, 300, OTHER, today.minusDays(10));
        Transaction b = txn(Transaction.Type.EXPENSE, 200, MAIN, today.minusDays(9));
        entry(a, LoanEntry.Direction.LENT);
        entry(b, LoanEntry.Direction.LENT);
        join(OTHER, MAIN);

        people.settle(userId, new PeopleDtos.SettleRequest(MAIN, PeopleDtos.SettleHow.LET_GO));

        assertThat(jdbc.queryForList("SELECT txn_id || '=' || person_key FROM loan_entries WHERE user_id = ? AND direction = 'LET_GO'",
                String.class, userId)).containsExactlyInAnyOrder(a.getId() + "=" + OTHER, b.getId() + "=" + MAIN);
        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void paidBackFromTheOtherSpellingCanNameTheLoan() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(10));
        Transaction back = txn(Transaction.Type.INCOME, 1000, MAIN, today.minusDays(5));
        join(OTHER, MAIN);

        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK, null, lent.getId()));

        assertThat(people.people(userId)).isEmpty();
    }

    @Test
    void theSettleQuestionIsAskedOnce_andStaysAnsweredUnderTheOldKey() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(70));
        entry(lent, LoanEntry.Direction.LENT);
        String entryId = jdbc.queryForObject("SELECT id::text FROM loan_entries WHERE user_id = ?", String.class, userId);
        jdbc.update("INSERT INTO insight_acknowledgements (user_id, kind, item_key) VALUES (?, 'SETTLE', ?)",
                userId, OTHER + "|" + entryId);
        txn(Transaction.Type.EXPENSE, 50, MAIN, today.minusDays(2));
        join(OTHER, MAIN);

        assertThat(people.suggestions(userId, Set.of()).items()).noneMatch(s -> s.kind().startsWith("SETTLE"));

        jdbc.update("DELETE FROM insight_acknowledgements WHERE user_id = ?", userId);

        assertThat(people.suggestions(userId, Set.of()).items()).filteredOn(s -> s.kind().equals("SETTLE"))
                .singleElement().extracting(PeopleSuggestions.Suggestion::personKey).isEqualTo(MAIN);
    }

    @Test
    void noLentQuestionWhenTheOtherSpellingPaidItBack() {
        txn(Transaction.Type.EXPENSE, 1000, OTHER, today.minusDays(40));
        txn(Transaction.Type.INCOME, 1000, MAIN, today.minusDays(35));

        assertThat(people.suggestions(userId, Set.of()).items()).anyMatch(s -> s.kind().equals("LENT_CHECK"));

        join(OTHER, MAIN);

        assertThat(people.suggestions(userId, Set.of()).items()).noneMatch(s -> s.kind().equals("LENT_CHECK"));
    }

    @Test
    void aShareQuestionNeverOffersTheSendersOwnBillUnderTheOtherSpelling() {
        txn(Transaction.Type.EXPENSE, 900, OTHER, today.minusDays(3));
        Transaction credit = txn(Transaction.Type.INCOME, 300, MAIN, today.minusDays(2));
        join(OTHER, MAIN);

        assertThat(people.suggestions(userId, Set.of()).items())
                .filteredOn(s -> s.kind().equals("SHARE_CHECK") && s.txnId().equals(credit.getId()))
                .allSatisfy(s -> assertThat(s.bills()).isEmpty());
    }
}
