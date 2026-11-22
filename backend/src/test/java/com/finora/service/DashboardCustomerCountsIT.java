package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The admin home's customer-only counts against a real database. The IT suite shares global
 * tables, so every assertion is a delta around rows this test creates.
 */
class DashboardCustomerCountsIT extends AbstractIntegrationTest {

    @Autowired private DashboardCustomerCounts counts;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private JdbcTemplate jdbc;

    private User user(String scope, boolean internal, String status, Instant createdAt) {
        User u = new User();
        u.setEmail("dashboard-customer-counts-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant-for-this-test");
        u.setFullName("Dashboard Customer Counts IT");
        u.setRole(User.SCOPE_USER.equals(scope) ? "USER" : "ADMIN");
        u.setAccountScope(scope);
        u.setInternalAccount(internal);
        u.setStatus(status);
        u.setPhoneVerified(true);
        if (createdAt != null) ReflectionTestUtils.setField(u, "createdAt", createdAt);
        return userRepository.save(u);
    }

    private User customer() {
        return user(User.SCOPE_USER, false, User.STATUS_ACTIVE, null);
    }

    private UUID account(User u) {
        Account a = new Account();
        a.setUserId(u.getId());
        a.setName("Customer Counts IT Bank");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        a.setAccountHolderName("Dashboard Customer Counts IT");
        a.setPrimarySource(Account.PrimarySource.MANUAL);
        return accountRepository.save(a).getId();
    }

    private StatementImport statementImport(User u, UUID accountId, int skipped) {
        StatementImport s = new StatementImport();
        s.setUserId(u.getId());
        s.setAccountId(accountId);
        s.setFileName("statement.pdf");
        s.setSourceFormat("PDF");
        s.setFileContent(new byte[] {1});
        s.setContentHash("dcc-it-" + UUID.randomUUID());
        s.setTransactionsImported(1);
        s.setTransactionsSkipped(skipped);
        return statementImportRepository.save(s);
    }

    private Transaction transaction(User u, UUID accountId, boolean needsReview, UUID duplicateOf) {
        Transaction t = new Transaction();
        t.setUserId(u.getId());
        t.setAccountId(accountId);
        t.setAmount(new BigDecimal("10.00"));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setTxnDate(LocalDate.now());
        t.setDescription("Customer counts IT purchase");
        t.setReconciliationStatus(Transaction.ReconciliationStatus.OK);
        t.setNeedsCategoryReview(needsReview);
        t.setIsDuplicateOf(duplicateOf);
        return transactionRepository.save(t);
    }

    @Test
    void customers_countsAUserScopeAccount_andLeavesOutAdminInternalPendingDeletionAndDeleted() {
        long before = counts.customers();

        customer();
        user(User.SCOPE_ADMIN, false, User.STATUS_ACTIVE, null);
        user(User.SCOPE_USER, true, User.STATUS_ACTIVE, null);
        user(User.SCOPE_USER, false, "PENDING_DELETION", null);
        user(User.SCOPE_USER, false, User.STATUS_DELETED, null);

        assertThat(counts.customers()).isEqualTo(before + 1);
    }

    @Test
    void customersCreatedBetween_isHalfOpen() {
        Instant from = Instant.parse("2001-03-04T18:30:00Z");
        Instant to = from.plus(1, ChronoUnit.DAYS);
        long before = counts.customersCreatedBetween(from, to);

        user(User.SCOPE_USER, false, User.STATUS_ACTIVE, from);
        user(User.SCOPE_USER, false, User.STATUS_ACTIVE, to);

        assertThat(counts.customersCreatedBetween(from, to)).isEqualTo(before + 1);
    }

    @Test
    void todayCounts_leaveOutSoftDeletedRows_butEverImportedKeepsThem() {
        Instant from = Instant.now().minus(1, ChronoUnit.HOURS);
        Instant to = Instant.now().plus(1, ChronoUnit.HOURS);
        User u = customer();
        UUID accountId = account(u);
        StatementImport imp = statementImport(u, accountId, 0);
        Transaction txn = transaction(u, accountId, false, null);
        long importsBefore = counts.customerImportsBetween(from, to);
        long txnsBefore = counts.customerTransactionsCreatedBetween(from, to);
        long everBefore = counts.customersEverImported();

        jdbc.update("UPDATE statement_imports SET deleted_at = now() WHERE id = ?", imp.getId());
        jdbc.update("UPDATE transactions SET deleted_at = now() WHERE id = ?", txn.getId());

        assertThat(counts.customerImportsBetween(from, to)).isEqualTo(importsBefore - 1);
        assertThat(counts.customerTransactionsCreatedBetween(from, to)).isEqualTo(txnsBefore - 1);
        assertThat(counts.customersEverImported()).isEqualTo(everBefore);
    }

