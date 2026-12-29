package com.finora.accounts;

import com.finora.AbstractIntegrationTest;
import com.finora.accounts.AccountDto.CreateRequest;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Adding and editing an account when a request is repeated, late, or empties something. */
class AccountSavingIT extends AbstractIntegrationTest {

    @Autowired private AccountService accountService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;

    private UUID user;

    @BeforeEach
    void setUp() {
        user = user();
    }

    // ---- a stale edit ----

    @Test
    void anOldVersionIsRefusedAndNothingChanges() {
        AccountDto opened = add(with().balance("500.00"));
        accountService.update(user, opened.id(), with().name("Renamed elsewhere").version(opened.version()).build(), user);

        assertCode(() -> accountService.update(user, opened.id(),
                with().name("Old tab").balance("1.00").version(opened.version()).build(), user),
                ErrorCode.ACCOUNT_CHANGED_SINCE_OPENED);

        AccountDto now = listed(opened.id());
        assertThat(now.name()).isEqualTo("Renamed elsewhere");
        assertThat(now.balance()).isEqualByComparingTo("500.00");
    }

    @Test
    void theVersionEachSaveAnswersWithIsGoodForTheNext() {
        AccountDto account = add(with());
        for (int i = 0; i < 3; i++) {
            account = accountService.update(user, account.id(), with().name("Name " + i).version(account.version()).build(), user);
        }
        assertThat(listed(account.id()).name()).isEqualTo("Name 2");
        assertThat(listed(account.id()).version()).isEqualTo(account.version());
    }

    @Test
    void noVersionStillSaves() {
        AccountDto account = add(with());
        accountService.update(user, account.id(), with().name("One").build(), user);
        accountService.update(user, account.id(), with().name("Two").build(), user);
        assertThat(listed(account.id()).name()).isEqualTo("Two");
    }

    @Test
    void twoSavesAtOnceKeepOne() throws Exception {
        AccountDto account = add(with());
        List<Object> results = together(
                () -> accountService.update(user, account.id(), with().name("A").version(account.version()).build(), user),
                () -> accountService.update(user, account.id(), with().name("B").version(account.version()).build(), user));

        List<AccountDto> saved = results.stream().filter(AccountDto.class::isInstance).map(AccountDto.class::cast).toList();
        assertThat(saved).hasSize(1);
        assertThat(results).filteredOn(r -> !(r instanceof AccountDto)).singleElement()
                .satisfies(e -> assertThat(e instanceof ConcurrencyFailureException
                        || e instanceof ApiException a && a.getCode() == ErrorCode.ACCOUNT_CHANGED_SINCE_OPENED)
                        .as("%s", e).isTrue());
        assertThat(listed(account.id()).name()).isEqualTo(saved.get(0).name());
    }

    // ---- a repeated add ----

    @Test
    void theSameKeyReturnsTheFirstAccount_evenWithBothFreePlacesUsed() {
        AccountDto first = add(with().name("First").balance("250.00").key("key-1"));
        add(with().name("Second").key("key-2"));

        AccountDto again = add(with().name("First").balance("250.00").key("key-1"));

        assertThat(again.id()).isEqualTo(first.id());
        assertThat(again.balanceSource()).isEqualTo("TYPED");
        assertThat(accountService.listForUser(user)).hasSize(2);
        assertCode(() -> add(with().name("Third").key("key-3")), ErrorCode.ACCOUNT_LIMIT_REACHED);
    }

    @Test
    void theSameKeyAfterDeletingReturnsTheFirstAccount() {
        AccountDto first = add(with().key("key-1"));
        accountService.delete(user, first.id(), user);

        assertThat(add(with().key("key-1")).id()).isEqualTo(first.id());
        assertThat(accountService.listForUser(user)).isEmpty();
    }

    @Test
    void theSameKeyForADifferentAccountIsRefused() {
        add(with().balance("0.00").key("key-1"));

        for (Request different : List.of(with().name("Another"), with().balance("5.00"), with().type("WALLET"),
                with().balance("0.00").typed(true), with().balance("0.00").number("4321"), with().balance("0.00").bank("HDFC"),
                with().balance("0.00").holder("Sample Person"), with().balance("0.00").limit("10.00"),
                with().balance("0.00").due(LocalDate.of(2027, 1, 4)),
                with().balance("0.00").principal("100.00"))) {
            assertCode(() -> add(different.key("key-1")), ErrorCode.ACCOUNT_KEY_REUSED);
        }
        assertThat(accountService.listForUser(user)).hasSize(1);
    }

