package com.finora.observability.jobs;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.RoleRepository;
import com.finora.repository.UserRepository;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.service.ProviderType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * The private repository's deletion job going quiet, end to end, with the job emails switched off as
 * they are in production: this one is sent all the same. The scheduled checker is held off; these
 * tests call it directly.
 */
@TestPropertySource(properties = {
        "app.trace-retention.key=" + TraceRetentionCheckInIT.RETENTION_KEY,
        "app.background-job-alerts.enabled=false",
        "app.background-job-alerts.initial-delay-ms=3600000"})
class TraceRetentionCheckInIT extends AbstractIntegrationTest {

    static final String RETENTION_KEY = "test-retention-key-for-the-check-in-test-only";
    private static final String CRASHING_JOB = "SharedCorpusRevalidationSweepService.sweep";

    @MockitoBean private EmailProvider emailProvider;
    @Autowired private BackgroundJobAlertChecker checker;
    @Autowired private BackgroundJobsService page;
    @Autowired private TraceRetentionCheckIn checkIn;
    @Autowired private BackgroundJobStore store;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private RoleRepository roleRepository;
    @Autowired private JdbcTemplate jdbc;

    private String adminEmail;

    @BeforeEach
    void setUp() {
        clearRows();
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "test"));
        clearInvocations(emailProvider);
        User admin = new User();
        adminEmail = "retention-check-in-it-" + UUID.randomUUID() + "@example.com";
        admin.setEmail(adminEmail);
        admin.setPasswordHash("irrelevant-for-this-test");
        admin.setFullName("Retention Check-in IT Admin");
        admin.setRole("ADMIN");
        admin.setAccountScope(User.SCOPE_ADMIN);
        admin.setPhoneVerified(true);
        admin.getRoles().add(roleRepository.findByName("ADMIN").orElseThrow());
        userRepository.save(admin);
    }

    @AfterEach
    void clearRows() {
        for (String key : List.of(TraceRetentionCheckIn.KEY, CRASHING_JOB)) {
            jdbc.update("DELETE FROM background_job_failures WHERE job_key = ?", key);
            jdbc.update("DELETE FROM background_job_status WHERE job_key = ?", key);
        }
    }

    private void reported(Duration ago) {
        store.finished(TraceRetentionCheckIn.KEY, "github", Instant.now().minus(ago), JobOutcome.OK, 0, 2, null);
    }

    private HttpStatus ask(String key) {
        HttpHeaders headers = new HttpHeaders();
        headers.set("X-Trace-Retention-Key", key);
        return HttpStatus.valueOf(restTemplate.postForEntity("/api/v1/internal/trace-retention/gone",
                new HttpEntity<>(Map.of("references", List.of()), headers), String.class).getStatusCode().value());
    }

    private BackgroundJobDto row() {
        return page.list().stream().filter(d -> d.key().equals(TraceRetentionCheckIn.KEY)).findFirst().orElseThrow();
    }

    private List<EmailMessage> emails() {
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        verify(emailProvider, atLeast(0)).send(captor.capture());
        return captor.getAllValues().stream().filter(m -> m.to().equals(adminEmail)).toList();
    }

    @Test
    void onlyAnAnsweredQuestionIsACheckIn() {
        assertThat(ask(RETENTION_KEY + "x")).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(row().lastFinishedAt()).isNull();

        assertThat(ask(RETENTION_KEY)).isEqualTo(HttpStatus.OK);

        assertThat(row().state()).isEqualTo(JobState.OK);
        assertThat(row().lastFinishedAt()).isCloseTo(Instant.now(), within(Duration.ofMinutes(1)));
        assertThat(row().running()).isFalse();
    }

    @Test
    void twoDaysOfSilence_emailsOnce_thoughTheJobEmailsAreOff_andSaysWhenItIsBack() {
        reported(Duration.ofHours(47));
        checker.check();
        assertThat(emails()).as("one late night is not an alert").isEmpty();

        reported(Duration.ofHours(49));
        checker.check();
        checker.check();

        assertThat(emails()).hasSize(1);
        EmailMessage email = emails().get(0);
        assertThat(email.subject()).isEqualTo("Background job needs attention: Statement copy deletion check-in");
        assertThat(email.html())
                .contains("it has not reported to Fynora since " + BackgroundJobAlertEmails.time(Instant.now().minus(Duration.ofHours(49))).substring(0, 6))
                .contains("may still have a statement copy").contains(TraceRetentionCheckIn.RUNS_URL)
                .contains("/background-jobs?job=TraceRetentionCheckIn")
                .doesNotContain("Broken since").doesNotContain("server started");
        assertThat(row().state()).isEqualTo(JobState.OVERDUE);
        assertThat(row().runUrl()).isEqualTo(TraceRetentionCheckIn.RUNS_URL);

        assertThat(ask(RETENTION_KEY)).isEqualTo(HttpStatus.OK);
        checker.check();

        assertThat(emails()).hasSize(2);
        assertThat(emails().get(1).subject()).isEqualTo("Background job working again: Statement copy deletion check-in");
        assertThat(emails().get(1).html()).contains("it reported to Fynora at").doesNotContain("finished normally");
    }

    @Test
    void stillSilentADayLater_remindsOnce() {
        reported(Duration.ofDays(4));
        checker.check();
        jdbc.update("UPDATE background_job_status SET last_email_at = now() - interval '25 hours' WHERE job_key = ?",
                TraceRetentionCheckIn.KEY);

        checker.check();
        checker.check();

        assertThat(emails()).extracting(EmailMessage::subject).containsExactly(
                "Background job needs attention: Statement copy deletion check-in",
                "Background job still needs attention: Statement copy deletion check-in");
    }

    @Test
    void aJobThatNeverReports_isNoticed_andARestartDoesNotResetTheClock() {
        store.startWatching(TraceRetentionCheckIn.KEY, Instant.now().minus(Duration.ofHours(49)));

        checkIn.onReady();
        checker.check();

        assertThat(emails()).hasSize(1);
        assertThat(emails().get(0).html()).contains("it has not reported to Fynora since")
                .doesNotContain("has not finished").doesNotContain("unknown time");
    }

    @Test
    void theSwitchStillHoldsBackEveryOtherJobsEmail() {
        store.finished(CRASHING_JOB, "test", Instant.now(), JobOutcome.CRASHED, 0, 0, "X at Y:1");
        reported(Duration.ofHours(1));

        checker.check();

        assertThat(emails()).isEmpty();
    }
}
