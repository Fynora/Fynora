package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.LayoutUploadSummaryService.UploadSummary;
import com.finora.imports.analysis.StatementAnalysisSessionRepository;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The review queue's upload summary, against Postgres: who has run into a flagged layout since it
 * was flagged, in counts. Every value is synthetic; each test's layout carries a random column so it
 * is its own, and no other test's uploads reach its counts.
 */
class LayoutUploadSummaryIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private LayoutCurationService curationService;
    @Autowired private LayoutUploadSummaryService summaries;
    @Autowired private StatementAnalysisSessionRepository analysisRepository;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    @MockitoBean private LayoutReviewAlertService alertService;

    private User user() {
        User user = new User();
        user.setEmail("upload-summary-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Upload Summary IT");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(saved.getId());
        return saved;
    }

    private User admin() {
        User user = new User();
        user.setEmail("upload-summary-admin-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Upload Summary IT Admin");
        user.setRole("ADMIN");
        user.setAccountScope(User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    /** A customer whose account was made ten days ago, so it is not new. */
    private User olderUser() {
        User user = user();
        jdbc.update("UPDATE users SET created_at = now() - interval '10 days' WHERE id = ?", user.getId());
        return user;
    }

    private static String randomColumn() {
        return "Remark" + UUID.randomUUID().toString().substring(0, 6);
    }

    /** A file whose header the reader finds and whose dates it cannot read: it fails, and flags its layout. */
    private static byte[] unread(String column, String payee) {
        return ("Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance," + column + "\n"
                + "30th of Oct," + payee + ",100.00,,1900.00,x\n"
                + "31st of Oct,SYNTHETIC SHOP,200.00,,1700.00,y\n").getBytes(StandardCharsets.UTF_8);
    }

    private void failUpload(User user, byte[] file) {
        assertThatThrownBy(() -> importService.parseAndStageWithSession(user.getId(), "statement.csv", file))
                .isInstanceOf(ApiException.class);
    }

    private String fingerprintOf(User user) {
        return jdbc.queryForObject("SELECT layout_fingerprint FROM statement_analysis_sessions WHERE user_id = ? "
                + "ORDER BY created_at DESC LIMIT 1", String.class, user.getId());
    }

    private UploadSummary queueSummary(String fingerprint) {
        return curationService.reviewQueue().stream().filter(e -> e.fingerprint().equals(fingerprint))
                .findFirst().orElseThrow().uploads();
    }

    private void imported(User user) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Upload Summary IT Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accountRepository.save(account).getId();
        jdbc.update("INSERT INTO statement_imports (user_id, account_id, file_name, file_content) VALUES (?, ?, ?, ?)",
                user.getId(), accountId, "statement.csv", "Date,Description,Amount\n".getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void oneNewCustomerRetryingOneFile_readsAsOneCustomerOneFileThreeAttempts() {
        User user = user();
        byte[] file = unread(randomColumn(), "SYNTHETIC PAYEE");
        failUpload(user, file);
        failUpload(user, file);
        failUpload(user, file);
        String fingerprint = fingerprintOf(user);

        UploadSummary summary = queueSummary(fingerprint);
        assertThat(summary).isNotNull();
        assertThat(summary.uploads()).isEqualTo(3);
        assertThat(summary.failed()).isEqualTo(3);
        assertThat(summary.customers()).isEqualTo(1);
        assertThat(summary.files()).isEqualTo(1);
        assertThat(summary.newAccounts()).isEqualTo(1);
        assertThat(summary.importedSince()).isZero();
        assertThat(summary.fromDeletedAccounts()).isZero();
        assertThat(summary.offersMade()).isZero();
        assertThat(summary.offerClients()).isEmpty();
        Instant first = jdbc.queryForObject("SELECT min(created_at) FROM statement_analysis_sessions "
                + "WHERE layout_fingerprint = ?", Timestamp.class, fingerprint).toInstant();
        // The window opens at the upload that raised the flag, which was recorded before the flag.
        assertThat(summary.since()).isEqualTo(first);
        assertThat(summary.firstUpload()).isEqualTo(first);
        assertThat(summary.lastUpload()).isAfterOrEqualTo(first);
    }

    @Test
    void twoCustomers_countsFilesNewAccountsAndWhoImportedSince() {
        String column = randomColumn();
        User fresh = user();
        User older = olderUser();
        failUpload(fresh, unread(column, "SYNTHETIC PAYEE ONE"));
        failUpload(older, unread(column, "SYNTHETIC PAYEE TWO"));
        failUpload(older, unread(column, "SYNTHETIC PAYEE THREE"));
        imported(older);

        UploadSummary summary = queueSummary(fingerprintOf(fresh));
        assertThat(summary.uploads()).isEqualTo(3);
        assertThat(summary.customers()).isEqualTo(2);
        assertThat(summary.files()).isEqualTo(3);
        assertThat(summary.newAccounts()).isEqualTo(1);
        assertThat(summary.importedSince()).isEqualTo(1);
    }

    @Test
    void anImportBeforeTheFirstUpload_doesNotCountAsImportedSince() {
        User user = olderUser();
        imported(user);
        jdbc.update("UPDATE statement_imports SET created_at = now() - interval '1 day' WHERE user_id = ?", user.getId());
        failUpload(user, unread(randomColumn(), "SYNTHETIC PAYEE"));

        assertThat(queueSummary(fingerprintOf(user)).importedSince()).isZero();
    }

    @Test
    void theOfferIsCountedWithTheBuildsItWentTo() {
        User user = user();
        byte[] file = unread(randomColumn(), "SYNTHETIC PAYEE");
        failUpload(user, file);
        failUpload(user, file);
        String fingerprint = fingerprintOf(user);
        List<String> refs = jdbc.queryForList("SELECT reference FROM statement_analysis_sessions WHERE user_id = ? "
                + "ORDER BY created_at", String.class, user.getId());
        jdbc.update("UPDATE statement_analysis_sessions SET review_offered_at = now() - interval '1 minute', "
                + "review_offer_client = 'MOBILE_ANDROID 1.0.0' WHERE reference = ?", refs.get(0));
        jdbc.update("UPDATE statement_analysis_sessions SET review_offered_at = now(), review_offer_client = 'WEB abc1234', "
                + "review_offer_accepted_at = now() WHERE reference = ?", refs.get(1));

        UploadSummary summary = queueSummary(fingerprint);
        assertThat(summary.offersMade()).isEqualTo(2);
        assertThat(summary.offersTaken()).isEqualTo(1);
        assertThat(summary.offerClients()).containsExactly("WEB abc1234", "MOBILE_ANDROID 1.0.0");
    }

    @Test
    void aDeletedAccountsUploadsStayCounted_butNotAsACustomerOrFile() {
        User user = user();
        failUpload(user, unread(randomColumn(), "SYNTHETIC PAYEE"));
        String fingerprint = fingerprintOf(user);
        new TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> analysisRepository.anonymizeByUserId(user.getId()));

        UploadSummary summary = queueSummary(fingerprint);
        assertThat(summary.uploads()).isEqualTo(1);
        assertThat(summary.fromDeletedAccounts()).isEqualTo(1);
        assertThat(summary.customers()).isZero();
        assertThat(summary.files()).isZero();
    }

    @Test
    void afterAResolve_theNextFlagCountsOnlyItsOwnUploads() {
        User user = user();
        byte[] file = unread(randomColumn(), "SYNTHETIC PAYEE");
        failUpload(user, file);
        failUpload(user, file);
        String fingerprint = fingerprintOf(user);
        curationService.resolveReview(admin().getId(), fingerprint);
        assertThat(summaries.summaryOf(fingerprint)).isNull();

        // Resolving acknowledges STAGING_FAILED, so the same failure again raises no flag. A later
        // upload that raises a new reason does, written here as LayoutReviewService writes it.
        failUpload(user, file);
        assertThat(summaries.summaryOf(fingerprint)).isNull();
        String third = jdbc.queryForObject("SELECT reference FROM statement_analysis_sessions WHERE user_id = ? "
                + "ORDER BY created_at DESC LIMIT 1", String.class, user.getId());
        jdbc.update("UPDATE layout_registry SET needs_review = TRUE, review_reasons = 'VERIFICATION_NOT_PASSED', "
                + "review_flagged_at = ?, review_analysis_reference = ?, "
                + "review_reason_sources = jsonb_build_object('VERIFICATION_NOT_PASSED', ?::text) WHERE fingerprint = ?",
                Timestamp.from(Instant.now()), third, third, fingerprint);

        UploadSummary summary = queueSummary(fingerprint);
        assertThat(summary.uploads()).isEqualTo(1);
        Instant newest = jdbc.queryForObject("SELECT max(created_at) FROM statement_analysis_sessions "
                + "WHERE layout_fingerprint = ?", Timestamp.class, fingerprint).toInstant();
        assertThat(summary.since()).isEqualTo(newest);

        // A flag time a little behind the upload's (another server's clock) does not move the start.
        jdbc.update("UPDATE layout_registry SET review_flagged_at = ? WHERE fingerprint = ?",
                Timestamp.from(newest.minusSeconds(2)), fingerprint);
        assertThat(queueSummary(fingerprint).uploads()).isEqualTo(1);
    }

    @Test
    void aFlagThatNamesNoUpload_stillOpensAtTheUploadThatRaisedIt() {
        User user = user();
        failUpload(user, unread(randomColumn(), "SYNTHETIC PAYEE"));
        String fingerprint = fingerprintOf(user);
        // As a flag raised before V270: no reason sources and no upload named. Its flag time is a
        // moment after the upload, as it always is.
        jdbc.update("UPDATE layout_registry SET review_reason_sources = NULL, review_analysis_reference = NULL, "
                + "review_flagged_at = (SELECT max(created_at) + interval '200 milliseconds' "
                + "FROM statement_analysis_sessions WHERE layout_fingerprint = ?) WHERE fingerprint = ?",
                fingerprint, fingerprint);

        UploadSummary summary = queueSummary(fingerprint);
        assertThat(summary.uploads()).isEqualTo(1);
    }

    @Test
    void otherListingsLeaveItUnchecked_andALayoutNotFlaggedHasNone() {
        User user = user();
        failUpload(user, unread(randomColumn(), "SYNTHETIC PAYEE"));
        String fingerprint = fingerprintOf(user);

        assertThat(curationService.registry().stream().filter(e -> e.fingerprint().equals(fingerprint))
                .findFirst().orElseThrow().uploads()).isNull();
        assertThat(summaries.summaryOf("FP-1-NOSUCHLAYOUT")).isNull();
        assertThat(summaries.summaryOf(null)).isNull();
    }

    @Test
    void anAdminsUploadOfTheLayoutIsNotCounted() {
        User user = user();
        failUpload(user, unread(randomColumn(), "SYNTHETIC PAYEE"));
        String fingerprint = fingerprintOf(user);
        jdbc.update("INSERT INTO statement_analysis_sessions (id, reference, user_id, source, layout_fingerprint, outcome, created_at) "
                + "VALUES (gen_random_uuid(), ?, ?, 'ADMIN_ANALYSIS', ?, 'FAILED', now())",
                "SA-IT-" + UUID.randomUUID().toString().substring(0, 8), admin().getId(), fingerprint);

        assertThat(queueSummary(fingerprint).uploads()).isEqualTo(1);
    }
}