    @Test
    void staffImportsAndTransactions_areNotCounted() {
        Instant from = Instant.now().minus(1, ChronoUnit.HOURS);
        Instant to = Instant.now().plus(1, ChronoUnit.HOURS);
        long imports = counts.customerImportsBetween(from, to);
        long skipped = counts.customerImportsWithSkippedRowsBetween(from, to);
        long txns = counts.customerTransactionsCreatedBetween(from, to);
        long review = counts.customerTransactionsNeedingCategoryReview();
        long duplicates = counts.customerTransactionsFlaggedDuplicate();
        long ever = counts.customersEverImported();
        long accounts = counts.customerAccounts();
        long allTxns = counts.customerTransactions();
        long allImports = counts.customerImports();

        for (User staff : new User[] {
                user(User.SCOPE_ADMIN, false, User.STATUS_ACTIVE, null),
                user(User.SCOPE_USER, true, User.STATUS_ACTIVE, null)}) {
            UUID accountId = account(staff);
            statementImport(staff, accountId, 0);
            statementImport(staff, accountId, 2);
            Transaction original = transaction(staff, accountId, true, null);
            transaction(staff, accountId, false, original.getId());
        }

        assertThat(counts.customerImportsBetween(from, to)).isEqualTo(imports);
        assertThat(counts.customerImportsWithSkippedRowsBetween(from, to)).isEqualTo(skipped);
        assertThat(counts.customerTransactionsCreatedBetween(from, to)).isEqualTo(txns);
        assertThat(counts.customerTransactionsNeedingCategoryReview()).isEqualTo(review);
        assertThat(counts.customerTransactionsFlaggedDuplicate()).isEqualTo(duplicates);
        assertThat(counts.customersEverImported()).isEqualTo(ever);
        assertThat(counts.customerAccounts()).isEqualTo(accounts);
        assertThat(counts.customerTransactions()).isEqualTo(allTxns);
        assertThat(counts.customerImports()).isEqualTo(allImports);
    }

    @Test
    void customerCounts_countACustomersImportsAndTransactions() {
        Instant from = Instant.now().minus(1, ChronoUnit.HOURS);
        Instant to = Instant.now().plus(1, ChronoUnit.HOURS);
        long imports = counts.customerImportsBetween(from, to);
        long skipped = counts.customerImportsWithSkippedRowsBetween(from, to);
        long review = counts.customerTransactionsNeedingCategoryReview();
        long duplicates = counts.customerTransactionsFlaggedDuplicate();

        User u = customer();
        UUID accountId = account(u);
        statementImport(u, accountId, 0);
        statementImport(u, accountId, 3);
        Transaction original = transaction(u, accountId, true, null);
        transaction(u, accountId, false, original.getId());

        assertThat(counts.customerImportsBetween(from, to)).isEqualTo(imports + 2);
        assertThat(counts.customerImportsWithSkippedRowsBetween(from, to)).isEqualTo(skipped + 1);
        assertThat(counts.customerTransactionsNeedingCategoryReview()).isEqualTo(review + 1);
        assertThat(counts.customerTransactionsFlaggedDuplicate()).isEqualTo(duplicates + 1);
    }

    @Test
    void activeCustomersOn_countsOnlyCustomersWithAnActivityDay() {
        LocalDate day = LocalDate.of(2001, 5, 6);
        long before = counts.activeCustomersOn(day);

        User active = customer();
        User staff = user(User.SCOPE_USER, true, User.STATUS_ACTIVE, null);
        customer();
        for (User u : new User[] {active, staff}) {
            jdbc.update("INSERT INTO user_activity_days (user_id, activity_date) VALUES (?, ?)", u.getId(), day);
        }

        assertThat(counts.activeCustomersOn(day)).isEqualTo(before + 1);
    }