    @Test
    void theSameKeyIsTheSameRequest_howeverItsDetailsAreWritten() {
        AccountDto first = add(with().number("100000000001").ifsc("hdfc0xxxxxx").holder("").key("key-1"));
        AccountDto again = add(with().number("100000000001").ifsc("hdfc0xxxxxx").holder("").key("key-1"));
        assertThat(again.id()).isEqualTo(first.id());
    }

    @Test
    void aBlankKeyIsNoKey() {
        add(with().key(" "));
        add(with().key(" "));
        assertThat(accountService.listForUser(user)).hasSize(2);
    }

    @Test
    void anotherPersonsKeyIsTheirOwn() {
        AccountDto mine = add(with().key("shared"));
        UUID other = user();
        AccountDto theirs = accountService.create(other, with().key("shared").build(), other);
        assertThat(theirs.id()).isNotEqualTo(mine.id());
        assertThat(accountService.listForUser(other)).hasSize(1);
    }

    @Test
    void twoAddsAtOnceWithOneKeyMakeOne() throws Exception {
        List<Object> results = together(() -> add(with().key("key-1")), () -> add(with().key("key-1")));

        assertThat(results).allSatisfy(r -> assertThat(r).isInstanceOf(AccountDto.class));
        assertThat(results).extracting(r -> ((AccountDto) r).id()).containsOnly(((AccountDto) results.get(0)).id());
        assertThat(accountService.listForUser(user)).hasSize(1);
    }

