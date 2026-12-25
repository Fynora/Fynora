package com.finora.observability.jobs;

import com.finora.AbstractIntegrationTest;
import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.repository.RoleRepository;
import com.finora.repository.UserRepository;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The checker against a real database, with the email provider replaced. Uses a daily-cron job's
 * key so the real job cannot overwrite the planted row mid-test; the scheduled checker itself is held
 * off by a long initial delay, and these tests call {@code check()} directly.
 */
@TestPropertySource(properties = {
        "app.background-job-alerts.enabled=true",
        "app.background-job-alerts.initial-delay-ms=3600000"})
class BackgroundJobAlertCheckerIT extends AbstractIntegrationTest {

    private static final String DAILY_JOB = "SharedCorpusRevalidationSweepService.sweep";
    private static final String JOB_NAME = "Shared category recheck";

    @MockitoBean private EmailProvider emailProvider;
    @Autowired private BackgroundJobAlertChecker checker;
    @Autowired private JobScheduleRegistry registry;
    @Autowired private BackgroundJobStore store;
    @Autowired private EmailProperties emailProperties;
    @Autowired private UserRepository userRepository;
    @Autowired private RoleRepository roleRepository;
    @Autowired private JdbcTemplate jdbc;

    private String adminEmail;

    /**
     * Every job's rows, not only the planted ones: a check looks at all jobs, so one that reads a later
     * clock marks every money job broken. Left behind, those rows made the next class's check send
     * "working again" emails (main, 2026-12-24). Integration test classes run one at a time.
     */
    @AfterEach
    void clearRows() {
        jdbc.update("DELETE FROM background_job_failures");
        jdbc.update("DELETE FROM background_job_status");
    }

    @BeforeEach
    void setUp() {
        clearRows();
        when(emailProvider.send(any())).thenReturn(EmailResult.success(com.finora.service.ProviderType.RESEND, "test"));
        clearInvocations(emailProvider);
        User admin = new User();
        adminEmail = "jobs-alert-it-" + UUID.randomUUID() + "@example.com";
        admin.setEmail(adminEmail);
        admin.setPasswordHash("irrelevant-for-this-test");
        admin.setFullName("Jobs Alert IT Admin");
        admin.setRole("ADMIN");
        admin.setAccountScope(User.SCOPE_ADMIN);
        admin.setPhoneVerified(true);
        admin.getRoles().add(roleRepository.findByName("ADMIN").orElseThrow());
        userRepository.save(admin);
    }

    private void crashedRow(Instant at) {
        jdbc.update("""
                INSERT INTO background_job_status (job_key, last_started_at, last_finished_at, last_outcome,
                    consecutive_failures, broken_since, last_instance)
                VALUES (?, ?, ?, 'CRASHED', 1, ?, 'test')
                """, DAILY_JOB, utc(at), utc(at), utc(at));
        jdbc.update("""
                INSERT INTO background_job_failures (job_key, occurred_at, outcome, failed_items, error_summary)
                VALUES (?, ?, 'CRASHED', 0, 'IllegalStateException at SharedCorpusRevalidationSweepService:88')
                """, DAILY_JOB, utc(at));
    }

    private static OffsetDateTime utc(Instant at) {
        return at.atOffset(ZoneOffset.UTC);
    }

    private List<EmailMessage> emailsAboutTheJob() {
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        verify(emailProvider, atLeast(0)).send(captor.capture());
        return captor.getAllValues().stream().filter(m -> m.subject().contains(JOB_NAME)).toList();
    }