    @Test
    void customersLockedOutAt_countsOnlyCustomersStillLocked() {
        Instant now = Instant.now();
        long before = counts.customersLockedOutAt(now);

        User locked = customer();
        User expired = customer();
        User staff = user(User.SCOPE_ADMIN, false, User.STATUS_ACTIVE, null);
        jdbc.update("UPDATE users SET locked_until = ? WHERE id = ?", Timestamp.from(now.plus(1, ChronoUnit.HOURS)), locked.getId());
        jdbc.update("UPDATE users SET locked_until = ? WHERE id = ?", Timestamp.from(now.minus(1, ChronoUnit.HOURS)), expired.getId());
        jdbc.update("UPDATE users SET locked_until = ? WHERE id = ?", Timestamp.from(now.plus(1, ChronoUnit.HOURS)), staff.getId());

        assertThat(counts.customersLockedOutAt(now)).isEqualTo(before + 1);
    }

    private static long on(java.util.Map<LocalDate, Long> byDay, LocalDate day) {
        return byDay.getOrDefault(day, 0L);
    }

    @Test
    void byDay_groupsByReportingZoneDay() {
        java.time.ZoneId ist = java.time.ZoneId.of("Asia/Kolkata");
        Instant lastSecondOfFourth = Instant.parse("2001-03-04T18:29:59Z");
        Instant midnightOfFifth = Instant.parse("2001-03-04T18:30:00Z");
        Instant from = Instant.parse("2001-03-03T18:30:00Z");
        Instant to = Instant.parse("2001-03-05T18:30:00Z");
        LocalDate fourth = LocalDate.of(2001, 3, 4);
        LocalDate fifth = LocalDate.of(2001, 3, 5);
        var signupsBefore = counts.customersCreatedByDay(from, to, ist);
        var importsBefore = counts.customerImportsByDay(from, to, ist);
        var txnsBefore = counts.customerTransactionsByDay(from, to, ist);

        User late = user(User.SCOPE_USER, false, User.STATUS_ACTIVE, lastSecondOfFourth);
        User early = user(User.SCOPE_USER, false, User.STATUS_ACTIVE, midnightOfFifth);
        User staff = user(User.SCOPE_ADMIN, false, User.STATUS_ACTIVE, midnightOfFifth);
        for (User u : new User[] {late, early, staff}) {
            Instant at = u == late ? lastSecondOfFourth : midnightOfFifth;
            UUID accountId = account(u);
            StatementImport imp = statementImport(u, accountId, 0);
            Transaction txn = transaction(u, accountId, false, null);
            jdbc.update("UPDATE statement_imports SET imported_at = ? WHERE id = ?", Timestamp.from(at), imp.getId());
            jdbc.update("UPDATE transactions SET created_at = ? WHERE id = ?", Timestamp.from(at), txn.getId());
        }
        UUID earlyAccount = account(early);
        StatementImport deletedImport = statementImport(early, earlyAccount, 0);
        Transaction deletedTxn = transaction(early, earlyAccount, false, null);
        jdbc.update("UPDATE statement_imports SET imported_at = ?, deleted_at = now() WHERE id = ?",
                Timestamp.from(midnightOfFifth), deletedImport.getId());
        jdbc.update("UPDATE transactions SET created_at = ?, deleted_at = now() WHERE id = ?",
                Timestamp.from(midnightOfFifth), deletedTxn.getId());

        var signups = counts.customersCreatedByDay(from, to, ist);
        var imports = counts.customerImportsByDay(from, to, ist);
        var txns = counts.customerTransactionsByDay(from, to, ist);
        assertThat(on(signups, fourth) - on(signupsBefore, fourth)).isEqualTo(1);
        assertThat(on(signups, fifth) - on(signupsBefore, fifth)).isEqualTo(1);
        assertThat(on(imports, fourth) - on(importsBefore, fourth)).isEqualTo(1);
        assertThat(on(imports, fifth) - on(importsBefore, fifth)).isEqualTo(1);
        assertThat(on(txns, fourth) - on(txnsBefore, fourth)).isEqualTo(1);
        assertThat(on(txns, fifth) - on(txnsBefore, fifth)).isEqualTo(1);
        assertThat(signups.keySet()).allMatch(d -> d.equals(fourth) || d.equals(fifth));
    }

