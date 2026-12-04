package com.finora.payee;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.people.PeopleDtos;
import com.finora.people.PeopleService;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Payee joins design, sections 5, 7 and 8: making, previewing and undoing a join. */
class PayeeJoinServiceIT extends AbstractIntegrationTest {

    @Autowired private PayeeJoinService joins;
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
        ReflectionTestUtils.setField(joins, "offered", true);
        userId = newUser();
        accountId = newAccount(userId);
    }

    @AfterEach
    void switchOff() {
        ReflectionTestUtils.setField(joins, "offered", true);
    }

    private UUID newUser() {
        User u = new User();
        u.setEmail("payee-join-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Payee Join User");
        return userRepository.save(u).getId();
    }

    private UUID newAccount(UUID owner) {
        Account a = new Account();
        a.setUserId(owner);
        a.setName("Join Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        return accountRepository.save(a).getId();
    }

    private Transaction txn(Transaction.Type type, int amount, String key, CounterpartyType who, int daysAgo) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(today.minusDays(daysAgo));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(who);
        t.setSource(Transaction.Source.MANUAL);
        return transactionRepository.save(t);
    }

    private Transaction paid(String key, int daysAgo) {
        return txn(Transaction.Type.EXPENSE, 100, key, CounterpartyType.PERSON, daysAgo);
    }

    private void named(Transaction t, String narration) {
        jdbc.update("UPDATE transactions SET description = ? WHERE id = ?", narration, t.getId());
    }

    private int joinRows() {
        return jdbc.queryForObject("SELECT count(*) FROM payee_joins WHERE user_id = ?", Integer.class, userId);
    }

    private static ErrorCode codeOf(Throwable t) { return ((ApiException) t).getCode(); }

    @Test
    void aPersonTypedInByNameIsJoinedToTheirUpiId_andUndone() {
        Transaction cashLike = txn(Transaction.Type.EXPENSE, 1000, "masked:xx12", CounterpartyType.UNKNOWN, 9);
        String asha = people.choosePerson(userId, cashLike.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(null, "Asha"))
                .person().personKey();
        people.addEntry(userId, new com.finora.people.PeopleDtos.EntryRequest(cashLike.getId(), com.finora.entity.LoanEntry.Direction.LENT));
        Transaction back = txn(Transaction.Type.INCOME, 400, "vpa:asha.r", CounterpartyType.PERSON, 2);
        people.addEntry(userId, new com.finora.people.PeopleDtos.EntryRequest(back.getId(), com.finora.entity.LoanEntry.Direction.PAID_BACK));

        assertThat(joins.candidates(userId, back.getId(), "ash")).singleElement().satisfies(c -> {
            assertThat(c.mainKey()).isEqualTo(asha);
            assertThat(c.anchorTxnId()).isNull();
            assertThat(c.label()).isEqualTo("Asha");
        });
        PayeeJoinDtos.JoinPreview preview = joins.preview(userId, back.getId(), null, asha);
        assertThat(preview.askWho()).isFalse();
        assertThat(preview.suggestedType()).isEqualTo(CounterpartyType.PERSON);
        assertThat(preview.balanceJoined()).isEqualByComparingTo("600");

        PayeeJoinDtos.JoinDto made = joins.join(userId, back.getId(), null, asha, null);

        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(asha);
            assertThat(p.label()).isEqualTo("Asha");
            assertThat(p.owedToUser()).isEqualByComparingTo("600");
        });
        assertThat(people.person(userId, "vpa:asha.r").personKey()).isEqualTo(asha);
        assertThat(joins.candidates(userId, back.getId(), null)).noneMatch(c -> asha.equals(c.mainKey()));

        joins.undo(userId, made.id());

        // Two people again: Asha's loan is whole, and money back with no loan open caps at zero (settled).
        assertThat(people.people(userId)).singleElement().satisfies(p -> {
            assertThat(p.personKey()).isEqualTo(asha);
            assertThat(p.owedToUser()).isEqualByComparingTo("1000");
        });
        assertThat(people.person(userId, "vpa:asha.r").personKey()).isEqualTo("vpa:asha.r");
    }

    @Test
    void onlyTheUsersOwnTypedInPersonCanBeJoinedTo() {
        UUID other = newUser();
        UUID otherAccount = newAccount(other);
        Transaction theirs = new Transaction();
        theirs.setUserId(other);
        theirs.setAccountId(otherAccount);
        theirs.setTxnType(Transaction.Type.EXPENSE);
        theirs.setAmount(BigDecimal.TEN);
        theirs.setTxnDate(today);
        theirs.setDescription("UPI masked");
        theirs.setCounterpartyKey("masked:xx99");
        theirs.setCounterpartyType(CounterpartyType.UNKNOWN);
        theirs.setSource(Transaction.Source.MANUAL);
        theirs = transactionRepository.save(theirs);
        String theirTyped = people.choosePerson(other, theirs.getId(), new com.finora.people.PeopleDtos.ChoosePersonRequest(null, "Zed"))
                .person().personKey();
        Transaction mine = paid("vpa:zed.q", 1);

        assertThatThrownBy(() -> joins.join(userId, mine.getId(), null, theirTyped, null))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThatThrownBy(() -> joins.join(userId, mine.getId(), null, null, null))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.VALIDATION_ERROR));
        assertThat(joinRows()).isZero();
    }

    @Test
    void joinsAndUndoes() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        PayeeJoinDtos.JoinDto made = joins.join(userId, a.getId(), b.getId(), null);

        assertThat(jdbc.queryForMap("SELECT payee_key, main_key FROM payee_joins WHERE id = ?", made.id()))
                .containsEntry("payee_key", "name:ravi kumar").containsEntry("main_key", "vpa:ravi.k");
        assertThat(joins.view(userId, b.getId()).joined()).singleElement()
                .satisfies(j -> assertThat(j.id()).isEqualTo(made.id()));

        joins.undo(userId, made.id());

        assertThat(joinRows()).isZero();
    }

    @Test
    void theWhoAnswerIsKeptOnTheJoin() {
        Transaction a = txn(Transaction.Type.EXPENSE, 100, "name:asha store", CounterpartyType.UNKNOWN, 5);
        Transaction b = txn(Transaction.Type.EXPENSE, 100, "vpa:ashastore", CounterpartyType.BUSINESS, 3);

        PayeeJoinDtos.JoinPreview preview = joins.preview(userId, a.getId(), b.getId());
        assertThat(preview.askWho()).isTrue();
        assertThat(preview.suggestedType()).isEqualTo(CounterpartyType.BUSINESS);

        joins.join(userId, a.getId(), b.getId(), CounterpartyType.BUSINESS);

        assertThat(jdbc.queryForObject("SELECT who_type FROM payee_joins WHERE user_id = ?", String.class, userId)).isEqualTo("BUSINESS");
    }

    @Test
    void theWhoQuestionIsNotAskedWhenBothShowTheSameType() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        assertThat(joins.preview(userId, a.getId(), b.getId()).askWho()).isFalse();
    }

    @Test
    void thePreviewShowsTheJoinedBalanceFromTheLedger_notASum() {
        Transaction lent = txn(Transaction.Type.EXPENSE, 1000, "name:ravi kumar", CounterpartyType.PERSON, 10);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction back = txn(Transaction.Type.INCOME, 400, "vpa:ravi.k", CounterpartyType.PERSON, 5);
        people.addEntry(userId, new PeopleDtos.EntryRequest(back.getId(), LoanEntry.Direction.PAID_BACK));

        PayeeJoinDtos.JoinPreview preview = joins.preview(userId, lent.getId(), back.getId());

        // Apart, the money back meets nothing owed under its own spelling; joined, it pays off 400.
        assertThat(preview.balancesNow()).singleElement().satisfies(b -> assertThat(b.owedToUser()).isEqualByComparingTo("1000"));
        assertThat(preview.balanceJoined()).isEqualByComparingTo("600");
        assertThat(joinRows()).isZero();
    }

    @Test
    void thePreviewNamesWhatChanges() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);
        people.setPersonSettings(userId, new PeopleDtos.PersonSettingsRequest("name:ravi kumar", true));
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest("vpa:ravi.k", "Ravi"));

        PayeeJoinDtos.JoinPreview preview = joins.preview(userId, a.getId(), b.getId());

        assertThat(preview.payments()).isEqualTo(2);
        assertThat(preview.notes()).anyMatch(n -> n.contains("family")).anyMatch(n -> n.contains("Ravi"));
    }

    @Test
    void aWeakKeyIsRefused() {
        Transaction weak = paid("cut:ravi", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        assertThatThrownBy(() -> joins.join(userId, weak.getId(), b.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThatThrownBy(() -> joins.join(userId, b.getId(), weak.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PEOPLE_NOT_ONE_PAYEE));
        assertThat(joinRows()).isZero();
    }

    @Test
    void aPaymentOnADeletedAccountOrOfAnotherCustomerIsNotFound() {
        Transaction b = paid("vpa:ravi.k", 3);
        UUID otherUser = newUser();
        UUID otherAccount = newAccount(otherUser);
        Transaction theirs = paid("name:ravi kumar", 5);
        jdbc.update("UPDATE transactions SET user_id = ?, account_id = ? WHERE id = ?", otherUser, otherAccount, theirs.getId());
        Transaction gone = paid("name:ravi k", 4);
        UUID deadAccount = newAccount(userId);
        jdbc.update("UPDATE transactions SET account_id = ? WHERE id = ?", deadAccount, gone.getId());
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", deadAccount);

        assertThatThrownBy(() -> joins.join(userId, theirs.getId(), b.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThatThrownBy(() -> joins.join(userId, gone.getId(), b.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.TXN_NOT_FOUND));
        assertThat(joinRows()).isZero();
    }

    @Test
    void joiningAPayeeToItselfIsRefused() {
        Transaction a = paid("vpa:ravi.k", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        assertThatThrownBy(() -> joins.join(userId, a.getId(), b.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PAYEE_JOIN_SAME_PAYEE));
    }

    @Test
    void aSecondTapAndTheOppositeJoinChangeNothing() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        joins.join(userId, a.getId(), b.getId(), null);
        PayeeJoinDtos.JoinDto again = joins.join(userId, a.getId(), b.getId(), null);
        PayeeJoinDtos.JoinDto opposite = joins.join(userId, b.getId(), a.getId(), null);

        assertThat(again.alreadyJoined()).isTrue();
        assertThat(opposite.alreadyJoined()).isTrue();
        assertThat(joinRows()).isEqualTo(1);
    }

    @Test
    void twoOppositeJoinsAtOnceLeaveOneJoinAndNoLoop() throws Exception {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> one = pool.submit(() -> { start.await(); return joins.join(userId, a.getId(), b.getId(), null); });
            Future<?> two = pool.submit(() -> { start.await(); return joins.join(userId, b.getId(), a.getId(), null); });
            start.countDown();
            one.get();
            two.get();
        } finally {
            pool.shutdownNow();
        }

        assertThat(joinRows()).isEqualTo(1);
    }

    @Test
    void onAJoinedSpellingsPayment_theViewNamesTheOtherSpellings_neverItsOwn() {
        Transaction a = paid("name:ravi kumar", 5);
        named(a, "UPI-RAVI KUMAR-REF1");
        Transaction b = paid("vpa:ravi.k", 3);
        named(b, "UPI/Ravi K/ravi.k@ybl/REF2");
        paid("vpa:ravi.k", 1);
        Transaction c = paid("name:ravi k", 2);
        named(c, "UPI-RAVI K-REF3");
        PayeeJoinDtos.JoinDto aToB = joins.join(userId, a.getId(), b.getId(), null);
        joins.join(userId, c.getId(), b.getId(), null);

        List<PayeeJoinDtos.JoinedPayee> fromMain = joins.view(userId, b.getId()).joined();
        List<PayeeJoinDtos.JoinedPayee> fromA = joins.view(userId, a.getId()).joined();
        List<PayeeJoinDtos.JoinedPayee> fromC = joins.view(userId, c.getId()).joined();
        String labelA = fromMain.stream().filter(j -> j.id().equals(aToB.id())).findFirst().orElseThrow().label();
        String labelC = fromMain.stream().filter(j -> !j.id().equals(aToB.id())).findFirst().orElseThrow().label();

        // From a: its own join reads as the spelling it was joined to (b, 2 payments), undone by its own id.
        assertThat(fromA).extracting(PayeeJoinDtos.JoinedPayee::label).doesNotContain(labelA).contains(labelC).hasSize(2);
        PayeeJoinDtos.JoinedPayee ownJoin = fromA.stream().filter(j -> j.id().equals(aToB.id())).findFirst().orElseThrow();
        assertThat(ownJoin.label()).isNotIn(labelA, labelC);
        assertThat(ownJoin.payments()).isEqualTo(2);
        assertThat(fromC).extracting(PayeeJoinDtos.JoinedPayee::label).containsExactlyInAnyOrder(labelA, ownJoin.label());
    }

    @Test
    void forANamedPerson_eachJoinIsNamedByTheBanksSpelling_andThePersonPageShowsEverySpelling() {
        Transaction a = paid("name:ravi kumar", 1);
        named(a, "UPI-RAVI KUMAR-REF1");
        Transaction b = paid("vpa:ravi.k", 3);
        named(b, "UPI/Ravi K/ravi.k@ybl/REF2");
        Transaction c = paid("name:ravi k", 2);
        named(c, "UPI-RAVI K-REF3");
        joins.join(userId, a.getId(), b.getId(), null);
        joins.join(userId, c.getId(), b.getId(), null);
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest("vpa:ravi.k", "Bhaiya"));

        List<String> fromMain = joins.view(userId, b.getId()).joined().stream().map(PayeeJoinDtos.JoinedPayee::label).toList();
        assertThat(fromMain).doesNotContain("Bhaiya").doesNotHaveDuplicates().hasSize(2);

        // The person page: the user's name heads it, the newest payment's spelling is the bank name, and
        // the list of joins names every other spelling, so each spelling shows once.
        PeopleDtos.PersonDetailDto page = people.person(userId, "vpa:ravi.k");
        assertThat(page.label()).isEqualTo("Bhaiya");
        assertThat(page.paymentTxnId()).isEqualTo(a.getId());
        List<String> listed = joins.view(userId, page.paymentTxnId()).joined().stream().map(PayeeJoinDtos.JoinedPayee::label).toList();
        assertThat(listed).doesNotContain("Bhaiya", page.bankLabel()).doesNotHaveDuplicates().hasSize(2);
        List<String> everySpelling = new java.util.ArrayList<>(listed);
        everySpelling.add(page.bankLabel());
        assertThat(everySpelling).containsAll(fromMain).doesNotContain("Bhaiya").doesNotHaveDuplicates().hasSize(3);
    }

    @Test
    void forANamedPerson_aSpellingLeftOnlyInADeletedAccount_isStillNamedTheBanksWay() {
        Transaction a = paid("name:ravi kumar", 1);
        named(a, "UPI-RAVI KUMAR-REF1");
        Transaction b = paid("vpa:ravi.k", 3);
        named(b, "UPI/Ravi K/ravi.k@ybl/REF2");
        joins.join(userId, a.getId(), b.getId(), null);
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest("vpa:ravi.k", "Bhaiya"));
        String before = joins.view(userId, b.getId()).joined().get(0).label();
        UUID other = newAccount(userId);
        jdbc.update("UPDATE transactions SET account_id = ? WHERE id = ?", other, a.getId());
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", other);

        assertThat(joins.view(userId, b.getId()).joined()).singleElement().satisfies(j -> {
            assertThat(j.label()).isEqualTo(before).isNotEqualTo("Bhaiya");
            assertThat(j.payments()).isZero();
        });
    }

    @Test
    void whenTheNewestPaymentIsInADeletedAccount_thePersonPageStillShowsEachSpellingOnce() {
        Transaction a = paid("name:ravi kumar", 1);
        named(a, "UPI-RAVI KUMAR-REF1");
        Transaction b = paid("vpa:ravi.k", 3);
        named(b, "UPI/Ravi K/ravi.k@ybl/REF2");
        Transaction c = paid("name:ravi k", 2);
        named(c, "UPI-RAVI K-REF3");
        joins.join(userId, a.getId(), b.getId(), null);
        joins.join(userId, c.getId(), b.getId(), null);
        UUID gone = newAccount(userId);
        jdbc.update("UPDATE transactions SET account_id = ? WHERE id = ?", gone, a.getId());
        jdbc.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", gone);

        // Unnamed: the heading is the bank's name, so the list holds every other spelling.
        PeopleDtos.PersonDetailDto page = people.person(userId, "vpa:ravi.k");
        assertThat(page.paymentTxnId()).isEqualTo(c.getId());
        List<String> listed = joins.view(userId, page.paymentTxnId()).joined().stream().map(PayeeJoinDtos.JoinedPayee::label).toList();
        assertThat(listed).doesNotContain(page.label()).doesNotHaveDuplicates().hasSize(2);
        // Everywhere else that names the person names them the same way as their page.
        assertThat(people.personOf(userId, b.getId()).label()).isEqualTo(page.label());

        // Named: the bank name is the spelling the list leaves out.
        people.renamePerson(userId, new PeopleDtos.PersonNameRequest("vpa:ravi.k", "Bhaiya"));
        PeopleDtos.PersonDetailDto namedPage = people.person(userId, "vpa:ravi.k");
        List<String> namedList = joins.view(userId, namedPage.paymentTxnId()).joined().stream().map(PayeeJoinDtos.JoinedPayee::label).toList();
        assertThat(namedList).doesNotContain(namedPage.bankLabel(), "Bhaiya").hasSize(2);
    }

    @Test
    void twoSpellingsPaidOnOneDay_namesThePersonFromTheSamePayment_inThePickerAsOnTheirPage() {
        Transaction a = paid("name:ravi kumar", 2);
        named(a, "UPI-RAVI KUMAR-REF1");
        Transaction b = paid("vpa:ravi.k", 2);
        named(b, "UPI/Ravi K/ravi.k@ybl/REF2");
        joins.join(userId, a.getId(), b.getId(), null);
        Transaction other = paid("vpa:asha", 4);

        String onTheirPage = people.person(userId, "vpa:ravi.k").label();
        assertThat(joins.candidates(userId, other.getId(), null))
                .filteredOn(c -> c.payments() == 2).singleElement()
                .satisfies(c -> assertThat(c.label()).isEqualTo(onTheirPage));
    }

    @Test
    void joiningAThirdSpellingJoinsItsWholePerson() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);
        Transaction c = paid("name:ravi k", 2);
        joins.join(userId, a.getId(), b.getId(), null);

        joins.join(userId, c.getId(), a.getId(), null);

        assertThat(people.person(userId, "name:ravi k").personKey()).isEqualTo("vpa:ravi.k");
        assertThat(joinRows()).isEqualTo(2);
    }

    @Test
    void nothingIsOfferedOrSavedWhileTheSwitchIsOff() {
        ReflectionTestUtils.setField(joins, "offered", false);
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);

        assertThat(joins.view(userId, a.getId()).joinsOffered()).isFalse();
        assertThatThrownBy(() -> joins.join(userId, a.getId(), b.getId(), null)).satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.PAYEE_JOINS_OFF));
        assertThat(joinRows()).isZero();
    }

    @Test
    void candidatesAreTheOtherClearPayees_newestFirst_searchable() {
        Transaction a = paid("name:ravi kumar", 9);
        Transaction ravi = paid("vpa:ravi.k", 3);
        paid("vpa:ravi.k", 6);
        Transaction asha = paid("name:asha verma", 1);
        Transaction weak = paid("cut:somebody", 2);
        named(ravi, "UPI/Ravi K/ravi.k@ybl/1");
        named(asha, "UPI/Asha Verma/asha@ybl/2");
        named(weak, "UPI/Some Body/somebody/3");

        assertThat(joins.candidates(userId, a.getId(), null)).extracting(PayeeJoinDtos.JoinCandidate::label)
                .containsExactly("Asha Verma", "Ravi K");
        assertThat(joins.candidates(userId, a.getId(), null)).filteredOn(c -> c.label().equals("Ravi K"))
                .singleElement().satisfies(c -> {
                    assertThat(c.payments()).isEqualTo(2);
                    assertThat(c.anchorTxnId()).isEqualTo(ravi.getId());
                });
        assertThat(joins.candidates(userId, a.getId(), "rAvI")).extracting(PayeeJoinDtos.JoinCandidate::label).containsExactly("Ravi K");
    }

    @Test
    void undoAfterACashSettlementWhileJoinedShowsBothBalancesFirst() {
        Transaction lent = paid("name:ravi kumar", 10);
        people.addEntry(userId, new PeopleDtos.EntryRequest(lent.getId(), LoanEntry.Direction.LENT));
        Transaction b = paid("vpa:ravi.k", 3);
        PayeeJoinDtos.JoinDto made = joins.join(userId, lent.getId(), b.getId(), null);
        people.settle(userId, new PeopleDtos.SettleRequest("vpa:ravi.k", PeopleDtos.SettleHow.CASH));

        PayeeJoinDtos.JoinUndoPreview undo = joins.undoPreview(userId, made.id());

        // Apart again, the loan is open under its own spelling, and the cash stays with the main one,
        // where it closes nothing (cash closes what is owed, never more).
        assertThat(undo.balancesAfter()).extracting(PayeeJoinDtos.JoinBalance::owedToUser)
                .usingElementComparator(BigDecimal::compareTo).containsExactlyInAnyOrder(new BigDecimal("100"), BigDecimal.ZERO);
        assertThat(undo.notes()).anyMatch(n -> n.contains("cash"));
    }

    // ---- what the confirm step says about categories and money-in kinds (design, section 7) ----

    @Autowired private com.finora.repository.CategoryRepository categoryRepository;
    @Autowired private com.finora.repository.InflowKindRepository inflowKindRepository;

    @Test
    void thePreviewSaysWhichRememberedCategoryWillApply() {
        Transaction a = paid("name:ravi kumar", 5);
        Transaction b = paid("vpa:ravi.k", 3);
        com.finora.entity.Category groceries = new com.finora.entity.Category();
        groceries.setUserId(userId);
        groceries.setName("Groceries");
        UUID groceriesId = categoryRepository.save(groceries).getId();
        jdbc.update("""
                INSERT INTO user_merchant_category_resolution (user_id, counterparty_key, direction, category_id, resolved_at, chosen_by_user)
                VALUES (?, 'name:ravi kumar', 'EXPENSE', ?, now(), true)""", userId, groceriesId);

        assertThat(joins.preview(userId, a.getId(), b.getId()).notes())
                .contains("Fynora will remember Groceries for payments to both.");
    }

    @Test
    void thePreviewSaysWhichMoneyInGainsAKind_andHowMuch() {
        com.finora.entity.InflowKind kind = new com.finora.entity.InflowKind();
        kind.setUserId(userId);
        kind.setName("Rent from tenant");
        kind.setCountsAsIncome(true);
        UUID kindId = inflowKindRepository.save(kind).getId();
        Transaction a = txn(Transaction.Type.INCOME, 1200, "name:ravi kumar", CounterpartyType.PERSON, 5);
        Transaction b = txn(Transaction.Type.INCOME, 800, "vpa:ravi.k", CounterpartyType.PERSON, 3);
        named(b, "UPI/Ravi K/ravi.k@ybl/1");
        jdbc.update("INSERT INTO sender_inflow_rules (user_id, counterparty_key, inflow_kind_id) VALUES (?, 'name:ravi kumar', ?)", userId, kindId);

        assertThat(joins.preview(userId, a.getId(), b.getId()).notes())
                .contains("Money in from Ravi K (₹800) will count as Rent from tenant.");
    }
}
