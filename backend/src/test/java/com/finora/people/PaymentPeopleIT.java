package com.finora.people;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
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
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** People spec Part 5: "Whose payment is this?" on a payment whose bank line names no one payee, and
 *  people typed in by name. */
class PaymentPeopleIT extends AbstractIntegrationTest {

    private static final String RAVI = "vpa:ravi.k";
    private static final String UNCLEAR = "masked:xx12";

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
        userId = newUser();
        accountId = newAccount(userId);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("payment-people-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Payment People User");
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

    private Transaction txn(UUID owner, UUID account, Transaction.Type type, int amount, String key, CounterpartyType who, LocalDate date) {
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

    private Transaction txn(Transaction.Type type, int amount, String key, LocalDate date) {
        return txn(userId, accountId, type, amount, key, CounterpartyType.PERSON, date);
    }

    private Transaction unclear(Transaction.Type type, int amount) {
        return txn(userId, accountId, type, amount, UNCLEAR, CounterpartyType.UNKNOWN, today.minusDays(2));
    }

    private PeopleDtos.PaymentPeopleDto choose(Transaction t, String key) {
        return people.choosePerson(userId, t.getId(), new PeopleDtos.ChoosePersonRequest(key, null));
    }

    private PeopleDtos.PaymentPeopleDto chooseNew(Transaction t, String name) {
        return people.choosePerson(userId, t.getId(), new PeopleDtos.ChoosePersonRequest(null, name));
    }

    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    @Test
    void anUnclearPaymentOffersTheChoice_andAClearOneDoesNot() {
        Transaction clear = txn(Transaction.Type.EXPENSE, 100, RAVI, today.minusDays(5));
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);

        PeopleDtos.PaymentPeopleDto row = people.paymentPeople(userId, payment.getId());
        assertThat(row.trackable()).isFalse();
        assertThat(row.canChoosePerson()).isTrue();
        assertThat(row.personChosen()).isFalse();
        assertThat(people.paymentPeople(userId, clear.getId()).canChoosePerson()).isFalse();
        assertThat(people.whoseCandidates(userId, clear.getId(), null)).isEmpty();
        assertThatThrownBy(() -> choose(clear, RAVI))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_PAYEE_IS_CLEAR));
    }

    @Test
    void chosenAsAnExistingPerson_itsLoanCountsForThem() {
        txn(Transaction.Type.EXPENSE, 100, RAVI, today.minusDays(5));
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);

        assertThat(people.whoseCandidates(userId, payment.getId(), "rav"))
                .extracting(PeopleDtos.WhoseCandidate::personKey).containsExactly(RAVI);
        PeopleDtos.PaymentPeopleDto row = choose(payment, RAVI);
        assertThat(row.trackable()).isTrue();
        assertThat(row.personChosen()).isTrue();
        assertThat(row.person().personKey()).isEqualTo(RAVI);

        people.addEntry(userId, new PeopleDtos.EntryRequest(payment.getId(), LoanEntry.Direction.LENT));

        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(RAVI);
            assertThat(p.owedToUser()).isEqualByComparingTo("1000");
        });
        assertThat(people.person(userId, RAVI).timeline()).extracting(PeopleDtos.TimelineItem::txnId).contains(payment.getId());
        assertThat(people.personOf(userId, payment.getId()).personKey()).isEqualTo(RAVI);
    }

    @Test
    void someoneNewIsTypedInByName_andListedNextTime() {
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);

        PeopleDtos.PaymentPeopleDto row = chooseNew(payment, "  Asha ");
        assertThat(row.person().label()).isEqualTo("Asha");
        String asha = row.person().personKey();
        assertThat(PersonKeys.isTyped(asha)).isTrue();

        people.addEntry(userId, new PeopleDtos.EntryRequest(payment.getId(), LoanEntry.Direction.LENT));
        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.label()).isEqualTo("Asha");
            assertThat(p.owedToUser()).isEqualByComparingTo("1000");
        });
        PeopleDtos.PersonDetailDto page = people.person(userId, asha);
        assertThat(page.label()).isEqualTo("Asha");
        assertThat(page.paymentTxnId()).isEqualTo(payment.getId());

        Transaction another = unclear(Transaction.Type.INCOME, 400);
        assertThat(people.whoseCandidates(userId, another.getId(), null)).singleElement().satisfies(c -> {
            assertThat(c.personKey()).isEqualTo(asha);
            assertThat(c.typed()).isTrue();
        });
        choose(another, asha);
        people.addEntry(userId, new PeopleDtos.EntryRequest(another.getId(), LoanEntry.Direction.PAID_BACK));
        assertThat(people.person(userId, asha).owedToUser()).isEqualByComparingTo("600");
    }

    @Test
    void thePersonPageIsAnchoredOnTheirOwnPayeesPayment_whenTheyHaveOne() {
        Transaction own = txn(Transaction.Type.EXPENSE, 100, RAVI, today.minusDays(20));
        Transaction chosen = unclear(Transaction.Type.EXPENSE, 1000);
        choose(chosen, RAVI);

        assertThat(people.person(userId, RAVI).paymentTxnId()).isEqualTo(own.getId());
    }

    @Test
    void twoPeopleCanShareAName() {
        String first = chooseNew(unclear(Transaction.Type.EXPENSE, 100), "Asha").person().personKey();
        String second = chooseNew(unclear(Transaction.Type.EXPENSE, 200), "Asha").person().personKey();

        assertThat(first).isNotEqualTo(second);
    }

    @Test
    void aNameTypedInFullComesFirst_soTheListsCapNeverHidesThem() {
        String asha = chooseNew(txn(userId, accountId, Transaction.Type.EXPENSE, 100, UNCLEAR, CounterpartyType.UNKNOWN,
                today.minusDays(40)), "Asha").person().personKey();
        for (int i = 1; i <= PeopleService.MAX_WHOSE_CANDIDATES; i++) {
            chooseNew(unclear(Transaction.Type.EXPENSE, 100 + i), "Asha Sample " + i);
        }
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);

        assertThat(people.whoseCandidates(userId, payment.getId(), "asha")).hasSize(PeopleService.MAX_WHOSE_CANDIDATES)
                .first().satisfies(c -> assertThat(c.personKey()).isEqualTo(asha));
        assertThat(people.whoseCandidates(userId, payment.getId(), " ASHA ")).first()
                .satisfies(c -> assertThat(c.personKey()).isEqualTo(asha));
    }

    @Test
    void aNameMustBeOneYouCanSee_andAtMost60() {
        Transaction payment = unclear(Transaction.Type.EXPENSE, 100);

        assertThatThrownBy(() -> chooseNew(payment, "   "))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        assertThatThrownBy(() -> chooseNew(payment, "a".repeat(61)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        assertThat(chooseNew(payment, "a".repeat(60)).trackable()).isTrue();
    }

    @Test
    void changingOrClearingIsRefusedWhileAnAnswerIsOnIt() {
        txn(Transaction.Type.EXPENSE, 100, RAVI, today.minusDays(5));
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);
        choose(payment, RAVI);
        PeopleDtos.EntryDto lent = people.addEntry(userId, new PeopleDtos.EntryRequest(payment.getId(), LoanEntry.Direction.LENT));

        assertThatThrownBy(() -> people.clearPerson(userId, payment.getId()))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_PERSON_HAS_ANSWER));
        assertThatThrownBy(() -> chooseNew(payment, "Asha"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_PERSON_HAS_ANSWER));
        assertThat(choose(payment, RAVI).person().personKey()).isEqualTo(RAVI);

        people.deleteEntry(userId, lent.id());
        PeopleDtos.PaymentPeopleDto row = people.clearPerson(userId, payment.getId());

        assertThat(row.trackable()).isFalse();
        assertThat(row.personChosen()).isFalse();
        assertThat(people.people(userId)).isEmpty();
        assertThatThrownBy(() -> people.addEntry(userId, new PeopleDtos.EntryRequest(payment.getId(), LoanEntry.Direction.LENT)))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
    }

    @Test
    void anotherCustomersPaymentOrPersonIsNeverReached() {
        UUID other = newUser();
        UUID otherAccount = newAccount(other);
        Transaction theirs = txn(other, otherAccount, Transaction.Type.EXPENSE, 100, UNCLEAR, CounterpartyType.UNKNOWN, today);
        txn(other, otherAccount, Transaction.Type.EXPENSE, 100, "vpa:someone.else", CounterpartyType.PERSON, today);
        String theirTyped = people.choosePerson(other, theirs.getId(), new PeopleDtos.ChoosePersonRequest(null, "Zed"))
                .person().personKey();
        Transaction mine = unclear(Transaction.Type.EXPENSE, 100);

        assertThatThrownBy(() -> choose(theirs, RAVI))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThatThrownBy(() -> choose(mine, "vpa:someone.else"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThatThrownBy(() -> choose(mine, theirTyped))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThat(people.whoseCandidates(userId, mine.getId(), null)).isEmpty();
    }

    @Test
    void aDeletedPaymentCountsForNoOne_andItsChoiceComesBackWithIt() {
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);
        chooseNew(payment, "Asha");
        people.addEntry(userId, new PeopleDtos.EntryRequest(payment.getId(), LoanEntry.Direction.LENT));

        // A delete is soft (deleted_at): the choice stays beside its loan entry, as the entry itself does.
        transactionRepository.deleteById(payment.getId());
        assertThat(people.people(userId)).isEmpty();

        jdbc.update("UPDATE transactions SET deleted_at = NULL WHERE id = ?", payment.getId());
        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.label()).isEqualTo("Asha");
            assertThat(p.owedToUser()).isEqualByComparingTo("1000");
        });
    }

    @Test
    void aHardDeletedPaymentTakesItsChoiceWithIt() {
        Transaction payment = unclear(Transaction.Type.EXPENSE, 1000);
        chooseNew(payment, "Asha");

        jdbc.update("DELETE FROM transactions WHERE id = ?", payment.getId());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_people WHERE user_id = ?", Integer.class, userId)).isZero();
    }

    @Test
    void aTypedInPersonKeepsAName() {
        String asha = chooseNew(unclear(Transaction.Type.EXPENSE, 100), "Asha").person().personKey();

        assertThatThrownBy(() -> people.renamePerson(userId, new PeopleDtos.PersonNameRequest(asha, " ")))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.PEOPLE_NAME_NOT_ALLOWED));
        assertThat(people.renamePerson(userId, new PeopleDtos.PersonNameRequest(asha, "Asha R")).label()).isEqualTo("Asha R");
    }

    @Test
    void aChosenCreditsShareIsNamedAsItsPerson() {
        Transaction bill = txn(Transaction.Type.EXPENSE, 3000, "vpa:restaurant", today.minusDays(4));
        jdbc.update("UPDATE transactions SET category_id = (SELECT id FROM categories WHERE user_id = ? LIMIT 1) WHERE id = ?", userId, bill.getId());
        Transaction credit = unclear(Transaction.Type.INCOME, 1000);
        chooseNew(credit, "Asha");

        people.link(userId, new PeopleDtos.LinkShareRequest(credit.getId(), bill.getId(), null));

        assertThat(people.billShares(userId, bill.getId())).singleElement()
                .extracting(PeopleDtos.ShareDto::label).isEqualTo("Asha");
    }
}
