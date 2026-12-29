package com.finora.accounts;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.ConfirmRequest;
import com.finora.dto.ImportDto.ConfirmedRow;
import com.finora.dto.ImportDto.NewAccountRequest;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.imports.ImportService;
import com.finora.repository.AccountRepository;
import com.finora.repository.MerchantLearningEventRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.StatementImportService;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The account list says where each balance comes from, the day it is as of, and what was added after it. */
class BalanceFactsIT extends AbstractIntegrationTest {

    private static final LocalDate NOV_1 = LocalDate.of(2025, 11, 1);
    private static final LocalDate NOV_30 = LocalDate.of(2025, 11, 30);
    private static final LocalDate DEC_12 = LocalDate.of(2025, 12, 12);
    /** 01:30 on 12 December in India, still 11 December in UTC. */
    private static final Instant TYPED_AT = Instant.parse("2025-12-11T20:00:00Z");

    @Autowired private AccountService accountService;
    @Autowired private ImportService importService;
    @Autowired private StatementImportService statementImportService;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private MerchantLearningEventRepository learningEventRepository;
    @Autowired private EntityManagerFactory entityManagerFactory;
    @Autowired private JdbcTemplate jdbc;

    private final List<UUID> createdUserIds = new ArrayList<>();

    @AfterEach
    void removeQueuedLearningEvents() {
        if (createdUserIds.isEmpty()) return;
        learningEventRepository.deleteAll(learningEventRepository.findAll().stream()
                .filter(e -> createdUserIds.contains(e.getUserId())).toList());
        createdUserIds.clear();
    }