    @Test
    void brokenJob_emailsEachDiagnosticsAdminOnce() {
        crashedRow(Instant.now().minusSeconds(120));

        checker.check();
        checker.check();

        List<EmailMessage> mine = emailsAboutTheJob().stream().filter(m -> m.to().equals(adminEmail)).toList();
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).subject()).isEqualTo("Background job needs attention: " + JOB_NAME);
        assertThat(jdbc.queryForObject("SELECT last_email_kind FROM background_job_status WHERE job_key = ?",
                String.class, DAILY_JOB)).isEqualTo("BROKEN");
    }

    @Test
    void twoCheckersAtOnce_sendOneEmail() throws Exception {
        crashedRow(Instant.now().minusSeconds(120));
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        for (int i = 0; i < 2; i++) {
            pool.submit(() -> {
                go.await();
                checker.check();
                return null;
            });
        }
        go.countDown();
        pool.shutdown();
        assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();

        assertThat(emailsAboutTheJob().stream().filter(m -> m.to().equals(adminEmail))).hasSize(1);
    }

    @Test
    void recoveryAfterABrokenEmail_sendsWorkingAgain() {
        crashedRow(Instant.now().minusSeconds(120));
        checker.check();
        store.finished(DAILY_JOB, "test", Instant.now(), JobOutcome.OK, 0, 5, null);

        checker.check();

        List<EmailMessage> mine = emailsAboutTheJob().stream().filter(m -> m.to().equals(adminEmail)).toList();
        assertThat(mine).extracting(EmailMessage::subject).containsExactly(
                "Background job needs attention: " + JOB_NAME,
                "Background job working again: " + JOB_NAME);
    }

    @Test
    void aFailedGitHubRunEmailsOnce_saysFailed() {
        String e2e = "github:Fynora/finora/e2e-nightly.yml";
        jdbc.update("DELETE FROM background_job_failures WHERE job_key = ?", e2e);
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", e2e);
        store.recordExternalRun(e2e, 8001L, "https://github.com/Fynora/finora/actions/runs/8001",
                Instant.now().minusSeconds(1800), Instant.now().minusSeconds(600), JobOutcome.CRASHED, "Failed: Run Playwright");

        checker.check();
        checker.check();

        List<EmailMessage> mine = sentTo(adminEmail).stream()
                .filter(m -> m.subject().contains("Web app tests (nightly)")).toList();
        assertThat(mine).hasSize(1);
        assertThat(mine.get(0).subject()).isEqualTo("Background job needs attention: Web app tests (nightly)");
        assertThat(mine.get(0).html()).contains("its last run failed").contains("Failed: Run Playwright")
                .doesNotContain("crashed");
    }

    @Test
    void anOffGitHubRowNeverEmails() {
        String traffic = "github:Fynora/finora/github-traffic-metrics.yml";
        jdbc.update("DELETE FROM background_job_failures WHERE job_key = ?", traffic);
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", traffic);
        store.recordExternalRun(traffic, 8002L, "u", Instant.now().minusSeconds(1800), Instant.now().minusSeconds(600),
                JobOutcome.CRASHED, "Failed: Save metrics");

        checker.check();

        assertThat(sentTo(adminEmail)).noneMatch(m -> m.subject().contains("GitHub traffic metrics"));
    }

    private List<EmailMessage> sentTo(String to) {
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        verify(emailProvider, atLeast(0)).send(captor.capture());
        return captor.getAllValues().stream().filter(m -> m.to().equals(to)).toList();
    }

    /** No key is set here, so the endpoint is off and no report can come: an old row is not a silence. */
    @Test
    void theRetentionCheckInNeverEmailsWhileItsEndpointIsOff() {
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", TraceRetentionCheckIn.KEY);
        store.finished(TraceRetentionCheckIn.KEY, "github", Instant.now().minus(Duration.ofDays(9)), JobOutcome.OK, 0, 2, null);

        checker.check();

        assertThat(sentTo(adminEmail)).noneMatch(m -> m.subject().contains(TraceRetentionCheckIn.INFO.name()));
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", TraceRetentionCheckIn.KEY);
    }

    @Test
    void flagOff_sendsNothingButStillPrunes() {
        crashedRow(Instant.now().minus(Duration.ofDays(31)));
        BackgroundJobAlertChecker off = checker.withAlertsEnabled(false);

        off.check();

        assertThat(emailsAboutTheJob()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM background_job_failures WHERE job_key = ?",
                Integer.class, DAILY_JOB)).isZero();
    }

    // ---- the general switch off, as in production since 2026-11-15: only the money jobs email ----

    private static final String MONEY_JOB = "SubscriptionCancellationDispatchSweepService.scheduledSweep";
    private static final String MONEY_JOB_NAME = "Subscription cancellation sender";

    private BackgroundJobAlertChecker onlyMoneyJobs() {
        jdbc.update("DELETE FROM background_job_failures WHERE job_key = ?", MONEY_JOB);
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", MONEY_JOB);
        return checker.withAlertsEnabled(false);
    }

    private List<String> moneyJobEmails() {
        return sentTo(adminEmail).stream().map(EmailMessage::subject).filter(s -> s.contains(MONEY_JOB_NAME)).toList();
    }

    /** The 2026-11-24 outage: the missing class was an Error, which the sweep's own catch let through. */
    @Test
    void generalSwitchOff_aMoneyJobThatCrashesStillEmails_andSaysWhenItWorksAgain() {
        BackgroundJobAlertChecker money = onlyMoneyJobs();
        Runnable crashing = new BackgroundJobRunner(store).recorded(MONEY_JOB, () -> {
            throw new NoClassDefFoundError("okhttp3/OkHttpClient");
        });
        org.assertj.core.api.Assertions.assertThatThrownBy(crashing::run).isInstanceOf(NoClassDefFoundError.class);

        money.check();
        money.check();
        assertThat(moneyJobEmails()).containsExactly("Background job needs attention: " + MONEY_JOB_NAME);
        assertThat(sentTo(adminEmail).get(0).html()).contains("NoClassDefFoundError");

        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.OK, 0, 1, null);
        money.check();
        assertThat(moneyJobEmails()).containsExactly("Background job needs attention: " + MONEY_JOB_NAME,
                "Background job working again: " + MONEY_JOB_NAME);
    }

    @Test
    void generalSwitchOff_oneFailedItemWaitsForASecondFailedRun() {
        BackgroundJobAlertChecker money = onlyMoneyJobs();
        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.PARTLY_FAILED, 1, 3, "X at Y:1");
        money.check();
        assertThat(moneyJobEmails()).as("one run can fail on a network blip the next one mends").isEmpty();

        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.PARTLY_FAILED, 1, 3, "X at Y:1");
        money.check();
        assertThat(moneyJobEmails()).containsExactly("Background job needs attention: " + MONEY_JOB_NAME);
    }

    /** Every job shares one scheduler thread, so after a long run a job can look late while it is next in line. */
    @Test
    void generalSwitchOff_aLateMoneyJobEmailsOnlyIfStillLateAtTheNextCheck() {
        BackgroundJobAlertChecker money = onlyMoneyJobs();
        BackgroundJobAlertChecker later = money.withClock(
                java.time.Clock.offset(java.time.Clock.systemUTC(), Duration.ofHours(4)));
        later.check();
        assertThat(moneyJobEmails()).isEmpty();
        store.finished(MONEY_JOB, "test", Instant.now().plus(Duration.ofHours(4)), JobOutcome.OK, 0, 0, null);
        later.check();
        assertThat(moneyJobEmails()).as("it ran in between").isEmpty();

        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", MONEY_JOB);
        later.check();
        later.check();
        assertThat(moneyJobEmails()).containsExactly("Background job needs attention: " + MONEY_JOB_NAME);
    }

    @Test
    void generalSwitchOff_theNightlyGitHubChecksStayQuiet() {
        String e2e = "github:Fynora/finora/e2e-nightly.yml";
        jdbc.update("DELETE FROM background_job_failures WHERE job_key = ?", e2e);
        jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", e2e);
        store.recordExternalRun(e2e, 8003L, "u", Instant.now().minusSeconds(1800), Instant.now().minusSeconds(600),
                JobOutcome.CRASHED, "Failed: Run Playwright");

        onlyMoneyJobs().check();

        assertThat(sentTo(adminEmail)).noneMatch(m -> m.subject().contains("Web app tests (nightly)"));
    }

    /** The email service being down for a moment must not use up the only alert for a day. */
    @Test
    void anEmailThatReachedNobodyIsTriedAgainAtTheNextCheck() {
        BackgroundJobAlertChecker money = onlyMoneyJobs();
        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.CRASHED, 0, 0, "X at Y:1");
        when(emailProvider.send(any())).thenReturn(EmailResult.failure(com.finora.service.ProviderType.RESEND, "down"));
        money.check();
        clearInvocations(emailProvider);

        when(emailProvider.send(any())).thenReturn(EmailResult.success(com.finora.service.ProviderType.RESEND, "test"));
        money.check();
        money.check();

        assertThat(moneyJobEmails()).containsExactly("Background job needs attention: " + MONEY_JOB_NAME);
    }

    @Test
    void aWorkingAgainEmailThatReachedNobodyIsTriedAgainToo() {
        BackgroundJobAlertChecker money = onlyMoneyJobs();
        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.CRASHED, 0, 0, "X at Y:1");
        money.check();
        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.OK, 0, 1, null);
        when(emailProvider.send(any())).thenThrow(new IllegalStateException("down"));
        money.check();
        org.mockito.Mockito.reset(emailProvider);
        when(emailProvider.send(any())).thenReturn(EmailResult.success(com.finora.service.ProviderType.RESEND, "test"));

        money.check();

        assertThat(moneyJobEmails()).containsExactly("Background job working again: " + MONEY_JOB_NAME);
    }

    @Test
    void bothSwitchesOff_aCrashedMoneyJobIsSilent() {
        BackgroundJobAlertChecker silent = onlyMoneyJobs().withMoneyJobAlertsEnabled(false);
        store.finished(MONEY_JOB, "test", Instant.now(), JobOutcome.CRASHED, 0, 0, "X at Y:1");

        silent.check();

        assertThat(moneyJobEmails()).isEmpty();
    }

    @Test
    void prunesFailuresOlderThan30Days_keepsNewerOnes() {
        crashedRow(Instant.now().minus(Duration.ofDays(31)));
        jdbc.update("""
                INSERT INTO background_job_failures (job_key, occurred_at, outcome, failed_items, error_summary)
                VALUES (?, ?, 'CRASHED', 0, 'X at Y:1')
                """, DAILY_JOB, utc(Instant.now().minus(Duration.ofDays(29))));

        checker.check();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM background_job_failures WHERE job_key = ?",
                Integer.class, DAILY_JOB)).isEqualTo(1);
    }

    @Test
    void emailBody_namesTheJob_whatHappened_sinceWhenInIst_andLinksToThePage() {
        // Two days ago at 08:35 UTC, which is 14:05 in India. A fixed date went stale: once it was more
        // than BackgroundJobsService.FAILURE_HISTORY (30 days) old, the email rightly dropped the error line.
        LocalDate day = LocalDate.now(ZoneOffset.UTC).minusDays(2);
        crashedRow(day.atTime(8, 35).toInstant(ZoneOffset.UTC));

        checker.check();

        EmailMessage email = emailsAboutTheJob().stream().filter(m -> m.to().equals(adminEmail)).findFirst()
                .orElseThrow();
        String body = email.html();
        assertThat(body).contains(JOB_NAME)
                .contains("Re-decides shared categories")
                .contains("crashed")
                .contains("IllegalStateException at SharedCorpusRevalidationSweepService:88")
                .contains(day.format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)) + ", 14:05 IST")
                .contains(emailProperties.getAdminAppBaseUrl() + "/background-jobs?job=" + DAILY_JOB);
    }
}
