package com.finora.imports.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.AuditLog;
import com.finora.entity.HeldStatement;
import com.finora.entity.ImportJob;
import com.finora.entity.StatementPassword;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.notification.repository.NotificationRepository;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.HeldStatementEventRepository;
import com.finora.repository.HeldStatementRepository;
import com.finora.repository.ImportJobRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.StatementPasswordRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The customer adds the password of a locked statement held for review (V379; owner's decisions,
 * 2026-12-15): kept for that review only and deleted when it ends, the 48-hour promise counted from
 * it, a 7-day wait closing the review, and a password arriving after that reopening it.
 * Synthetic fixtures and synthetic passwords only.
 */
@TestPropertySource(properties = {
        "app.statement-storage.provider=filesystem",
        "app.statement-storage.filesystem.root=${java.io.tmpdir}/finora-it-statement-storage",
        "app.import.queue.enabled=false",
        "app.statement-passwords.save.enabled=true",
        "app.locked-hold.ask-customer.enabled=true",
        "app.rate-limit.import-stage.max=10000",
        "app.rate-limit.password-change.max=10000"
})
@ExtendWith(OutputCaptureExtension.class)
class HeldStatementPasswordIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "SYNTH-HELD-ADDED";
    private static final String WRONG = "SYNTH-NOT-THIS-ONE";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private ImportJobRepository jobRepository;
    @Autowired private HeldStatementRepository heldStatementRepository;
    @Autowired private HeldStatementEventRepository eventRepository;
    @Autowired private HeldStatementService heldStatementService;
    @Autowired private StatementPasswordService statementPasswordService;
    @Autowired private StatementPasswordRepository passwordRepository;
    @Autowired private AuditLogRepository auditLogRepository;
    @Autowired private NotificationRepository notificationRepository;
    @Autowired private LockedHoldPasswordWaitService waitService;
    @Autowired private LockedHoldPasswordWaitState waitState;
    @Autowired private HoldOverdueEscalationService escalationService;
    @Autowired private JdbcTemplate jdbc;
    private final ObjectMapper mapper = new ObjectMapper();

    // --- fixtures -------------------------------------------------------------------------------

    private User user() {
        User user = new User();
        user.setEmail("held-password-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Held Password IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearer(User user, MediaType type) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(com.finora.testsupport.TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(type);
        return headers;
    }

    private static MultiValueMap<String, Object> upload(byte[] content, String password) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(content) {
            @Override public String getFilename() { return "statement.pdf"; }
        });
        if (password != null) body.add("password", password);
        return body;
    }

    private static byte[] lockedFile() throws Exception {
        return PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildFuturePeriodLedgerSample(), PASSWORD);
    }

    /** Held on the direct path, the password used once and not kept. */
    private UUID held(User owner, byte[] content, String password) throws Exception {
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/pdf/stage", HttpMethod.POST,
                new HttpEntity<>(upload(content, password), bearer(owner, MediaType.MULTIPART_FORM_DATA)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode held = mapper.readTree(r.getBody()).get("data").get("heldForReviewJobId");
        assertThat(held).as("the statement is held").isNotNull();
        return UUID.fromString(held.asText());
    }

    private UUID lockedHold(User owner) throws Exception {
        return held(owner, lockedFile(), PASSWORD);
    }

    private ResponseEntity<String> addPassword(User caller, UUID jobId, String password) {
        return restTemplate.exchange("/api/v1/import/jobs/" + jobId + "/password", HttpMethod.POST,
                new HttpEntity<>(Map.of("password", password), bearer(caller, MediaType.APPLICATION_JSON)),
                String.class);
    }

    private JsonNode timeline(User owner, UUID jobId) throws Exception {
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs/" + jobId + "/timeline", HttpMethod.GET,
                new HttpEntity<>(bearer(owner, MediaType.APPLICATION_JSON)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(r.getBody()).get("data");
    }

    private JsonNode progress(User owner, UUID jobId) throws Exception {
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs/" + jobId, HttpMethod.GET,
                new HttpEntity<>(bearer(owner, MediaType.APPLICATION_JSON)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(r.getBody()).get("data");
    }

    private HeldStatement holdOf(UUID jobId) {
        ImportJob job = jobRepository.findById(jobId).orElseThrow();
        return heldStatementRepository.findById(job.getHeldStatementId()).orElseThrow();
    }

    private static String code(ResponseEntity<String> r) throws Exception {
        return new ObjectMapper().readTree(r.getBody()).path("errorCode").asText();
    }

    // --- tests ----------------------------------------------------------------------------------

    @Test
    void aLockedHoldTellsTheCustomerItNeedsThePassword_andIsNeverOverdueWhileWaiting() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        assertThat(held.getPasswordRequestedAt()).as("asked at the hold").isNotNull();

        // Held for three days with no password: the 48 hours have not started.
        jdbc.update("UPDATE import_jobs SET finished_at = ? WHERE id = ?",
                Timestamp.from(Instant.now().minus(Duration.ofDays(3))), jobId);
        JsonNode p = progress(owner, jobId);
        assertThat(p.get("holdOverdue").asBoolean()).as("not overdue while waiting").isFalse();
        JsonNode locked = p.get("lockedHold");
        assertThat(locked.get("lockedWithoutPassword").asBoolean()).isTrue();
        assertThat(locked.get("canAddPassword").asBoolean()).isTrue();
        assertThat(Instant.parse(locked.get("passwordNeededBy").asText()))
                .isEqualTo(held.getPasswordRequestedAt().plus(Duration.ofDays(7)));
        assertThat(locked.get("reviewDueAt").isNull()).isTrue();

        // The escalation marks it so it does not come back in every run (that it sends no alert is
        // HoldOverdueEscalationServiceIT's, where the alert is counted).
        jdbc.update("UPDATE import_jobs SET finished_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), jobId);
        escalationService.escalate(Instant.now());
        assertThat(jobRepository.findById(jobId).orElseThrow().getOverdueAlertedAt()).isNotNull();
    }

    @Test
    void theReviewerSeesTheWaitThenThePromise_neverThePassword() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);

        var waiting = heldStatementService.detail(held.getHeldId()).password();
        assertThat(waiting.customerAsked()).isTrue();
        assertThat(waiting.passwordsAccepted()).isTrue();
        assertThat(waiting.requestedAt()).isEqualTo(held.getPasswordRequestedAt());
        assertThat(waiting.neededBy()).isEqualTo(held.getPasswordRequestedAt().plus(HeldStatementService.PASSWORD_WAIT));
        assertThat(waiting.addedAt()).isNull();
        assertThat(waiting.reviewDueAt()).isNull();

        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        var added = heldStatementService.detail(held.getHeldId()).password();
        assertThat(added.addedAt()).isNotNull();
        assertThat(added.neededBy()).isNull();
        assertThat(added.reviewDueAt()).isEqualTo(
                jobRepository.findById(jobId).orElseThrow().getFinishedAt().plus(ImportJob.HOLD_PROMISE));
        assertThat(String.valueOf(heldStatementService.detail(held.getHeldId()))).doesNotContain(PASSWORD);

        heldStatementService.reject(user().getId(), held.getHeldId(), "Not a statement");
        var decided = heldStatementService.detail(held.getHeldId()).password();
        assertThat(decided.reviewDueAt()).as("no promise on a decided hold").isNull();
        assertThat(decided.rejectionCause()).isNull();
    }

    @Test
    void aHoldNotCreatedLockedHasNoPasswordView() throws Exception {
        User owner = user();
        UUID jobId = held(owner, PdfFixtureBuilder.buildFuturePeriodLedgerSample(), null);
        assertThat(heldStatementService.detail(holdOf(jobId).getHeldId()).password()).isNull();
    }

    @Test
    void theRightPasswordUnlocksTheReview_startsTheFortyEightHours_andIsKeptForThisReviewOnly() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        jdbc.update("UPDATE import_jobs SET finished_at = ?, overdue_alerted_at = ? WHERE id = ?",
                Timestamp.from(Instant.now().minus(Duration.ofDays(3))),
                Timestamp.from(Instant.now().minus(Duration.ofDays(1))), jobId);

        Instant before = Instant.now();
        ResponseEntity<String> r = addPassword(owner, jobId, PASSWORD);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(r.getBody()).get("data");
        assertThat(data.get("lockedHold").get("lockedWithoutPassword").asBoolean()).isFalse();
        assertThat(data.get("lockedHold").get("canAddPassword").asBoolean()).isFalse();
        assertThat(data.get("lockedHold").get("passwordNeededBy").isNull()).isTrue();
        assertThat(data.get("holdOverdue").asBoolean()).isFalse();

        HeldStatement after = holdOf(jobId);
        assertThat(after.getPasswordAddedAt()).isAfterOrEqualTo(before.minusSeconds(1));
        ImportJob job = jobRepository.findById(jobId).orElseThrow();
        assertThat(job.getFinishedAt()).as("the 48 hours start now").isAfterOrEqualTo(before.minusSeconds(1));
        assertThat(job.getOverdueAlertedAt()).as("a fresh escalation").isNull();
        assertThat(Instant.parse(data.get("lockedHold").get("reviewDueAt").asText()))
                .isEqualTo(job.getFinishedAt().plus(ImportJob.HOLD_PROMISE));

        StatementPassword kept = passwordRepository.findByImportJobId(jobId).orElseThrow();
        assertThat(kept.isReviewOnly()).isTrue();
        assertThat(kept.getConsentVersion()).isEqualTo(StatementPasswordService.HELD_REVIEW_CONSENT_VERSION);
        assertThat(eventRepository.findByHeldStatementIdOrderByCreatedAtAsc(held.getId()))
                .anyMatch(e -> "PASSWORD_ADDED".equals(e.getEventType()) && e.getActorId() == null);
        assertThat(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(held.getId()))
                .anyMatch(a -> "TRUST_REVIEW_PASSWORD_ADDED".equals(a.getAction()));

        // The review can read it now.
        var rerun = heldStatementService.rerunParser(admin, held.getHeldId());
        assertThat(rerun.reasons()).noneMatch(reason -> reason.contains("fails to extract"));

        // The same password again changes nothing, the promise included.
        Instant addedAt = after.getPasswordAddedAt();
        ResponseEntity<String> again = addPassword(owner, jobId, PASSWORD);
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(again.getBody()).get("message").asText()).contains("already added");
        assertThat(holdOf(jobId).getPasswordAddedAt()).isEqualTo(addedAt);

        // The review ends: the password goes with it, and never reaches a statement.
        heldStatementService.approve(admin, held.getHeldId(), "Checked against the file", false);
        assertThat(passwordRepository.findByImportJobId(jobId)).as("deleted on approve").isEmpty();
    }

    @Test
    void aRejectedReviewDeletesItsPassword() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        UUID jobId = lockedHold(owner);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        heldStatementService.reject(admin, holdOf(jobId).getHeldId(), "Not a statement");
        assertThat(passwordRepository.findByImportJobId(jobId)).isEmpty();
        assertThat(holdOf(jobId).getRejectionCause()).as("an ordinary rejection").isNull();
        // Closed for another reason: no password can reopen it.
        ResponseEntity<String> r = addPassword(owner, jobId, PASSWORD);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void aWrongPasswordIsRefusedAndNothingIsKept() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        ResponseEntity<String> r = addPassword(owner, jobId, WRONG);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(code(r)).isEqualTo("IMPORT_009");
        assertThat(passwordRepository.findByImportJobId(jobId)).isEmpty();
        assertThat(holdOf(jobId).getPasswordAddedAt()).isNull();

        // Too long to be a statement password: refused the same way, without reaching the reader.
        assertThat(addPassword(owner, jobId, "x".repeat(129)).getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(addPassword(owner, jobId, "").getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
    }

    @Test
    void guessingIsBlockedPerStatement_andAWorkingPasswordIsNotCounted() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        // Default budget: 5 failed tries.
        for (int i = 0; i < 5; i++) {
            assertThat(addPassword(owner, jobId, WRONG + i).getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        }
        ResponseEntity<String> blocked = addPassword(owner, jobId, PASSWORD);
        assertThat(blocked.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(code(blocked)).isEqualTo("IMPORT_027");
        assertThat(passwordRepository.findByImportJobId(jobId)).as("not tried while blocked").isEmpty();

        // Working passwords are never counted: six in a row, past the budget, all answer.
        User other = user();
        UUID otherJob = lockedHold(other);
        for (int i = 0; i < 6; i++) {
            assertThat(addPassword(other, otherJob, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        }
    }

    @Test
    void anotherCustomersJobIsNotFound_andAnUnlockedHoldIsNotWaiting() throws Exception {
        User owner = user();
        User stranger = user();
        UUID jobId = lockedHold(owner);
        assertThat(addPassword(stranger, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(passwordRepository.findByImportJobId(jobId)).isEmpty();
        assertThat(addPassword(stranger, UUID.randomUUID(), PASSWORD).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        UUID openJob = held(owner, PdfFixtureBuilder.buildFuturePeriodLedgerSample(), null);
        assertThat(holdOf(openJob).wasLockedWithoutPasswordWhenHeld()).isFalse();
        assertThat(addPassword(owner, openJob, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(progress(owner, openJob).get("lockedHold").isNull()).as("nothing to show").isTrue();
    }

    @Test
    void cancellingAHoldThatWaitsForItsPassword_saysSo_notThatItIsCheckedByHand() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);

        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs/" + jobId + "/cancel", HttpMethod.POST,
                new HttpEntity<>(bearer(owner, MediaType.APPLICATION_JSON)), String.class);

        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        String message = mapper.readTree(r.getBody()).get("message").asText();
        assertThat(message).isEqualTo(ImportJobService.WAITING_FOR_PASSWORD_REASON);
        assertThat(message).doesNotContain("by hand").doesNotContain("48 hours");

        // Once the password is in, the hold is checked by hand like any other.
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        ResponseEntity<String> again = restTemplate.exchange("/api/v1/import/jobs/" + jobId + "/cancel",
                HttpMethod.POST, new HttpEntity<>(bearer(owner, MediaType.APPLICATION_JSON)), String.class);
        assertThat(mapper.readTree(again.getBody()).get("message").asText()).contains("by hand");
    }

    @Test
    void aClosedReviewWhoseStatementWasUploadedAgain_isNotOffered_andSaysSoInTheCustomersWords() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        heldStatementService.reject(user().getId(), held.getHeldId(), "No password",
                HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED);
        assertThat(progress(owner, jobId).get("lockedHold").get("canAddPassword").asBoolean())
                .as("closed for want of the password: it can still come").isTrue();

        // The customer uploads the same statement again another way; that upload is still running.
        ImportJob owning = jobRepository.findById(jobId).orElseThrow();
        jobRepository.save(new ImportJob(owner.getId(), "statement.pdf", owning.getContentHash(),
                owning.getObjectKey(), "PDF"));

        assertThat(progress(owner, jobId).get("lockedHold").get("canAddPassword").asBoolean())
                .as("not offered: the review would not reopen").isFalse();
        ResponseEntity<String> r = addPassword(owner, jobId, PASSWORD);
        assertThat(r.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        String message = mapper.readTree(r.getBody()).get("message").asText();
        assertThat(message).isEqualTo(HeldStatementService.UPLOADED_AGAIN_SINCE);
        assertThat(message).doesNotContain(held.getHeldId());
        assertThat(holdOf(jobId).getStatus()).isEqualTo(HeldStatement.Status.REJECTED);
        assertThat(passwordRepository.findByImportJobId(jobId)).as("nothing kept").isEmpty();
    }

    @Test
    void sevenDaysWithoutThePasswordClosesTheReview_andThePasswordAfterThatReopensIt() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        // Earlier than any other test's hold, so this one is in the run's batch.
        jdbc.update("UPDATE held_statements SET password_requested_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), held.getId());

        waitService.closeExpired(Instant.now());
        HeldStatement closed = holdOf(jobId);
        assertThat(closed.getStatus()).isEqualTo(HeldStatement.Status.REJECTED);
        assertThat(closed.getRejectionCause()).isEqualTo(HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED);
        assertThat(jobRepository.findById(jobId).orElseThrow().getStatus()).isEqualTo(ImportJob.Status.FAILED);
        assertThat(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(held.getId()))
                .anyMatch(a -> "TRUST_REVIEW_REJECTED".equals(a.getAction())
                        && "system".equals(a.getMetadata().get("actor"))
                        && "PASSWORD_NOT_PROVIDED".equals(a.getMetadata().get("cause")));
        JsonNode p = progress(owner, jobId);
        assertThat(p.get("lockedHold").get("canAddPassword").asBoolean()).as("it can still be added").isTrue();
        assertThat(p.get("lockedHold").get("passwordNeededBy").isNull()).isTrue();
        // Nobody opened it, so the customer is not told "we checked it and could not read it".
        assertThat(p.get("error").asText()).isEqualTo(HeldStatementService.CLOSED_FOR_WANT_OF_PASSWORD);
        assertThat(timeline(owner, jobId).get("resolutionMessage").asText())
                .isEqualTo(HeldStatementService.CLOSED_FOR_WANT_OF_PASSWORD);

        // The password arrives afterwards: the review opens again and its 48 hours start.
        ResponseEntity<String> r = addPassword(owner, jobId, PASSWORD);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(r.getBody()).get("message").asText()).contains("started again");
        HeldStatement reopened = holdOf(jobId);
        assertThat(reopened.getStatus()).isEqualTo(HeldStatement.Status.INVESTIGATING);
        assertThat(reopened.getRejectionCause()).isNull();
        assertThat(reopened.getPasswordAddedAt()).isNotNull();
        assertThat(jobRepository.findById(jobId).orElseThrow().getStatus())
                .isEqualTo(ImportJob.Status.HELD_FOR_TRUST_REVIEW);
        assertThat(jobRepository.findById(jobId).orElseThrow().getResolutionMessage())
                .as("the password came, so the closing reason is no longer true").isNull();

        // A "no" after that is news to the customer: it is sent, not swallowed by the first one's key.
        heldStatementService.reject(admin, held.getHeldId(), "Not a statement");
        assertThat(notificationRepository.findByNotificationKey("IMPORT_REJECTED_" + jobId + "_1:EMAIL")).isPresent();
        // An ordinary "no" keeps the curated reason for the code, not the password one.
        assertThat(progress(owner, jobId).get("error").asText())
                .isNotEqualTo(HeldStatementService.CLOSED_FOR_WANT_OF_PASSWORD);
    }

    @Test
    void theSameFileUploadedAgainWithItsPasswordReopensAReviewClosedForWantOfIt() throws Exception {
        User owner = user();
        byte[] locked = lockedFile();
        UUID jobId = held(owner, locked, PASSWORD);
        HeldStatement held = holdOf(jobId);
        jdbc.update("UPDATE held_statements SET password_requested_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), held.getId());
        waitService.closeExpired(Instant.now());
        assertThat(holdOf(jobId).getStatus()).isEqualTo(HeldStatement.Status.REJECTED);

        MultiValueMap<String, Object> body = upload(locked, PASSWORD);
        body.add("savePassword", "true");
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs", HttpMethod.POST,
                new HttpEntity<>(body, bearer(owner, MediaType.MULTIPART_FORM_DATA)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.ACCEPTED);
        assertThat(UUID.fromString(mapper.readTree(r.getBody()).get("data").get("jobId").asText()))
                .as("follows the closed job, not a new one failed the same way").isEqualTo(jobId);
        assertThat(holdOf(jobId).getStatus()).isEqualTo(HeldStatement.Status.INVESTIGATING);
        assertThat(heldStatementService.isLockedWithoutPassword(holdOf(jobId))).isFalse();
    }

    /** The phone's usual path: the same locked file uploaded directly, with its password, after a
     *  reviewer closed the check for want of it. It answers with the closed job -- not a new one
     *  failed the same way -- telling the customer why it closed and that the password can still be
     *  added there, which is where the phone offers the password they just typed. */
    @Test
    void theSameFileUploadedDirectlyAfterAPasswordClose_leadsBackToTheJobThatCanTakeIt() throws Exception {
        User owner = user();
        byte[] locked = lockedFile();
        UUID jobId = held(owner, locked, PASSWORD);
        heldStatementService.reject(user().getId(), holdOf(jobId).getHeldId(), "No password",
                HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED);

        assertThat(held(owner, locked, PASSWORD)).as("the closed job, not a new one").isEqualTo(jobId);
        assertThat(jobRepository.findAll()).filteredOn(j -> owner.getId().equals(j.getUserId())).hasSize(1);
        JsonNode p = progress(owner, jobId);
        assertThat(p.get("status").asText()).isEqualTo("FAILED");
        assertThat(p.get("error").asText()).isEqualTo(HeldStatementService.CLOSED_FOR_WANT_OF_PASSWORD);
        assertThat(p.get("lockedHold").get("canAddPassword").asBoolean()).isTrue();

        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(holdOf(jobId).getStatus()).isNotEqualTo(HeldStatement.Status.REJECTED);
        assertThat(progress(owner, jobId).get("error").isNull()).as("held again, so no failure reason").isTrue();
    }

    @Test
    void thePasswordWaitLeavesAHoldThatHasItsPassword() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        jdbc.update("UPDATE held_statements SET password_requested_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), held.getId());
        waitService.closeExpired(Instant.now());
        assertThat(holdOf(jobId).getStatus()).isNotEqualTo(HeldStatement.Status.REJECTED);

        // Nor can a reviewer reject it for a missing password.
        assertThatThrownBy(() -> heldStatementService.reject(user().getId(), held.getHeldId(), "No password",
                HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED))
                .isInstanceOf(ApiException.class).hasMessageContaining("has its password now");
    }

    @Test
    void aPasswordGivenThenRemovedInSettingsIsLeftToTheReviewer_notClosedByTheWait() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        statementPasswordService.removeAll(owner.getId());
        jdbc.update("UPDATE held_statements SET password_requested_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), held.getId());

        waitService.closeExpired(Instant.now());

        assertThat(holdOf(jobId).getStatus()).isNotEqualTo(HeldStatement.Status.REJECTED);
        JsonNode locked = progress(owner, jobId).get("lockedHold");
        assertThat(locked.get("lockedWithoutPassword").asBoolean()).as("locked again").isTrue();
        assertThat(locked.get("canAddPassword").asBoolean()).isTrue();
        assertThat(locked.get("passwordNeededBy").isNull()).as("no wait running").isTrue();
        // Added again: the promise keeps its first start, and the escalation looks at it again.
        jdbc.update("UPDATE import_jobs SET overdue_alerted_at = now() WHERE id = ?", jobId);
        Instant firstAdded = holdOf(jobId).getPasswordAddedAt();
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(holdOf(jobId).getPasswordAddedAt()).isEqualTo(firstAdded);
        assertThat(jobRepository.findById(jobId).orElseThrow().getOverdueAlertedAt()).isNull();
    }

    @Test
    void anUploadKeepingThePasswordAfterItWasAdded_changesNothingAndAlertsNobody() throws Exception {
        User owner = user();
        byte[] locked = lockedFile();
        UUID jobId = held(owner, locked, PASSWORD);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        Instant firstAdded = holdOf(jobId).getPasswordAddedAt();

        MultiValueMap<String, Object> body = upload(locked, PASSWORD);
        body.add("savePassword", "true");
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs", HttpMethod.POST,
                new HttpEntity<>(body, bearer(owner, MediaType.MULTIPART_FORM_DATA)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.ACCEPTED);

        assertThat(eventRepository.findByHeldStatementIdOrderByCreatedAtAsc(holdOf(jobId).getId()))
                .filteredOn(e -> "PASSWORD_ADDED".equals(e.getEventType())).hasSize(1);
        assertThat(holdOf(jobId).getPasswordAddedAt()).isEqualTo(firstAdded);
        // Kept now under the upload's own "Keep this password" consent, not for this review only.
        assertThat(passwordRepository.findByImportJobId(jobId).orElseThrow().isReviewOnly()).isFalse();
    }

    @Test
    void anUploadKeepingThePasswordAndAPasswordAddedAtOnceBothSucceed() throws Exception {
        // They take the customer's password lock and the review lock; in opposite orders they could
        // deadlock, and one of the two would fail.
        for (int round = 0; round < 3; round++) {
            User owner = user();
            byte[] locked = lockedFile();
            UUID jobId = held(owner, locked, PASSWORD);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            CountDownLatch go = new CountDownLatch(1);
            Future<HttpStatus> added = pool.submit(() -> {
                go.await();
                return (HttpStatus) addPassword(owner, jobId, PASSWORD).getStatusCode();
            });
            Future<HttpStatus> uploaded = pool.submit(() -> {
                MultiValueMap<String, Object> body = upload(locked, PASSWORD);
                body.add("savePassword", "true");
                go.await();
                return (HttpStatus) restTemplate.exchange("/api/v1/import/jobs", HttpMethod.POST,
                        new HttpEntity<>(body, bearer(owner, MediaType.MULTIPART_FORM_DATA)), String.class).getStatusCode();
            });
            go.countDown();
            assertThat(added.get(60, TimeUnit.SECONDS)).as("round " + round).isEqualTo(HttpStatus.OK);
            assertThat(uploaded.get(60, TimeUnit.SECONDS)).as("round " + round).isEqualTo(HttpStatus.ACCEPTED);
            pool.shutdown();
            assertThat(heldStatementService.isLockedWithoutPassword(holdOf(jobId))).isFalse();
            assertThat(eventRepository.findByHeldStatementIdOrderByCreatedAtAsc(holdOf(jobId).getId()))
                    .filteredOn(e -> "PASSWORD_ADDED".equals(e.getEventType())).hasSize(1);
        }
    }

    @Autowired private org.springframework.transaction.support.TransactionTemplate transactionTemplate;
    @Autowired private com.finora.imports.ImportSessionService importSessionService;

    @Test
    void aRejectionWaitingOnTheReviewLockDecidesOnWhatIsThereWhenItGetsIt() throws Exception {
        // The hold is read before the review lock is taken. Something committed while the rejection
        // waited for the lock -- here a change to the hold row -- must not make it fail on a stale
        // version; it reads the hold again under the lock.
        User owner = user();
        UUID admin = user().getId();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        UUID sessionId = jobRepository.findById(jobId).orElseThrow().getImportSessionId();
        CountDownLatch locked = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        Future<?> holder = pool.submit(() -> transactionTemplate.executeWithoutResult(status -> {
            importSessionService.lockForReview(sessionId);
            jdbc.update("UPDATE held_statements SET version = version + 1 WHERE id = ?", held.getId());
            locked.countDown();
            try { Thread.sleep(1500); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }));
        locked.await(30, TimeUnit.SECONDS);
        Future<Object> rejected = pool.submit(() -> {
            try { return heldStatementService.reject(admin, held.getHeldId(), "Not a statement"); }
            catch (RuntimeException e) { return e; }
        });
        holder.get(60, TimeUnit.SECONDS);
        Object outcome = rejected.get(60, TimeUnit.SECONDS);
        pool.shutdown();
        assertThat(outcome).as(String.valueOf(outcome)).isNotInstanceOf(RuntimeException.class);
        assertThat(holdOf(jobId).getStatus()).isEqualTo(HeldStatement.Status.REJECTED);
    }

    @Test
    void anUploadRidingALockedReviewIsOverdueByTheReviewsPromise_notItsOwnHoldTime() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        ImportJob owning = jobRepository.findById(jobId).orElseThrow();
        // A later upload of the same statement replayed onto the held session: no record of its own.
        ImportJob rider = new ImportJob(owner.getId(), "statement.pdf", owning.getContentHash(),
                owning.getObjectKey(), "PDF");
        rider.holdForTrustReview(owning.getImportSessionId(), null, Instant.now().minus(Duration.ofDays(5)));
        rider = jobRepository.save(rider);

        JsonNode waiting = progress(owner, rider.getId());
        assertThat(waiting.get("lockedHold").get("lockedWithoutPassword").asBoolean()).isTrue();
        assertThat(waiting.get("holdOverdue").asBoolean()).as("nothing is overdue while waiting").isFalse();

        // The password is added from the rider's own screen: it lands on the review.
        assertThat(addPassword(owner, rider.getId(), PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(passwordRepository.findByImportJobId(jobId)).as("kept on the review's job").isPresent();
        JsonNode after = progress(owner, rider.getId());
        assertThat(after.get("lockedHold").get("lockedWithoutPassword").asBoolean()).isFalse();
        assertThat(after.get("holdOverdue").asBoolean()).as("48 hours from the password, not 5 days ago").isFalse();
    }

    @Test
    void aPasswordAndARejectionAtOnce_neverLeaveAPasswordOnAClosedReview() throws Exception {
        for (int round = 0; round < 3; round++) {
            User owner = user();
            UUID admin = user().getId();
            UUID jobId = lockedHold(owner);
            String heldId = holdOf(jobId).getHeldId();
            ExecutorService pool = Executors.newFixedThreadPool(2);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<Object>> both = new ArrayList<>();
            List<Callable<Object>> calls = List.of(
                    () -> { go.await(); return addPassword(owner, jobId, PASSWORD).getStatusCode(); },
                    () -> { go.await();
                        try { return heldStatementService.reject(admin, heldId, "Race"); }
                        catch (RuntimeException e) { return e; } });
            for (Callable<Object> call : calls) both.add(pool.submit(call));
            go.countDown();
            for (Future<Object> f : both) f.get(60, TimeUnit.SECONDS);
            pool.shutdown();

            assertThat(holdOf(jobId).getStatus()).as("the rejection always lands").isEqualTo(HeldStatement.Status.REJECTED);
            assertThat(passwordRepository.findByImportJobId(jobId)).as("round " + round).isEmpty();
        }
    }

    @Test
    void twoAddsAtOnceKeepOnePassword_andStartThePromiseOnce() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch go = new CountDownLatch(1);
        List<Future<HttpStatus>> both = new ArrayList<>();
        for (int i = 0; i < 2; i++) {
            both.add(pool.submit(() -> { go.await(); return (HttpStatus) addPassword(owner, jobId, PASSWORD).getStatusCode(); }));
        }
        go.countDown();
        for (Future<HttpStatus> f : both) assertThat(f.get(60, TimeUnit.SECONDS)).isEqualTo(HttpStatus.OK);
        pool.shutdown();
        assertThat(passwordRepository.findAll()).filteredOn(p -> jobId.equals(p.getImportJobId())).hasSize(1);
        assertThat(eventRepository.findByHeldStatementIdOrderByCreatedAtAsc(holdOf(jobId).getId()))
                .filteredOn(e -> "PASSWORD_ADDED".equals(e.getEventType())).hasSize(1);
    }

    @Test
    void thePasswordNeverAppearsInLogsAuditOrHistory(CapturedOutput output) throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        ResponseEntity<String> wrong = addPassword(owner, jobId, WRONG);
        ResponseEntity<String> right = addPassword(owner, jobId, PASSWORD);
        assertThat(right.getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(wrong.getBody()).doesNotContain(WRONG);
        assertThat(right.getBody()).doesNotContain(PASSWORD);
        assertThat(output.getAll()).doesNotContain(PASSWORD).doesNotContain(WRONG);
        List<AuditLog> audit = new ArrayList<>(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(held.getId()));
        audit.addAll(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(jobId));
        assertThat(audit).isNotEmpty().allSatisfy(a -> assertThat(String.valueOf(a.getMetadata()))
                .doesNotContain(PASSWORD).doesNotContain(WRONG));
        assertThat(eventRepository.findByHeldStatementIdOrderByCreatedAtAsc(held.getId()))
                .allSatisfy(e -> assertThat(String.valueOf(e.getNotes())).doesNotContain(PASSWORD));
        assertThat(jdbc.queryForList("SELECT encrypted_password FROM statement_passwords WHERE import_job_id = ?",
                String.class, jobId)).allSatisfy(stored -> assertThat(stored).doesNotContain(PASSWORD));
    }

    // --- the emails and pushes that ask for the password (V381) -----------------------------------

    private List<com.finora.notification.domain.Notification> noticesOf(User owner) {
        return notificationRepository.findByUserIdOrderByCreatedAtDesc(owner.getId());
    }

    private static String key(String prefix, UUID jobId, int round, String channel) {
        return prefix + jobId + "_" + round + ":" + channel;
    }

    @Test
    void aLockedHoldIsNotToldThereIsNothingToDo_itIsAskedForThePassword_thirtyMinutesLater_withItsDeadline()
            throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);

        assertThat(notificationRepository.findByNotificationKey("IMPORT_HELD_" + jobId + ":EMAIL"))
                .as("no \"there's nothing you need to do\"").isEmpty();
        Instant asked = held.getPasswordRequestedAt();
        assertThat(asked).isNotNull();

        // Not before the 30 minutes: the phone may keep the password at the hold itself.
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, asked.plusSeconds(29 * 60)))
                .isFalse();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false,
                asked.plus(HeldStatementService.PASSWORD_NOTICE_DELAY))).isTrue();
        // Once per round, however often the job runs.
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, asked.plusSeconds(3600)))
                .isFalse();

        var email = notificationRepository.findByNotificationKey(key("IMPORT_PASSWORD_NEEDED_", jobId, 1, "EMAIL"))
                .orElseThrow();
        assertThat(email.getType()).isEqualTo(com.finora.notification.domain.NotificationType.IMPORT_STATEMENT_PASSWORD_NEEDED);
        assertThat(email.getTitle()).isEqualTo("Action needed on your statement");
        String deadline = email.getParams().get("deadline");
        assertThat(deadline).endsWith(" IST");
        String uploaded = java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy", java.util.Locale.ENGLISH)
                        .format(jobRepository.findById(jobId).orElseThrow().getCreatedAt()
                                .atZone(com.finora.util.UserZone.DEFAULT));
        assertThat(email.getMessage()).as("which statement, for a customer with more than one")
                .contains("The statement you uploaded on " + uploaded + " is password-protected");
        assertThat(email.getMessage()).contains("by " + deadline + ".")
                .contains("Never send it by email")
                .doesNotContain("{{").doesNotContain("http");
        var push = notificationRepository.findByNotificationKey(key("IMPORT_PASSWORD_NEEDED_", jobId, 1, "PUSH"))
                .orElseThrow();
        assertThat(push.getTitle() + " " + push.getMessage()).as("a lock screen never says password")
                .doesNotContainIgnoringCase("password");
    }

    @Test
    void theOneReminder_goesAfterTwoDays_onlyAfterTheNotice_andNeverOnceThePasswordIsThere() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        Instant asked = held.getPasswordRequestedAt();

        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true, asked.plus(Duration.ofDays(3))))
                .as("no reminder of a notice that never went").isFalse();
        heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, asked.plus(Duration.ofHours(1)));
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true,
                asked.plus(Duration.ofDays(2)).minusSeconds(1))).isFalse();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true,
                asked.plus(HeldStatementService.PASSWORD_REMINDER_AFTER))).isTrue();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true, asked.plus(Duration.ofDays(3))))
                .isFalse();
        assertThat(notificationRepository.findByNotificationKey(key("IMPORT_PASSWORD_REMINDER_", jobId, 1, "EMAIL")))
                .get().extracting(com.finora.notification.domain.Notification::getType)
                .isEqualTo(com.finora.notification.domain.NotificationType.IMPORT_STATEMENT_PASSWORD_REMINDER);

        // A second hold whose password arrives before its reminder: no reminder.
        User other = user();
        UUID otherJob = lockedHold(other);
        HeldStatement otherHeld = holdOf(otherJob);
        Instant otherAsked = otherHeld.getPasswordRequestedAt();
        heldStatementService.sendPasswordNoticeIfDue(otherHeld.getHeldId(), false, otherAsked.plus(Duration.ofHours(1)));
        assertThat(addPassword(other, otherJob, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(heldStatementService.sendPasswordNoticeIfDue(otherHeld.getHeldId(), true,
                otherAsked.plus(Duration.ofDays(2)))).isFalse();
        assertThat(noticesOf(other)).extracting(com.finora.notification.domain.Notification::getType)
                .doesNotContain(com.finora.notification.domain.NotificationType.IMPORT_STATEMENT_PASSWORD_REMINDER);
    }

    @Test
    void noNoticeOnceTheSevenDaysAreUp_closingIsWhatIsLeft() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        Instant end = held.getPasswordRequestedAt().plus(HeldStatementService.PASSWORD_WAIT);

        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, end)).isFalse();
        assertThat(noticesOf(owner)).isEmpty();
    }

    @Test
    void closingForWantOfThePassword_sendsItsOwnNotice_notTheCouldNotReadItRejection() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);

        heldStatementService.reject(null, held.getHeldId(), LockedHoldPasswordWaitService.REASON,
                HeldStatement.RejectionCause.PASSWORD_NOT_PROVIDED);

        var email = notificationRepository.findByNotificationKey("IMPORT_CLOSED_NO_PASSWORD_" + jobId + ":EMAIL")
                .orElseThrow();
        assertThat(email.getTitle()).isEqualTo("We closed the check on your statement");
        assertThat(email.getMessage()).doesNotContain("read correctly");
        assertThat(notificationRepository.findByNotificationKey("IMPORT_REJECTED_" + jobId + ":EMAIL")).isEmpty();
    }

    @Test
    void aHoldOpenedBeforeCustomersWereAsked_isAskedOnce_andItsSevenDaysStartThen() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        jdbc.update("UPDATE held_statements SET password_requested_at = NULL WHERE id = ?", held.getId());
        // The database keeps microseconds and rounds; Linux clocks give nanoseconds. A time with
        // nanoseconds could round up and never equal its truncation, so start from microseconds.
        Instant now = Instant.now().plusSeconds(5).truncatedTo(java.time.temporal.ChronoUnit.MICROS);

        assertThat(heldStatementService.askForPasswordIfNotAsked(held.getHeldId(), now)).isTrue();
        assertThat(holdOf(jobId).getPasswordRequestedAt()).isEqualTo(now.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(heldStatementService.askForPasswordIfNotAsked(held.getHeldId(), now.plusSeconds(60))).isFalse();
        assertThat(holdOf(jobId).getPasswordRequestedAt()).isEqualTo(now.truncatedTo(java.time.temporal.ChronoUnit.MICROS));

        // One with its password is not asked.
        User other = user();
        UUID otherJob = lockedHold(other);
        assertThat(addPassword(other, otherJob, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        jdbc.update("UPDATE held_statements SET password_requested_at = NULL WHERE id = ?", holdOf(otherJob).getId());
        assertThat(heldStatementService.askForPasswordIfNotAsked(holdOf(otherJob).getHeldId(), now)).isFalse();
    }

    @Test
    void aLongGapInSavingPasswords_givesAFreshSevenDays_andANewRoundWithItsOwnNotice() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        Instant asked = held.getPasswordRequestedAt();
        heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, asked.plus(Duration.ofHours(1)));
        heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true, asked.plus(Duration.ofDays(2)));

        Instant gapStart = asked.plus(Duration.ofDays(3));
        Instant back = gapStart.plus(Duration.ofHours(24)); // exactly the owner's 24 hours
        assertThat(heldStatementService.giveBackSavingGap(held.getHeldId(), gapStart, back)).isTrue();

        HeldStatement restarted = holdOf(jobId);
        assertThat(restarted.getPasswordRequestedAt()).isEqualTo(back.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(restarted.getPasswordAskRound()).isEqualTo(2);
        assertThat(restarted.getPasswordRequestSentAt()).isNull();
        assertThat(restarted.getPasswordReminderSentAt()).isNull();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false,
                back.plus(HeldStatementService.PASSWORD_NOTICE_DELAY))).isTrue();
        var resumed = notificationRepository.findByNotificationKey(key("IMPORT_PASSWORD_NEEDED_", jobId, 2, "EMAIL"))
                .orElseThrow();
        assertThat(resumed.getType()).isEqualTo(com.finora.notification.domain.NotificationType.IMPORT_STATEMENT_PASSWORD_RESUMED);
        assertThat(resumed.getParams().get("deadline"))
                .isEqualTo(com.finora.service.StatementStatusNotifier.deadline(back.plus(Duration.ofDays(7))));
    }

    @Test
    void aShortGap_givesBackOnlyTheTimeItCost_fromWhenTheHoldWasAskedIfThatWasLater() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        Instant asked = held.getPasswordRequestedAt();

        // The gap began before the hold was asked: only the time since the ask is given back.
        Instant back = asked.plus(Duration.ofHours(5));
        assertThat(heldStatementService.giveBackSavingGap(held.getHeldId(), asked.minus(Duration.ofHours(10)), back))
                .isTrue();
        HeldStatement moved = holdOf(jobId);
        assertThat(moved.getPasswordRequestedAt())
                .isEqualTo(asked.plus(Duration.ofHours(5)).truncatedTo(java.time.temporal.ChronoUnit.MICROS));
        assertThat(moved.getPasswordAskRound()).isEqualTo(1);

        // One second short of 24 hours is still a short gap: time back, not a fresh 7 days.
        User third = user();
        UUID thirdJob = lockedHold(third);
        HeldStatement thirdHeld = holdOf(thirdJob);
        Instant thirdAsked = thirdHeld.getPasswordRequestedAt();
        heldStatementService.sendPasswordNoticeIfDue(thirdHeld.getHeldId(), false, thirdAsked.plus(Duration.ofHours(1)));
        Instant thirdGap = thirdAsked.plus(Duration.ofHours(2));
        heldStatementService.giveBackSavingGap(thirdHeld.getHeldId(), thirdGap,
                thirdGap.plus(Duration.ofHours(24)).minusSeconds(1));
        assertThat(holdOf(thirdJob).getPasswordAskRound()).isEqualTo(1);
        assertThat(holdOf(thirdJob).getPasswordRequestSentAt()).as("its notice is not sent again").isNotNull();

        // A hold that has its password is given nothing.
        User other = user();
        UUID otherJob = lockedHold(other);
        assertThat(addPassword(other, otherJob, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        Instant otherAsked = holdOf(otherJob).getPasswordRequestedAt();
        assertThat(heldStatementService.giveBackSavingGap(holdOf(otherJob).getHeldId(), otherAsked, otherAsked.plusSeconds(60)))
                .isFalse();
    }

    @Test
    void whileAGapHasNotBeenGivenBack_theSevenDayCloseClosesNothing() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        jdbc.update("UPDATE held_statements SET password_requested_at = ? WHERE id = ?",
                Timestamp.from(Instant.parse("2001-01-01T00:00:00Z")), held.getId());
        Instant gap = Instant.parse("2026-12-01T00:00:00Z");
        try {
            waitState.savingSeenOff(gap);
            waitState.savingSeenOff(gap.plusSeconds(3600));
            assertThat(waitState.savingOffSince()).as("the gap began when it was first seen").isEqualTo(gap);

            assertThat(waitService.closeExpired(Instant.now())).isZero();
            assertThat(holdOf(jobId).getStatus()).isNotEqualTo(HeldStatement.Status.REJECTED);

            waitState.gapGivenBack(gap.plusSeconds(1));
            assertThat(waitState.savingOffSince()).as("a later gap's clear leaves this one").isEqualTo(gap);
        } finally {
            waitState.gapGivenBack(gap);
        }
        assertThat(waitState.savingOffSince()).isNull();
        waitService.closeExpired(Instant.now());
        assertThat(holdOf(jobId).getStatus()).isEqualTo(HeldStatement.Status.REJECTED);
    }

    @Test
    void aNoticeThatWentLate_isNotFollowedByItsReminderWithinADay() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        Instant asked = held.getPasswordRequestedAt();
        // The job was down: the notice goes at 2 days and 1 hour, when the reminder is already due.
        Instant late = asked.plus(Duration.ofDays(2)).plus(Duration.ofHours(1));
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, late)).isTrue();

        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true, late.plusSeconds(300)))
                .isFalse();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true,
                late.plus(Duration.ofDays(1)).minusSeconds(1))).isFalse();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), true, late.plus(Duration.ofDays(1))))
                .isTrue();
    }

    @Test
    void addingThePassword_tellsTheCustomerItIsBeingChecked_once() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        assertThat(notificationRepository.findByNotificationKey("IMPORT_HELD_" + jobId + ":EMAIL")).isEmpty();

        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);

        assertThat(notificationRepository.findByNotificationKey("IMPORT_HELD_" + jobId + ":EMAIL")).isPresent();
        assertThat(noticesOf(owner)).filteredOn(n -> n.getType()
                        == com.finora.notification.domain.NotificationType.IMPORT_STATEMENT_HELD)
                .as("one email and one push").hasSize(2);
    }

    @Test
    void aPasswordAddedThenRemovedInSettings_isNotAskedForAgain() throws Exception {
        User owner = user();
        UUID jobId = lockedHold(owner);
        HeldStatement held = holdOf(jobId);
        assertThat(addPassword(owner, jobId, PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);
        jdbc.update("DELETE FROM statement_passwords WHERE import_job_id = ?", jobId);
        assertThat(heldStatementService.isLockedWithoutPassword(holdOf(jobId))).as("locked again").isTrue();

        Instant asked = held.getPasswordRequestedAt();
        assertThat(heldStatementService.sendPasswordNoticeIfDue(held.getHeldId(), false, asked.plus(Duration.ofHours(1))))
                .isFalse();
        assertThat(heldStatementService.giveBackSavingGap(held.getHeldId(), asked, asked.plus(Duration.ofDays(2))))
                .isFalse();
    }
}