    @Test
    void theDatabaseItselfRefusesASecondAccountWithOneKey() {
        AccountDto first = add(with().key("key-1"));
        AccountDto second = add(with());
        assertThat(first.id()).isNotEqualTo(second.id());
        assertThatThrownBy(() -> jdbc.update("UPDATE accounts SET idempotency_key = 'key-1' WHERE id = ?", second.id()))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    // ---- a typed zero ----

    @Test
    void typedZeroIsKnown() {
        AccountDto account = add(with().balance("0.00").typed(true));
        assertThat(account.balanceSource()).isEqualTo("TYPED");
        assertThat(account.amountOwedKnown()).isTrue();
        assertThat(listed(account.id()).balanceSource()).isEqualTo("TYPED");
    }

    @Test
    void zeroWithoutTheFlag_andNoBalance_areNotKnown() {
        assertThat(add(with().balance("0.00")).balanceSource()).isEqualTo("NOT_KNOWN");
        assertThat(add(with().typed(true)).balanceSource()).as("nothing was given").isEqualTo("NOT_KNOWN");
    }

    // ---- emptying a detail ----

    @Test
    void clearingTheLimitAndDueDateEmptiesThem() {
        AccountDto card = add(with().type("CREDIT_CARD").limit("50000.00").due(LocalDate.of(2027, 1, 4)));

        AccountDto noLimit = accountService.update(user, card.id(), with().type("CREDIT_CARD").clearLimit().build(), user);
        assertThat(noLimit.creditLimit()).isNull();
        assertThat(noLimit.dueDate()).isEqualTo(LocalDate.of(2027, 1, 4));

        AccountDto neither = accountService.update(user, card.id(), with().type("CREDIT_CARD").clearDue().build(), user);
        assertThat(neither.dueDate()).isNull();
        assertThat(listed(card.id()).creditLimit()).isNull();
        assertThat(listed(card.id()).dueDate()).isNull();
    }

    @Test
    void leavingThemOutKeepsThem() {
        AccountDto card = add(with().type("CREDIT_CARD").limit("50000.00").due(LocalDate.of(2027, 1, 4)).holder("Sample Person"));

        AccountDto renamed = accountService.update(user, card.id(), with().type("CREDIT_CARD").name("Renamed").build(), user);

        assertThat(renamed.creditLimit()).isEqualByComparingTo("50000.00");
        assertThat(renamed.dueDate()).isEqualTo(LocalDate.of(2027, 1, 4));
        assertThat(renamed.accountHolderName()).isEqualTo("Sample Person");
    }

    @Test
    void blankHolderIsStoredAsNone() {
        assertThat(add(with().holder("  ")).accountHolderName()).isNull();
        AccountDto account = add(with().holder(" Sample Person "));
        assertThat(account.accountHolderName()).isEqualTo("Sample Person");
        assertThat(accountService.update(user, account.id(), with().holder("").build(), user).accountHolderName()).isNull();
    }

    // ---- Bank Sync ----

    @Test
    void aBankSyncAccountKeepsItsBankNumberAndIfsc() {
        AccountDto made = add(with().bank("HDFC").number("4321").ifsc("HDFC0XXXXXX"));
        Account synced = accountRepository.findById(made.id()).orElseThrow();
        synced.setPrimarySource(Account.PrimarySource.ACCOUNT_AGGREGATOR);
        accountRepository.save(synced);

        for (Request change : List.of(with().bank("SBI"), with().number("9999"), with().number(""),
                with().ifsc("SBIN0XXXXXX"), with().ifsc(""))) {
            assertThatThrownBy(() -> accountService.update(user, made.id(), change.name("Changed").build(), user))
                    .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        assertThat(listed(made.id()).name()).isEqualTo("Sample Savings");

        AccountDto renamed = accountService.update(user, made.id(),
                with().name("Renamed").bank("HDFC").number(made.accountNumberMasked()).ifsc("hdfc0xxxxxx").build(), user);
        assertThat(renamed.name()).isEqualTo("Renamed");
        assertThat(renamed.bank().id()).isEqualTo("HDFC");
    }

    // ---- helpers ----

    private AccountDto add(Request request) {
        return accountService.create(user, request.build(), user);
    }

    private AccountDto listed(UUID account) {
        return accountService.listForUser(user).stream().filter(a -> a.id().equals(account)).findFirst().orElseThrow();
    }

    private static void assertCode(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, ErrorCode code) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getCode()).isEqualTo(code));
    }

    /** Runs both at the same moment; each result is what it returned or what it threw. */
    private static List<Object> together(Callable<?> one, Callable<?> two) throws Exception {
        CyclicBarrier start = new CyclicBarrier(2);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<Object>> futures = new ArrayList<>();
            for (Callable<?> call : List.of(one, two)) {
                futures.add(pool.submit(() -> {
                    start.await();
                    try {
                        return call.call();
                    } catch (Exception e) {
                        return e;
                    }
                }));
            }
            List<Object> results = new ArrayList<>();
            for (Future<Object> f : futures) results.add(f.get());
            return results;
        } finally {
            pool.shutdownNow();
        }
    }

    private UUID user() {
        User u = new User();
        u.setEmail("account-saving-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Account Saving IT User");
        u.setPhoneVerified(true);
        UUID id = userRepository.save(u).getId();
        subscriptionService.provisionFreeSubscription(id);
        return id;
    }

    private static Request with() {
        return new Request();
    }

    private static final class Request {
        private String name = "Sample Savings", type = "SAVINGS", holder, number, bank, ifsc, key;
        private BigDecimal balance, limit, principal;
        private LocalDate due;
        private Long version;
        private Boolean typed, clearLimit, clearDue;

        Request name(String v) { name = v; return this; }
        Request type(String v) { type = v; return this; }
        Request holder(String v) { holder = v; return this; }
        Request number(String v) { number = v; return this; }
        Request bank(String v) { bank = v; return this; }
        Request ifsc(String v) { ifsc = v; return this; }
        Request key(String v) { key = v; return this; }
        Request balance(String v) { balance = new BigDecimal(v); return this; }
        Request limit(String v) { limit = new BigDecimal(v); return this; }
        Request principal(String v) { principal = new BigDecimal(v); return this; }
        Request due(LocalDate v) { due = v; return this; }
        Request version(Long v) { version = v; return this; }
        Request typed(boolean v) { typed = v; return this; }
        Request clearLimit() { clearLimit = true; return this; }
        Request clearDue() { clearDue = true; return this; }

        CreateRequest build() {
            return new CreateRequest(name, type, balance, limit, due, null, holder, number, bank, null, ifsc,
                    principal, null, null, null, null, null, null, version, key, typed, clearLimit, clearDue);
        }
    }
}
