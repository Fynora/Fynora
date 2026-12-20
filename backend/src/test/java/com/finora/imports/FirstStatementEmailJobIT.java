package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.service.StatementStatusNotifier;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The day-after-sign-up email. Driven at fixed instants in 2032, so nobody another test created is in
 * its sign-up window. The IT tables are shared across the suite, so every assertion is about this
 * test's own users, never about how many a run emailed.
 */
class FirstStatementEmailJobIT extends AbstractIntegrationTest {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final Instant NOW = ist(10, 11, 0);
    private static final LocalDate TODAY = LocalDate.of(2032, 6, 10);

    @Autowired private FirstStatementEmailJob job;
    @Autowired private StatementStatusNotifier notifier;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private JdbcTemplate jdbc;

    private static Instant ist(int day, int hour, int minute) {
        return LocalDateTime.of(2032, 6, day, hour, minute).atZone(IST).toInstant();
    }

    private User signedUp(Instant at) {
        User user = new User();
        user.setEmail("first-statement-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("First Statement IT User");
        user.setPhoneVerified(true);
        user.setEmailVerified(true);
        user = userRepository.save(user);
        jdbc.update("UPDATE users SET created_at = ? WHERE id = ?", Timestamp.from(at), user.getId());
        return user;
    }

    /** Someone the email is for: signed up yesterday morning, nothing since. */
    private User dueUser() {
        return signedUp(ist(9, 10, 0));
    }

    private void set(User user, String column, Object value) {
        jdbc.update("UPDATE users SET " + column + " = ? WHERE id = ?", value, user.getId());
    }

    private void preference(User user, String category, String channel, boolean enabled) {
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled) "
                + "VALUES (gen_random_uuid(), ?, ?, ?, ?)", user.getId(), category, channel, enabled);
    }

    private void importJob(User user, String status) {
        jdbc.update("INSERT INTO import_jobs (id, user_id, file_name, status, source_format) "
                + "VALUES (gen_random_uuid(), ?, 'statement.pdf', ?, 'PDF')", user.getId(), status);
    }

    private void statement(User user, boolean deleted) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("IT account");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accountRepository.save(account).getId();
        jdbc.update("INSERT INTO statement_imports (user_id, account_id, file_name, file_content, deleted_at) "
                        + "VALUES (?, ?, 'statement.csv', ?, ?)", user.getId(), accountId,
                "Date,Description,Amount\n".getBytes(StandardCharsets.UTF_8),
                deleted ? Timestamp.from(ist(9, 12, 0)) : null);
    }

    private void usedImport(User user, String event, LocalDate day) {
        jdbc.update("INSERT INTO import_funnel_days (user_id, event, funnel_date) VALUES (?, ?, ?)",
                user.getId(), event, Date.valueOf(day));
    }

    private List<Map<String, Object>> emailsTo(User user) {
        return jdbc.queryForList("SELECT notification_key, category, channel, title, message, params "
                + "FROM notifications WHERE user_id = ? AND type = 'FIRST_STATEMENT_REMINDER'", user.getId());
    }

    private void assertEmailed(User user) {
        assertThat(emailsTo(user)).hasSize(1);
    }

    private void assertNotEmailed(User user) {
        assertThat(emailsTo(user)).isEmpty();
    }

    @Test
    void theDayAfterSignUp_oneEmailIsQueued_andNeverASecond() {
        User user = dueUser();

        job.runDue(NOW);
        job.runDue(NOW);
        job.runDue(NOW.plus(Duration.ofDays(1)));

        assertThat(emailsTo(user)).singleElement().satisfies(n -> {
            assertThat(n.get("notification_key")).isEqualTo("FIRST_STATEMENT_REMINDER_" + user.getId() + ":EMAIL");
            assertThat(n.get("category")).isEqualTo("FINANCIAL");
            assertThat(n.get("channel")).isEqualTo("EMAIL");
            assertThat(n.get("title")).isEqualTo("Add your first bank statement");
            assertThat((String) n.get("message")).doesNotContain("{{");
            assertThat(n.get("params")).isNull();
        });
        // A second instance that read the same list before this one wrote: the outbox key refuses it.
        assertThat(notifier.notifyFirstStatement(user.getId())).isFalse();
        assertEmailed(user);
    }

    @Test
    void dueFromExactlyADayAfterSignUp_untilFourDaysAfter() {
        User justDue = signedUp(NOW.minus(Duration.ofHours(24)));
        User notYet = signedUp(NOW.minus(Duration.ofHours(24)).plusSeconds(1));
        User stillDue = signedUp(NOW.minus(Duration.ofDays(4)).plusSeconds(1));
        User tooOld = signedUp(NOW.minus(Duration.ofDays(4)));

        job.runDue(NOW);

        assertEmailed(justDue);
        assertNotEmailed(notYet);
        assertEmailed(stillDue);
        assertNotEmailed(tooOld);
    }

    /** What REMINDERS_FIRST_STATEMENT_MAX_AGE_DAYS does: raising it reaches older sign-ups. */
    @Test
    void aLongerLimitReachesOlderSignUps() {
        User older = signedUp(NOW.minus(Duration.ofDays(50)));

        new FirstStatementEmailJob(jdbc, notifier, 60).runDue(NOW);

        assertEmailed(older);
    }

    @Test
    void onlyBetweenTenAndEightInIndia() {
        User user = signedUp(ist(8, 12, 0));

        assertThat(job.runDue(ist(10, 9, 59))).isZero();
        assertThat(job.runDue(ist(10, 20, 0))).isZero();
        assertNotEmailed(user);

        job.runDue(ist(10, 19, 59));
        assertEmailed(user);
    }

    @Test
    void onlyActiveCustomersWhoVerifiedBothPhoneAndEmail() {
        User noPhone = dueUser();
        set(noPhone, "phone_verified", false);
        User noEmail = dueUser();
        set(noEmail, "email_verified", false);
        User internal = dueUser();
        set(internal, "internal_account", true);
        User admin = dueUser();
        set(admin, "account_scope", "ADMIN");
        User deactivated = dueUser();
        set(deactivated, "status", User.STATUS_DEACTIVATED);

        job.runDue(NOW);

        for (User user : List.of(noPhone, noEmail, internal, admin, deactivated)) assertNotEmailed(user);
    }

    @Test
    void nobodyWhoEverSavedAStatement_evenOneTheyDeleted() {
        User saved = dueUser();
        statement(saved, false);
        User deleted = dueUser();
        statement(deleted, true);

        job.runDue(NOW);

        assertNotEmailed(saved);
        assertNotEmailed(deleted);
    }

    @Test
    void nobodyWithAStatementOnItsWay_butAFailedUploadStillGetsIt() {
        User reading = dueUser();
        importJob(reading, "PARSING");
        User held = dueUser();
        importJob(held, "HELD_FOR_TRUST_REVIEW");
        User failed = dueUser();
        importJob(failed, "FAILED");

        job.runDue(NOW);

        assertNotEmailed(reading);
        assertNotEmailed(held);
        assertEmailed(failed);
    }

    @Test
    void nobodyWithAStatementWaitingToBeConfirmed_butAnExpiredOneStillGetsIt() {
        User waiting = dueUser();
        staged(waiting, NOW.plus(Duration.ofHours(1)));
        User expired = dueUser();
        staged(expired, NOW.minus(Duration.ofHours(1)));

        job.runDue(NOW);

        assertNotEmailed(waiting);
        assertEmailed(expired);
    }

    private void staged(User user, Instant expiresAt) {
        jdbc.update("INSERT INTO import_sessions (id, user_id, status, file_name, file_content, expires_at) "
                        + "VALUES (gen_random_uuid(), ?, 'STAGED', 'statement.csv', ?, ?)", user.getId(),
                "Date,Description,Amount\n".getBytes(StandardCharsets.UTF_8), Timestamp.from(expiresAt));
    }

    @Test
    void someoneUsingImportTodayWaitsForTomorrow() {
        User today = dueUser();
        usedImport(today, "FILE_CHOSEN", TODAY);
        User yesterday = dueUser();
        usedImport(yesterday, "IMPORT_SCREEN_OPENED", TODAY.minusDays(1));

        job.runDue(NOW);
        assertNotEmailed(today);
        assertEmailed(yesterday);

        job.runDue(NOW.plus(Duration.ofDays(1)));
        assertEmailed(today);
    }

    @Test
    void nobodyOurTeamAlreadyAskedToSendAStatementAgain() {
        User asked = dueUser();
        notified(asked, "IMPORT_RESEND_REQUESTED", "EMAIL", NOW.minus(Duration.ofHours(30)));

        job.runDue(NOW);

        assertNotEmailed(asked);
    }

    /** An earlier notification, as the outbox would have stored it. */
    private void notified(User user, String type, String channel, Instant at) {
        jdbc.update("INSERT INTO notifications (id, user_id, notification_key, type, category, channel, priority, "
                + "status, title, message, next_attempt_at, created_at) VALUES (gen_random_uuid(), ?, ?, "
                + "?, 'FINANCIAL', ?, 'NORMAL', 'SENT', 't', 'm', now(), ?)",
                user.getId(), type + "_" + UUID.randomUUID() + ":" + channel, type, channel, Timestamp.from(at));
    }

    @Test
    void waitsADayAfterAnyOtherEmailAboutAStatement() {
        User justRejected = dueUser();
        notified(justRejected, "IMPORT_STATEMENT_REJECTED", "EMAIL", NOW.minus(Duration.ofHours(24)).plusSeconds(1));
        User rejectedADayAgo = dueUser();
        notified(rejectedADayAgo, "IMPORT_STATEMENT_REJECTED", "EMAIL", NOW.minus(Duration.ofHours(24)));
        // Only an email counts, and only one about a statement.
        User pushOnly = dueUser();
        notified(pushOnly, "IMPORT_STATEMENT_REJECTED", "PUSH", NOW.minus(Duration.ofHours(1)));
        User signedIn = dueUser();
        notified(signedIn, "NEW_SIGN_IN", "EMAIL", NOW.minus(Duration.ofHours(1)));

        job.runDue(NOW);

        assertNotEmailed(justRejected);
        for (User user : List.of(rejectedADayAgo, pushOnly, signedIn)) assertEmailed(user);

        job.runDue(NOW.plusSeconds(1));
        assertEmailed(justRejected);
    }

    @Test
    void theEmailSwitchDecides_andThePushSwitchDoesNot() {
        User emailOff = dueUser();
        preference(emailOff, "FINANCIAL", "EMAIL", false);
        User emailOn = dueUser();
        preference(emailOn, "FINANCIAL", "EMAIL", true);
        User pushOff = dueUser();
        preference(pushOff, "FINANCIAL", "PUSH", false);

        assertThat(job.due(NOW)).doesNotContain(emailOff.getId()).contains(emailOn.getId(), pushOff.getId());
        job.runDue(NOW);

        assertNotEmailed(emailOff);
        assertEmailed(emailOn);
        assertEmailed(pushOff);
    }
}
