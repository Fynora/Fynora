package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.DetectedAccountInfo;
import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.entity.ImportSession;
import com.finora.entity.User;
import com.finora.imports.ImportSessionService;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * GET /import/sessions -- "your unfinished imports" (ADR-0002). Reproduces and pins the bug this
 * class exists to prevent regressing: {@code ImportController.toSummary} calls
 * {@code ImportSessionService.readStagedRows}, which only a SINGLE_ACCOUNT session supports. Before
 * {@code ImportSessionService.listResumableSessions} existed, this endpoint fed EVERY active
 * session (both kinds) straight into {@code toSummary}, so a user with even one staged
 * MULTI_ACCOUNT PDF session (see {@code ImportController.stagePdf}'s own doc comment) got an
 * exception for their entire response -- not just that one session.
 *
 * <p>Sessions are created directly via {@link ImportSessionService#createSession}/
 * {@link ImportSessionService#createMultiSection} rather than through the real stage endpoints --
 * same shortcut {@code ExpiredSessionCleanupBoundaryIT} takes -- since what this class needs is a
 * session of a given kind sitting in the STAGED state, not PDF parsing itself.
 */
class ImportControllerSessionsIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private ImportSessionService importSessionService;
    private final ObjectMapper mapper = new ObjectMapper();

    private User createUser() {
        User user = new User();
        user.setEmail("import-sessions-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Import Sessions IT Test User");
        user.setRole("USER");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        return headers;
    }

    private ResponseEntity<String> listSessions(User user) {
        return restTemplate.exchange("/api/v1/import/sessions", HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);
    }

    private StagedRow sampleRow() {
        return new StagedRow(LocalDate.of(2026, 7, 1), "Coffee Shop", new BigDecimal("150.00"),
                "EXPENSE", "Food & Dining", "rule", null, false, null, null);
    }

    private DetectedAccountInfo sampleDetected() {
        return new DetectedAccountInfo("Test Bank", "SAVINGS", new BigDecimal("1000"), new BigDecimal("900"),
                LocalDate.of(2026, 7, 1), LocalDate.of(2026, 7, 31), null, null, null, null, null, null, null, null,
                "SAVINGS", 0.85, false, List.of(), null,
                null, null, null, null, null, null, null);
    }

    private void stageSingleAccountSession(User user, String fileName) {
        importSessionService.createSession(user.getId(), fileName,
                "Date,Description,Amount\n2026-07-01,COFFEE,150.00\n".getBytes(StandardCharsets.UTF_8),
                List.of(sampleRow()), sampleDetected());
    }

    private VerificationReport sampleVerification() {
        return new VerificationReport(List.of(
                new VerificationFinding("BALANCE_CHAIN", "VERIFIED", java.util.Map.of("rowsChecked", 1))));
    }

    /** Same session shape as {@code stageSingleAccountSession}, plus a computed verification
     *  report -- what {@code PreviewGenerator}/{@code PdfPreviewGenerator} attach at real staging
     *  time (synchronous stage endpoints and, via {@code ImportService}, the async job queue
     *  alike). Returns the session id so the test can resume it via GET /import/sessions/{id}. */
    private UUID stageSingleAccountSessionWithVerification(User user, String fileName) {
        ImportSession session = importSessionService.createSession(user.getId(), fileName,
                "Date,Description,Amount\n2026-07-01,COFFEE,150.00\n".getBytes(StandardCharsets.UTF_8),
                List.of(sampleRow()), sampleDetected(), null, null, null, null, sampleVerification());
        return session.getId();
    }

    private ResponseEntity<String> getSession(User user, UUID sessionId) {
        return restTemplate.exchange("/api/v1/import/sessions/" + sessionId, HttpMethod.GET,
                new HttpEntity<>(bearerFor(user)), String.class);
    }

    private void stageMultiAccountSession(User user, String fileName) {
        var section = new StagedAccountSection(sampleDetected(), List.of(sampleRow()), 1, 0, List.of());
        importSessionService.createMultiSection(user.getId(), fileName,
                "composite pdf bytes".getBytes(StandardCharsets.UTF_8), List.of(section));
    }

    @Test
    void aStagedSingleAccountSession_isReturned() throws Exception {
        User user = createUser();
        stageSingleAccountSession(user, "single-account.csv");

        ResponseEntity<String> response = listSessions(user);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode sessions = mapper.readTree(response.getBody()).get("data");
        assertThat(sessions).hasSize(1);
        assertThat(sessions.get(0).get("fileName").asText()).isEqualTo("single-account.csv");
        assertThat(sessions.get(0).get("rowCount").asInt()).isEqualTo(1);
    }

    /** The regression test. Before {@code listResumableSessions}, this request threw and the user
     *  saw none of their resumable imports -- not just a list missing the multi-account one. */
    @Test
    void aStagedMultiAccountSession_doesNotBreakTheList_andIsExcludedFromIt() throws Exception {
        User user = createUser();
        stageMultiAccountSession(user, "composite-statement.pdf");

        ResponseEntity<String> response = listSessions(user);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode sessions = mapper.readTree(response.getBody()).get("data");
        assertThat(sessions).isEmpty();
    }

    @Test
    void aUserWithBothKinds_seesOnlyTheSingleAccountSessionInTheList() throws Exception {
        User user = createUser();
        stageSingleAccountSession(user, "resumable.csv");
        stageMultiAccountSession(user, "not-yet-resumable.pdf");

        ResponseEntity<String> response = listSessions(user);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode sessions = mapper.readTree(response.getBody()).get("data");
        assertThat(sessions).hasSize(1);
        assertThat(sessions.get(0).get("fileName").asText()).isEqualTo("resumable.csv");
    }

    @Test
    void anotherUsersSessions_areNeverReturned() throws Exception {
        User owner = createUser();
        User bystander = createUser();
        stageSingleAccountSession(owner, "someone-elses-statement.csv");

        ResponseEntity<String> response = listSessions(bystander);

        assertThat(response.getBody()).doesNotContain("someone-elses-statement.csv");
    }

    /**
     * The import-verification framework gap: GET /import/sessions/{id} always returned
     * verification=null, because {@code createSession} never persisted the report
     * PreviewGenerator/PdfPreviewGenerator had already computed at staging time -- so resuming an
     * unfinished import (the "Continue a previous import" action on web and mobile) silently lost
     * it. The async job queue's completion path resolves review through this same endpoint, so
     * this also covers that consumer -- both read the session back through
     * {@code ImportSessionService.readVerification}, exercised here against a real Postgres row,
     * not a mock.
     */
    @Test
    void aResumedSession_carriesTheVerificationReportThatWasComputedAtStagingTime() throws Exception {
        User user = createUser();
        UUID sessionId = stageSingleAccountSessionWithVerification(user, "verified.csv");

        ResponseEntity<String> response = getSession(user, sessionId);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode staging = mapper.readTree(response.getBody()).get("data").get("staging");
        JsonNode verification = staging.get("verification");
        assertThat(verification.isNull()).as("verification must not be null on resume").isFalse();
        assertThat(verification.get("findings").get(0).get("rule").asText()).isEqualTo("BALANCE_CHAIN");
        assertThat(verification.get("findings").get(0).get("outcome").asText()).isEqualTo("VERIFIED");
    }

    /** "Not checked" must round-trip as a null field, not a 500 -- most real sessions still predate
     *  this column, or genuinely had nothing to verify against. */
    @Test
    void aResumedSession_withNoVerificationComputed_returnsNullRatherThanFailing() throws Exception {
        User user = createUser();
        stageSingleAccountSession(user, "unverified.csv");
        UUID sessionId = UUID.fromString(mapper.readTree(listSessions(user).getBody())
                .get("data").get(0).get("id").asText());

        ResponseEntity<String> response = getSession(user, sessionId);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode verification = mapper.readTree(response.getBody()).get("data").get("staging").get("verification");
        assertThat(verification.isNull()).isTrue();
    }

    @Test
    void unauthenticatedRequest_isRejected() {
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/import/sessions", HttpMethod.GET, HttpEntity.EMPTY, String.class);

        assertThat(response.getStatusCode()).isIn(HttpStatus.UNAUTHORIZED, HttpStatus.FORBIDDEN);
    }

    // --- what an unfinished import says about itself (design 2026-12-27, section 8.2) ---

    @Autowired private com.finora.imports.ImportAnswersService importAnswersService;
    @Autowired private com.finora.service.SubscriptionService subscriptionService;
    @Autowired private com.finora.repository.ImportSessionRepository importSessionRepository;

    private static DetectedAccountInfo detectedAt(String bankId, LocalDate from, LocalDate to) {
        var bank = com.finora.accounts.AccountDto.BankDto.from(com.finora.util.BankRegistry.get(bankId));
        return new DetectedAccountInfo("Test Bank", "SAVINGS", null, null, from, to, null, null, null, null, null,
                null, null, bank, "SAVINGS", 0.85, false, List.of(), null, null, null, null, null, null, null, null);
    }

    private static StagedRow possibleDuplicate(LocalDate day, String description) {
        return new StagedRow(day, description, new BigDecimal("100.00"), "EXPENSE", "Other", "default", null, true,
                null, null, new com.finora.dto.ImportDto.DuplicateMatch(UUID.randomUUID(), UUID.randomUUID(), day,
                        description, new BigDecimal("100.00"), "EXPENSE", null, 1, "EXACT", "Same date and amount"));
    }

    private static com.finora.dto.ReviewAnswersDto.SectionAnswers answered(int... positions) {
        return new com.finora.dto.ReviewAnswersDto.SectionAnswers(java.util.Arrays.stream(positions)
                .mapToObj(i -> new com.finora.dto.ReviewAnswersDto.RowAnswer(i, null, "skip", null)).toList(),
                "new", null, null, null, null, false);
    }

    private void save(User user, UUID sessionId, boolean latestMonthOnly,
                      com.finora.dto.ReviewAnswersDto.SectionAnswers... sections) {
        importAnswersService.save(user.getId(), sessionId, new com.finora.dto.ReviewAnswersDto.ReviewAnswers(
                0, latestMonthOnly, false, List.of(sections)));
    }

    private JsonNode onlyListed(User user) throws Exception {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/import/sessions?includeMultiAccount=true",
                HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode sessions = mapper.readTree(response.getBody()).get("data");
        assertThat(sessions).hasSize(1);
        return sessions.get(0);
    }

    @Test
    void theListNamesTheBankTheDatesAndTheQuestionsLeft() throws Exception {
        User user = createUser();
        LocalDate day = LocalDate.of(2026, 11, 14);
        UUID id = importSessionService.createSession(user.getId(), "nov.pdf", "nov".getBytes(StandardCharsets.UTF_8),
                List.of(possibleDuplicate(day, "A"), sampleRow(), possibleDuplicate(day, "B"), possibleDuplicate(day, "C")),
                detectedAt("HDFC", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30))).getId();
        assertThat(onlyListed(user).get("openQuestions").asInt()).isEqualTo(3);

        save(user, id, false, answered(2));

        JsonNode listed = onlyListed(user);
        assertThat(listed.get("bankName").asText()).isEqualTo("HDFC Bank");
        assertThat(listed.get("accountType").asText()).isEqualTo("SAVINGS");
        assertThat(listed.get("periodStart").asText()).isEqualTo("2026-11-01");
        assertThat(listed.get("periodEnd").asText()).isEqualTo("2026-11-30");
        assertThat(listed.get("rowCount").asInt()).isEqualTo(4);
        assertThat(listed.get("openQuestions").asInt()).isEqualTo(2);
    }

    @Test
    void anUnknownBankIsNotNamed() throws Exception {
        User user = createUser();
        importSessionService.createSession(user.getId(), "x.csv", "x".getBytes(StandardCharsets.UTF_8),
                List.of(sampleRow()), detectedAt("OTHER", null, null));

        JsonNode listed = onlyListed(user);

        assertThat(listed.get("bankName").isNull()).isTrue();
        assertThat(listed.get("periodEnd").isNull()).isTrue();
    }

    /** An import can be stored with no detected account at all; the list must still open. */
    @Test
    void anImportWithNoDetectedAccountIsStillListed() throws Exception {
        User user = createUser();
        importSessionService.createSession(user.getId(), "x.csv", "x".getBytes(StandardCharsets.UTF_8),
                List.of(sampleRow()), null);

        assertThat(onlyListed(user).get("bankName").isNull()).isTrue();
    }

    @Test
    void severalAccountsCountAllTheirQuestionsAndNameNoSingleBankWhenTheyDiffer() throws Exception {
        User user = createUser();
        LocalDate day = LocalDate.of(2026, 11, 14);
        UUID id = importSessionService.createMultiSection(user.getId(), "two.pdf", "two".getBytes(StandardCharsets.UTF_8),
                List.of(new StagedAccountSection(detectedAt("HDFC", LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30)),
                                List.of(possibleDuplicate(day, "A"), possibleDuplicate(day, "B")), 2, 2, List.of()),
                        new StagedAccountSection(detectedAt("ICICI", LocalDate.of(2026, 10, 20), LocalDate.of(2026, 11, 19)),
                                List.of(possibleDuplicate(day, "C")), 1, 1, List.of()))).getId();
        save(user, id, false, answered(1), answered());

        JsonNode listed = onlyListed(user);

        assertThat(listed.get("openQuestions").asInt()).isEqualTo(2);
        assertThat(listed.get("bankName").isNull()).isTrue();
        assertThat(listed.get("periodStart").asText()).isEqualTo("2026-10-20");
        assertThat(listed.get("periodEnd").asText()).isEqualTo("2026-11-30");
    }

    @Test
    void onlyTheLatestMonthCountsOnlyThatMonthsQuestions() throws Exception {
        User user = createUser();
        subscriptionService.provisionFreeSubscription(user.getId());
        UUID id = importSessionService.createSession(user.getId(), "two-months.pdf", "2m".getBytes(StandardCharsets.UTF_8),
                List.of(possibleDuplicate(LocalDate.of(2026, 10, 5), "A"), possibleDuplicate(LocalDate.of(2026, 11, 5), "B")),
                detectedAt("HDFC", LocalDate.of(2026, 10, 1), LocalDate.of(2026, 11, 30))).getId();
        assertThat(onlyListed(user).get("openQuestions").asInt()).isEqualTo(2);

        save(user, id, true, answered());

        assertThat(onlyListed(user).get("openQuestions").asInt()).isEqualTo(1);
    }

    @Test
    void theNumberOfUnreadLinesSurvivesReopening() throws Exception {
        User user = createUser();
        UUID id = stageSingleAccountSessionWithVerification(user, "x.csv");
        assertThat(mapper.readTree(getSession(user, id).getBody()).get("data").get("unreadLines").isNull()).isTrue();
        ImportSession session = importSessionRepository.findById(id).orElseThrow();
        session.setUnparseableSummaryJson("{\"reasons\":{\"No date\":3},\"columnSignatures\":{},\"total\":3}");
        importSessionRepository.save(session);

        assertThat(mapper.readTree(getSession(user, id).getBody()).get("data").get("unreadLines").asInt()).isEqualTo(3);
    }
}