    @Test
    void aStatementSetIt_andLaterPaymentsAndTransfersAreCounted() throws Exception {
        UUID user = user();
        UUID account = account(user, Account.Type.SAVINGS);
        novemberStatement(user, account);
        pay(user, account, LocalDate.of(2025, 12, 2), Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        pay(user, account, LocalDate.of(2025, 12, 3), Transaction.ReconciliationStatus.TRANSFER, Transaction.Source.MANUAL);
        pay(user, account, NOV_30, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);

        assertFacts(listed(user, account), "STATEMENT", NOV_30, 2);
        assertThat(listed(user, account).amountOwedKnown()).isTrue();
    }

    @Test
    void copiesAndReplacedAndDeletedRowsAreNotCounted() throws Exception {
        UUID user = user();
        UUID account = account(user, Account.Type.SAVINGS);
        novemberStatement(user, account);
        LocalDate day = LocalDate.of(2025, 12, 2);
        pay(user, account, day, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        pay(user, account, day, Transaction.ReconciliationStatus.DUPLICATE, Transaction.Source.MANUAL);
        pay(user, account, day, Transaction.ReconciliationStatus.SUPERSEDED, Transaction.Source.MANUAL);
        transactionRepository.delete(pay(user, account, day, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL));

        assertFacts(listed(user, account), "STATEMENT", NOV_30, 1);
        assertThat(listed(user, account).handTypedPayments()).isEqualTo(1);
    }

    /** A payment that was there before the statement set the balance was replaced by its figure, and
     *  a Bank Sync row never moves a balance. Neither is in the figure on top of the statement. */
    @Test
    void onlyPaymentsThatMovedTheBalanceAreCounted() throws Exception {
        UUID user = user();
        UUID account = account(user, Account.Type.SAVINGS);
        novemberStatement(user, account);
        LocalDate day = LocalDate.of(2025, 12, 2);
        Transaction before = pay(user, account, day, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        createdAt(before, Instant.now().minusSeconds(86_400));
        pay(user, account, day, Transaction.ReconciliationStatus.OK, Transaction.Source.ACCOUNT_AGGREGATOR);

        assertFacts(listed(user, account), "STATEMENT", NOV_30, 0);
    }

    @Test
    void aStatementWithNoPrintedDatesReachesItsLastRow() throws Exception {
        UUID user = user();
        UUID account = account(user, Account.Type.SAVINGS);
        importRows(user, account, null, "1000.00", "1400.00", null, null,
                row(LocalDate.of(2025, 11, 20), "SALARY", "500.00", "INCOME"),
                row(LocalDate.of(2025, 11, 28), "METRO FARE", "100.00", "EXPENSE"));

        assertFacts(listed(user, account), "STATEMENT", LocalDate.of(2025, 11, 28), 0);
    }

    @Test
    void aTypedBalanceIsDatedInThePersonsOwnDay_andCountsOnlyWhatCameAfterIt() {
        UUID user = user();
        UUID account = typed(user);
        Transaction old = pay(user, account, DEC_12, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        createdAt(old, TYPED_AT.minusSeconds(60));
        pay(user, account, DEC_12, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        pay(user, account, DEC_12.minusDays(1), Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);

        assertFacts(listed(user, account), "TYPED", DEC_12, 1);
    }

    /** A zone saved as an offset: PostgreSQL reads its sign the other way round, so Java dates it. */
    @Test
    void aTimeZoneSavedAsAnOffsetGivesTheSameDay() {
        UUID id = user();
        User user = userRepository.findById(id).orElseThrow();
        user.setTimezone("+05:30");
        userRepository.save(user);
        assertFacts(listed(id, typed(id)), "TYPED", DEC_12, 0);
    }

    @Test
    void aLaterStatementTakesOverFromATypedBalance() throws Exception {
        UUID user = user();
        UUID account = typed(user);
        importRows(user, account, null, "1000.00", "1500.00", LocalDate.of(2025, 12, 1), LocalDate.of(2025, 12, 31),
                row(LocalDate.of(2025, 12, 20), "SALARY", "500.00", "INCOME"));

        assertFacts(listed(user, account), "STATEMENT", LocalDate.of(2025, 12, 31), 0);
    }

    @Test
    void anOlderStatementDoesNotTakeOverFromATypedBalance() throws Exception {
        UUID user = user();
        UUID account = typed(user);
        novemberStatement(user, account);

        assertFacts(listed(user, account), "TYPED", DEC_12, 0);
    }

    @Test
    void anOpeningBalanceWithRowsOnTopIsAddedUp() throws Exception {
        UUID user = user();
        importRows(user, null, new NewAccountRequest("Sample Savings", "SAVINGS", new BigDecimal("1000.00"), null, null,
                        null, null, null, null, null, null, null, null, null, null, null, null, null, null),
                "1000.00", null, NOV_1, NOV_30, row(NOV_1.plusDays(4), "SALARY", "500.00", "INCOME"));
        UUID account = accountRepository.findByUserId(user).get(0).getId();

        AccountDto listed = listed(user, account);
        assertThat(listed.balance()).isEqualByComparingTo("1500.00");
        assertThat(listed.balanceSource()).isEqualTo("ADDED_UP");
        assertThat(listed.balanceAsOf()).isEqualTo(NOV_30);
        assertThat(listed.paymentsAfterBalance()).isNull();
    }

    @Test
    void nothingStated_andInvestments_haveNoDate() {
        UUID user = user();
        AccountDto unknown = listed(user, account(user, Account.Type.WALLET));
        assertThat(unknown.balanceSource()).isEqualTo("NOT_KNOWN");
        assertThat(unknown.balanceAsOf()).isNull();
        assertThat(unknown.paymentsAfterBalance()).isNull();

        AccountDto investment = listed(user, account(user, Account.Type.INVESTMENT));
        assertThat(investment.balanceSource()).isNull();
        assertThat(investment.balanceAsOf()).isNull();
        assertThat(investment.paymentsAfterBalance()).isNull();
    }

    @Test
    void handTypedPaymentsLeavesOutEveryOtherSource() {
        UUID user = user();
        UUID account = typed(user);
        for (Transaction.Source source : Transaction.Source.values()) {
            pay(user, account, NOV_1, Transaction.ReconciliationStatus.OK, source);
        }
        assertThat(listed(user, account).handTypedPayments()).isEqualTo(1);
    }

    @Test
    void deletingTheStatementMovesTheSourceBack() throws Exception {
        UUID user = user();
        UUID account = account(user, Account.Type.SAVINGS);
        UUID statement = novemberStatement(user, account);
        statementImportService.delete(user, statement, user);

        assertThat(listed(user, account).balanceSource()).isEqualTo("NOT_KNOWN");
    }

    @Test
    void addingAndEditingAnswerWithTheSameFactsAsTheList() {
        UUID user = user();
        LocalDate today = LocalDate.now(java.time.ZoneId.of("Asia/Kolkata"));

        AccountDto blank = accountService.create(user, request("Blank", null), user);
        assertThat(blank.balanceSource()).isEqualTo("NOT_KNOWN");
        assertThat(blank.amountOwedKnown()).as("made without a balance").isFalse();
        assertThat(blank.version()).isEqualTo(listed(user, blank.id()).version());

        AccountDto edited = accountService.update(user, blank.id(), request("Blank", "250.00"), user);
        assertThat(edited.balanceSource()).isEqualTo("TYPED");
        assertThat(edited.balanceAsOf()).isEqualTo(today);
        assertThat(edited.amountOwedKnown()).isTrue();
        assertThat(edited.version()).isEqualTo(listed(user, blank.id()).version()).isGreaterThan(blank.version());

        AccountDto withBalance = accountService.create(user, request("Typed", "900.00"), user);
        assertThat(withBalance.balanceSource()).isEqualTo("TYPED");
        assertThat(withBalance.balanceAsOf()).isEqualTo(today);
    }

    @Test
    void anotherPersonsPaymentsAreNeverCounted() {
        UUID other = user();
        pay(other, typed(other), DEC_12, Transaction.ReconciliationStatus.OK, Transaction.Source.MANUAL);
        UUID user = user();
        assertFacts(listed(user, typed(user)), "TYPED", DEC_12, 0);
        assertThat(accountService.listForUser(user)).hasSize(1);
    }

    @Test
    void listingTenAccountsRunsTheSameQueriesAsListingOne() {
        UUID one = user();
        typed(one);
        UUID ten = user();
        for (int i = 0; i < 10; i++) typed(ten);
        accountService.listForUser(one); // fills any cache both would share

        assertThat(statementsRunListing(ten)).isEqualTo(statementsRunListing(one));
    }

    private long statementsRunListing(UUID user) {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean was = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        try {
            long before = statistics.getPrepareStatementCount();
            accountService.listForUser(user);
            long ran = statistics.getPrepareStatementCount() - before;
            assertThat(ran).isPositive();
            return ran;
        } finally {
            statistics.setStatisticsEnabled(was);
        }
    }

    private static void assertFacts(AccountDto account, String source, LocalDate asOf, int after) {
        assertThat(account.balanceSource()).isEqualTo(source);
        assertThat(account.balanceAsOf()).isEqualTo(asOf);
        assertThat(account.paymentsAfterBalance()).isEqualTo(after);
    }

    private static AccountDto.CreateRequest request(String name, String balance) {
        return new AccountDto.CreateRequest(name, "SAVINGS", balance == null ? null : new BigDecimal(balance),
                null, null, null, null, null, null, null, null);
    }

    private UUID user() {
        User user = new User();
        user.setEmail("balance-facts-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Balance Facts IT User");
        user.setPhoneVerified(true);
        UUID id = userRepository.save(user).getId();
        createdUserIds.add(id);
        return id;
    }

    private UUID account(UUID userId, Account.Type type) {
        Account account = new Account();
        account.setUserId(userId);
        account.setName("Balance Facts IT " + type);
        account.setAccountType(type);
        account.setBalance(BigDecimal.ZERO);
        return accountRepository.save(account).getId();
    }

    private UUID typed(UUID userId) {
        Account account = accountRepository.findById(account(userId, Account.Type.SAVINGS)).orElseThrow();
        account.setBalance(new BigDecimal("1000.00"));
        account.setBalanceTypedAt(TYPED_AT);
        account.setBalanceBaselineDate(DEC_12.minusDays(1));
        return accountRepository.save(account).getId();
    }

    private Transaction pay(UUID userId, UUID accountId, LocalDate date, Transaction.ReconciliationStatus status,
                            Transaction.Source source) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnDate(date);
        t.setDescription("Sample payment");
        t.setAmount(new BigDecimal("100.00"));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setReconciliationStatus(status);
        t.setSource(source);
        return transactionRepository.save(t);
    }

    private void createdAt(Transaction t, Instant at) {
        jdbc.update("UPDATE transactions SET created_at = ? WHERE id = ?", Timestamp.from(at), t.getId());
    }

    private static ConfirmedRow row(LocalDate date, String description, String amount, String type) {
        return new ConfirmedRow(date, description, new BigDecimal(amount), type,
                "Other", true, "rule", null, false, null, null, false);
    }

    private UUID novemberStatement(UUID user, UUID account) throws Exception {
        importRows(user, account, null, "1000.00", "1500.00", NOV_1, NOV_30,
                row(NOV_1.plusDays(4), "SALARY", "500.00", "INCOME"));
        return statementImportRepository.findMetadataByUserIdOrderByImportedAtDesc(user).get(0).getId();
    }

    private void importRows(UUID user, UUID account, NewAccountRequest newAccount, String opening, String closing,
                            LocalDate from, LocalDate to, ConfirmedRow... rows) throws Exception {
        importService.confirm(user, new MockMultipartFile("file", "statement.csv", "text/csv",
                        "irrelevant".getBytes(StandardCharsets.UTF_8)),
                new ConfirmRequest(null, List.of(rows), account, newAccount, new BigDecimal(opening),
                        closing == null ? null : new BigDecimal(closing), null, from, to));
    }

    private AccountDto listed(UUID user, UUID account) {
        return accountService.listForUser(user).stream().filter(a -> a.id().equals(account)).findFirst().orElseThrow();
    }
}