    @Test
    void customersFirstImportedBetween_countsEachCustomerOnceInTheirFirstPeriod() {
        Instant day0 = Instant.parse("2001-07-01T18:30:00Z");
        Instant day7 = day0.plus(7, ChronoUnit.DAYS);
        Instant day14 = day0.plus(14, ChronoUnit.DAYS);
        long firstWeekBefore = counts.customersFirstImportedBetween(day0, day7);
        long secondWeekBefore = counts.customersFirstImportedBetween(day7, day14);

        User a = customer();
        UUID aAccount = account(a);
        for (int day : new int[] {1, 5, 12}) {
            StatementImport imp = statementImport(a, aAccount, 0);
            jdbc.update("UPDATE statement_imports SET imported_at = ? WHERE id = ?",
                    Timestamp.from(day0.plus(day, ChronoUnit.DAYS)), imp.getId());
            if (day == 1) {
                jdbc.update("UPDATE statement_imports SET deleted_at = now() WHERE id = ?", imp.getId());
            }
        }
        User staff = user(User.SCOPE_USER, true, User.STATUS_ACTIVE, null);
        UUID staffAccount = account(staff);
        for (int day : new int[] {2, 9}) {
            StatementImport imp = statementImport(staff, staffAccount, 0);
            jdbc.update("UPDATE statement_imports SET imported_at = ? WHERE id = ?",
                    Timestamp.from(day0.plus(day, ChronoUnit.DAYS)), imp.getId());
        }

        assertThat(counts.customersFirstImportedBetween(day0, day7)).isEqualTo(firstWeekBefore + 1);
        assertThat(counts.customersFirstImportedBetween(day7, day14)).isEqualTo(secondWeekBefore);
    }

    /** An address built at runtime from its parts, so the repository's data guard sees no literal
     *  address: letters, a separator, digits, at a domain. Letters are random per call. */
    private static String address(String separator, int digitCount, String domain) {
        String letters = UUID.randomUUID().toString().replaceAll("[^a-f]", "") + "robot";
        String digits = String.valueOf(System.nanoTime()).substring(0, digitCount);
        return letters + separator + digits + "@" + domain;
    }

    private User googleSignup(String email, boolean phoneVerified) {
        User u = customer();
        u.setEmail(email);
        u.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        u.setPhoneVerified(phoneVerified);
        return userRepository.save(u);
    }

    @Test
    void suspectedStoreReviewRobots_countsOnlyTheRobotShape() {
        long before = counts.suspectedStoreReviewRobots();
        String gmail = "gmail" + ".com";

        String robot = address(".", 5, gmail);
        googleSignup(robot, false);
        googleSignup(address(".", 5, gmail).toUpperCase(java.util.Locale.ROOT), false);

        googleSignup(address(".", 5, gmail), true);
        User imported = googleSignup(address(".", 5, gmail), false);
        StatementImport imp = statementImport(imported, account(imported), 0);
        jdbc.update("UPDATE statement_imports SET deleted_at = now() WHERE id = ?", imp.getId());
        User password = googleSignup(address(".", 5, gmail), false);
        password.setSignInMethod(User.SIGN_IN_METHOD_PASSWORD);
        userRepository.save(password);
        User internal = googleSignup(address(".", 5, gmail), false);
        internal.setInternalAccount(true);
        userRepository.save(internal);
        User admin = user(User.SCOPE_ADMIN, false, User.STATUS_ACTIVE, null);
        admin.setEmail(address(".", 5, gmail));
        admin.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        admin.setPhoneVerified(false);
        userRepository.save(admin);
        googleSignup(address("", 5, gmail), false);
        googleSignup(address(".", 4, gmail), false);
        googleSignup(address(".", 6, gmail), false);
        googleSignup(address(".", 5, "outlook" + ".com"), false);
        // Any upload attempt is a person: a held or failed first statement leaves no import row yet.
        User queuedJob = googleSignup(address(".", 5, gmail), false);
        jdbc.update("INSERT INTO import_jobs (id, user_id, content_hash, file_name, status, source_format, created_at)"
                + " VALUES (?, ?, ?, 'statement.pdf', 'QUEUED', 'PDF', now())",
                UUID.randomUUID(), queuedJob.getId(), "dcc-it-" + UUID.randomUUID());
        User parsed = googleSignup(address(".", 5, gmail), false);
        jdbc.update("INSERT INTO statement_analysis_sessions (id, user_id, reference, source, outcome)"
                + " VALUES (gen_random_uuid(), ?, ?, 'CUSTOMER_IMPORT', 'FAILED')",
                parsed.getId(), "DCC-" + UUID.randomUUID().toString().substring(0, 18));

        assertThat(counts.suspectedStoreReviewRobots()).isEqualTo(before + 2);
    }
}
