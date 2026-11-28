package com.finora.transactions;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserCounterpartyAnswerRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyAnswers;
import com.finora.util.CounterpartyType;
import com.finora.util.CounterpartyTyping;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Setting and resetting who a payee is (who-is-this design, section 6). */
class CounterpartyAnswerServiceIT extends AbstractIntegrationTest {

    @Autowired private CounterpartyAnswerService service;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private UserCounterpartyAnswerRepository answerRepository;
    @Autowired private JdbcTemplate jdbcTemplate;

    private static final String PAYEE = "UPI-SAMPLE PAYEE-samplepayee@ybl-REF21";

    private UUID newUser() {
        User user = new User();
        user.setEmail("cp-answer-service-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Counterparty Answer Service IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user).getId();
    }

    private UUID newAccount(UUID userId) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        return accountRepository.save(account).getId();
    }

    private UUID row(UUID userId, UUID accountId, String narration, Transaction.Type type) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.of(2026, 7, 1));
        t.setAmount(new BigDecimal("300.00"));
        t.setTxnType(type);
        t.setDescription(narration);
        t.applyCounterpartyTyping(narration, CounterpartyAnswers.NONE);
        return transactionRepository.save(t).getId();
    }

    private Transaction reload(UUID id) {
        return transactionRepository.findById(id).orElseThrow();
    }

    @Test
    void answeringAOnePayeeKeyStampsEveryLiveRowInBothDirections() {
        UUID user = newUser();
        UUID account = newAccount(user);
        UUID paid = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        UUID paidAgain = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        UUID received = row(user, account, PAYEE, Transaction.Type.INCOME);

        CounterpartyAnswerService.CounterpartyAnswerResult result = service.answer(user, paid, CounterpartyType.BUSINESS);

        assertThat(result.changed()).isEqualTo(3);
        assertThat(result.remembered()).isTrue();
        assertThat(result.type()).isEqualTo(CounterpartyType.BUSINESS);
        for (UUID id : List.of(paid, paidAgain, received)) {
            assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
            assertThat(reload(id).isCounterpartyTypeSetByCustomer()).isTrue();
        }
        assertThat(answerRepository.findByUserIdAndCounterpartyKey(user, CounterpartyTyping.of(PAYEE).key()))
                .get().extracting(a -> a.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
    }

    @Test
    void answeringAWeakKeyChangesOnlyThatRowAndSavesNothing() {
        UUID user = newUser();
        UUID account = newAccount(user);
        UUID first = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        UUID second = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        for (String weakKey : List.of("cut:samplepayeeprefi", "vpa:pg.razorpay")) {
            jdbcTemplate.update("UPDATE transactions SET counterparty_key = ?, counterparty_type = 'UNKNOWN', "
                    + "counterparty_type_set_by_customer = false WHERE id IN (?, ?)", weakKey, first, second);

            CounterpartyAnswerService.CounterpartyAnswerResult result = service.answer(user, first, CounterpartyType.PERSON);

            assertThat(result.changed()).as(weakKey).isEqualTo(1);
            assertThat(result.remembered()).as(weakKey).isFalse();
            assertThat(reload(first).getCounterpartyType()).as(weakKey).isEqualTo(CounterpartyType.PERSON);
            assertThat(reload(second).getCounterpartyType()).as(weakKey).isEqualTo(CounterpartyType.UNKNOWN);
            assertThat(answerRepository.findByUserId(user)).as(weakKey).isEmpty();
        }
    }

    @Test
    void twoAnswersForOneKeyAtOnceBothSucceedAndTheLaterWins() throws Exception {
        UUID user = newUser();
        UUID account = newAccount(user);
        UUID a = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        UUID b = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        CountDownLatch go = new CountDownLatch(1);

        CompletableFuture<CounterpartyAnswerService.CounterpartyAnswerResult> first = CompletableFuture.supplyAsync(() -> {
            await(go);
            return service.answer(user, a, CounterpartyType.BUSINESS);
        });
        CompletableFuture<CounterpartyAnswerService.CounterpartyAnswerResult> second = CompletableFuture.supplyAsync(() -> {
            await(go);
            return service.answer(user, b, CounterpartyType.PERSON);
        });
        go.countDown();

        assertThat(first.get().changed()).isEqualTo(2);
        assertThat(second.get().changed()).isEqualTo(2);
        assertThat(answerRepository.findByUserId(user)).hasSize(1);
        CounterpartyType saved = answerRepository.findByUserId(user).get(0).getCounterpartyType();
        assertThat(reload(a).getCounterpartyType()).isEqualTo(saved);
        assertThat(reload(b).getCounterpartyType()).isEqualTo(saved);
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Test
    void rowsOnADeletedAccountAreNotChanged() {
        UUID user = newUser();
        UUID live = newAccount(user);
        UUID gone = newAccount(user);
        UUID kept = row(user, live, PAYEE, Transaction.Type.EXPENSE);
        UUID onDeleted = row(user, gone, PAYEE, Transaction.Type.EXPENSE);
        jdbcTemplate.update("UPDATE accounts SET deleted_at = now() WHERE id = ?", gone);

        service.answer(user, kept, CounterpartyType.BUSINESS);

        assertThat(reload(onDeleted).getCounterpartyType()).isEqualTo(CounterpartyTyping.of(PAYEE).type());
        assertThat(reload(onDeleted).isCounterpartyTypeSetByCustomer()).isFalse();
        assertThatThrownBy(() -> service.answer(user, onDeleted, CounterpartyType.BUSINESS))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void anotherUsersRowIsNotFound() {
        UUID owner = newUser();
        UUID id = row(owner, newAccount(owner), PAYEE, Transaction.Type.EXPENSE);

        assertThatThrownBy(() -> service.answer(newUser(), id, CounterpartyType.BUSINESS))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void unknownIsRejected() {
        UUID user = newUser();
        UUID id = row(user, newAccount(user), PAYEE, Transaction.Type.EXPENSE);

        assertThatThrownBy(() -> service.answer(user, id, CounterpartyType.UNKNOWN))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void resetRestoresTheAutomaticTypeAndDropsTheAnswer() {
        UUID user = newUser();
        UUID account = newAccount(user);
        UUID a = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        UUID b = row(user, account, PAYEE, Transaction.Type.EXPENSE);
        service.answer(user, a, CounterpartyType.BUSINESS);

        CounterpartyAnswerService.CounterpartyAnswerResult result = service.reset(user, b);

        assertThat(result.changed()).isEqualTo(2);
        // The client cannot work out the automatic type itself, so the reset says what it is now.
        assertThat(result.type()).isEqualTo(CounterpartyTyping.of(PAYEE).type());
        for (UUID id : List.of(a, b)) {
            assertThat(reload(id).getCounterpartyType()).isEqualTo(CounterpartyTyping.of(PAYEE).type());
            assertThat(reload(id).isCounterpartyTypeSetByCustomer()).isFalse();
        }
        assertThat(answerRepository.findByUserId(user)).isEmpty();
    }

    @Test
    void answeringBumpsTheVersionTheChangeStampReads() {
        UUID user = newUser();
        UUID id = row(user, newAccount(user), PAYEE, Transaction.Type.EXPENSE);
        Long before = reload(id).getVersion();

        service.answer(user, id, CounterpartyType.BUSINESS);

        assertThat(reload(id).getVersion()).isGreaterThan(before);
    }

    @Test
    void theDtoCarriesCounterpartySetByCustomer() {
        UUID user = newUser();
        UUID id = row(user, newAccount(user), PAYEE, Transaction.Type.EXPENSE);
        assertThat(TransactionDto.from(reload(id), null).counterpartySetByCustomer()).isFalse();

        service.answer(user, id, CounterpartyType.BUSINESS);

        assertThat(TransactionDto.from(reload(id), null).counterpartySetByCustomer()).isTrue();
    }

    /** A type the customer gives can change what reconciliation concludes -- a merchant's credit typed
     *  PERSON is never linked to its payment by name, typed BUSINESS it is -- so an answer reconciles,
     *  as an edit does (TransactionService.update) and the backfill sweep does after a re-type. */
    @Test
    void answeringReconcilesSoARefundFromANowKnownShopIsLinked() {
        UUID user = newUser();
        UUID account = newAccount(user);
        String paid = "UPI-ACMETRIP-ACMETRIP.RAIL@ICICI-XXXX0DC0099-REF93-ACMETRIP RAIL TRIP I"; // synthetic-ok
        String back = "UPI-ACMETRIP-ACMETRIP.RAIL@ICICI-XXXX0DC0099-REF94-ACMETRIP RAIL TRIP I"; // synthetic-ok
        UUID expense = typedPerson(user, account, paid, Transaction.Type.EXPENSE, LocalDate.now().minusDays(6));
        UUID income = typedPerson(user, account, back, Transaction.Type.INCOME, LocalDate.now());
        assertThat(reload(income).getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.OK);

        service.answer(user, expense, CounterpartyType.BUSINESS);

        Transaction refund = reload(income);
        assertThat(refund.getCounterpartyType()).isEqualTo(CounterpartyType.BUSINESS);
        assertThat(refund.getReconciliationStatus()).isEqualTo(Transaction.ReconciliationStatus.REFUND);
        assertThat(refund.getRefundOfTransactionId()).isEqualTo(expense);
    }

    private UUID typedPerson(UUID userId, UUID accountId, String narration, Transaction.Type type, LocalDate date) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(date);
        t.setAmount(new BigDecimal("1200.00"));
        t.setTxnType(type);
        t.setDescription(narration);
        t.setMerchant(com.finora.util.CategoryRules.extractMerchantLabel(narration));
        t.applyCounterpartyTyping(narration, CounterpartyAnswers.NONE);
        t.setCounterpartyType(CounterpartyType.PERSON);
        return transactionRepository.save(t).getId();
    }
}
