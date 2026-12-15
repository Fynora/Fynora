package com.finora.imports.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.HeldStatement;
import com.finora.entity.ImportJob;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.passwords.StatementPasswordService;
import com.finora.imports.pdf.StatementPdfChecks;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.repository.HeldStatementRepository;
import com.finora.repository.ImportJobRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.service.HeldStatementService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.TestPropertySource;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * A locked PDF held on the synchronous stage endpoint, whose password was not kept, and the same
 * file queued afterwards with its password kept. The queued upload follows the held job and saves
 * the password on it ({@code ImportJobService.accept}); the review must then be able to use it --
 * re-run, original view and blanked copy -- instead of refusing on the flag the hold was created
 * with. Removing the password in Settings locks the review again. Synthetic fixtures only.
 */
@TestPropertySource(properties = {
        "app.statement-storage.provider=filesystem",
        "app.statement-storage.filesystem.root=${java.io.tmpdir}/finora-it-statement-storage",
        "app.import.queue.enabled=false",
        "app.statement-passwords.save.enabled=true",
        "app.rate-limit.import-stage.max=10000"
})
class LockedHoldPasswordKeptLaterIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "SYNTH-KEPT-LATER";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private ImportJobRepository jobRepository;
    @Autowired private HeldStatementRepository heldStatementRepository;
    @Autowired private HeldStatementService heldStatementService;
    @Autowired private StatementPasswordService statementPasswordService;
    @Autowired private StatementPdfChecks pdf;
    private final ObjectMapper mapper = new ObjectMapper();

    private User user() {
        User user = new User();
        user.setEmail("locked-hold-kept-later-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Locked Hold Kept Later IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearer(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(com.finora.testsupport.TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        return headers;
    }

    private static MultiValueMap<String, Object> body(byte[] content, String password) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(content) {
            @Override public String getFilename() { return "statement.pdf"; }
        });
        body.add("password", password);
        return body;
    }

    /** The direct path with the password sent once and not kept: the default on both apps. */
    private UUID heldDirectly(User owner, byte[] locked) throws Exception {
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/pdf/stage", HttpMethod.POST,
                new HttpEntity<>(body(locked, PASSWORD), bearer(owner)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode held = mapper.readTree(r.getBody()).get("data").get("heldForReviewJobId");
        assertThat(held).as("the statement is held").isNotNull();
        return UUID.fromString(held.asText());
    }

    /** The same file through the queue, its password kept. Returns the job id the server answered. */
    private UUID queuedKeepingPassword(User owner, byte[] locked) throws Exception {
        MultiValueMap<String, Object> body = body(locked, PASSWORD);
        body.add("savePassword", "true");
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs", HttpMethod.POST,
                new HttpEntity<>(body, bearer(owner)), String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.ACCEPTED);
        return UUID.fromString(mapper.readTree(r.getBody()).get("data").get("jobId").asText());
    }

    private HeldStatement holdOf(UUID jobId) {
        ImportJob job = jobRepository.findById(jobId).orElseThrow();
        return heldStatementRepository.findById(job.getHeldStatementId()).orElseThrow();
    }

    @Test
    void aPasswordKeptAfterTheHoldOpensTheReview_andRemovingItLocksItAgain() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        byte[] locked = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildFuturePeriodLedgerSample(), PASSWORD);

        UUID heldJobId = heldDirectly(owner, locked);
        HeldStatement held = holdOf(heldJobId);
        assertThat(held.wasLockedWithoutPasswordWhenHeld()).as("created locked").isTrue();
        assertThatThrownBy(() -> heldStatementService.rerunParser(admin, held.getHeldId()))
                .isInstanceOf(ApiException.class).hasMessageContaining("password was not kept");
        assertThat(heldStatementService.detail(held.getHeldId()).summary().lockedWithoutPassword())
                .as("admin hides re-run and the original").isTrue();

        // The customer queues the same file, this time keeping the password: it follows the hold.
        assertThat(queuedKeepingPassword(owner, locked)).isEqualTo(heldJobId);
        assertThat(statementPasswordService.hasJobPassword(heldJobId)).as("kept on the held job").isTrue();
        assertThat(heldStatementService.detail(held.getHeldId()).summary().lockedWithoutPassword())
                .as("admin offers re-run and the original").isFalse();
        assertThat(holdOf(heldJobId).wasLockedWithoutPasswordWhenHeld()).as("the history is kept").isTrue();
        // The hourly clean-up keeps a held job's password: the review does not lock itself again.
        statementPasswordService.sweepUnusablePasswords();
        assertThat(heldStatementService.isLockedWithoutPassword(holdOf(heldJobId))).as("after the sweep").isFalse();

        // Re-run reads the statement with it: the hold stands for its own reason, not a read failure.
        var rerun = heldStatementService.rerunParser(admin, held.getHeldId());
        assertThat(rerun.stillHeld()).isTrue();
        assertThat(rerun.reasons()).noneMatch(reason -> reason.contains("fails to extract"));
        assertThat(rerun.summary().lockedWithoutPassword()).isFalse();

        // The original opens, unlocked in memory.
        var original = heldStatementService.contentForOriginalView(admin, held.getHeldId(),
                "Checking the unread line on page 1");
        assertThat(pdf.needsPassword(original.content())).as("the view is unlocked").isFalse();

        // So does the blanked copy's source.
        var forCopy = heldStatementService.contentForBlankedCopy(admin, held.getHeldId());
        assertThat(pdf.needsPassword(forCopy.content())).as("the copy's source is unlocked").isFalse();

        // Settings -> remove all saved passwords: the review is locked again.
        statementPasswordService.removeAll(owner.getId());
        assertThat(heldStatementService.detail(held.getHeldId()).summary().lockedWithoutPassword()).isTrue();
        assertThatThrownBy(() -> heldStatementService.rerunParser(admin, held.getHeldId()))
                .isInstanceOf(ApiException.class).hasMessageContaining("password was not kept");
        assertThatThrownBy(() -> heldStatementService.contentForOriginalView(admin, held.getHeldId(),
                "Checking the unread line on page 1"))
                .isInstanceOf(ApiException.class).hasMessageContaining("password was not kept");
        assertThatThrownBy(() -> heldStatementService.contentForBlankedCopy(admin, held.getHeldId()))
                .isInstanceOf(ApiException.class).hasMessageContaining("password was not kept");
    }

    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;

    /**
     * Customers are not asked for the password here ({@code app.locked-hold.ask-customer.enabled}
     * off, as in production until the screens and emails ship): a locked hold must behave exactly
     * as before -- no waiting state on the screen, overdue after 48 hours from the hold, and
     * escalated -- or it would sit silently with nobody asked.
     */
    @Test
    void untilCustomersAreAskedALockedHoldIsOverdueAndEscalatedAsBefore() throws Exception {
        User owner = user();
        byte[] locked = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildFuturePeriodLedgerSample(), PASSWORD);
        UUID jobId = heldDirectly(owner, locked);
        assertThat(heldStatementService.asksCustomerForPassword()).isFalse();
        // Nobody asked, so no 7-day wait is running: switching asking on later cannot close it at once.
        assertThat(holdOf(jobId).getPasswordRequestedAt()).isNull();
        jdbc.update("UPDATE import_jobs SET finished_at = ? WHERE id = ?",
                java.sql.Timestamp.from(java.time.Instant.parse("2001-01-01T00:00:00Z")), jobId);

        HttpHeaders headers = bearer(owner);
        headers.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs/" + jobId, HttpMethod.GET,
                new HttpEntity<>(headers), String.class);
        JsonNode p = mapper.readTree(r.getBody()).get("data");
        assertThat(p.get("holdOverdue").asBoolean()).as("overdue as before").isTrue();
        assertThat(p.get("lockedHold").isNull()).as("no waiting state shown").isTrue();
        assertThat(heldStatementService.isWaitingForPassword(jobRepository.findById(jobId).orElseThrow())).isFalse();
    }

    @Test
    void aKeptPasswordThatDoesNotOpenTheFileIsReportedAsSuch_notAsAMissingPassword() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        byte[] locked = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildFuturePeriodLedgerSample(), PASSWORD);
        UUID heldJobId = heldDirectly(owner, locked);
        HeldStatement held = holdOf(heldJobId);

        // A kept password that is not this file's (the endpoints check it; written directly here).
        statementPasswordService.saveForJob(owner.getId(), heldJobId, "SYNTH-NOT-THIS-ONE");

        // The review is no longer refused as "never kept": each use tries the password and says
        // what happened.
        assertThatThrownBy(() -> heldStatementService.contentForOriginalView(admin, held.getHeldId(),
                "Checking the unread line on page 1"))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("saved password did not open")
                .hasMessageNotContaining("was not kept");
        assertThatThrownBy(() -> heldStatementService.contentForBlankedCopy(admin, held.getHeldId()))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("saved password did not open");
        var rerun = heldStatementService.rerunParser(admin, held.getHeldId());
        assertThat(rerun.stillHeld()).isTrue();
        assertThat(rerun.reasons()).anyMatch(reason -> reason.contains("fails to extract"));
    }

    @Test
    void anUnlockedHoldIsNeverReportedLocked() throws Exception {
        User owner = user();
        UUID admin = user().getId();
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/pdf/stage", HttpMethod.POST,
                new HttpEntity<>(unlockedBody(PdfFixtureBuilder.buildFuturePeriodLedgerSample()), bearer(owner)),
                String.class);
        assertThat(r.getStatusCode()).as(r.getBody()).isEqualTo(HttpStatus.OK);
        UUID heldJobId = UUID.fromString(mapper.readTree(r.getBody()).get("data").get("heldForReviewJobId").asText());
        HeldStatement held = holdOf(heldJobId);

        assertThat(held.wasLockedWithoutPasswordWhenHeld()).isFalse();
        assertThat(heldStatementService.isLockedWithoutPassword(held)).isFalse();
        assertThat(heldStatementService.detail(held.getHeldId()).summary().lockedWithoutPassword()).isFalse();
        assertThat(heldStatementService.rerunParser(admin, held.getHeldId()).stillHeld()).isTrue();
    }

    private static MultiValueMap<String, Object> unlockedBody(byte[] content) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(content) {
            @Override public String getFilename() { return "statement.pdf"; }
        });
        return body;
    }
}
