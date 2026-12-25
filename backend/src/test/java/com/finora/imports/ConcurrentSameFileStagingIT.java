package com.finora.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.imports.analysis.StatementAnalysisSession;
import com.finora.imports.analysis.StatementAnalysisSessionRepository;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.storage.ContentAddress;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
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
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;

/**
 * Two uploads of the same file by the same user, in flight at the same moment, end as ONE staged
 * statement that both are answered with.
 *
 * <p>How it happens: the phone's upload retry ({@code stageWithRetry}) sends the file a second
 * time when the first attempt's connection drops, while the server is still reading the first
 * copy. Both copies pass the "already staged?" check before either has saved, both are read, and
 * the second save runs into the one-live-session-per-file rule (V79,
 * {@code idx_import_sessions_live_content}). That second copy used to fail: the caller got a 409
 * and the user's "Recent failed imports" list gained a failure for a file that had staged fine.
 *
 * <p>The race is forced, not hoped for: both callers are held just after the "already staged?"
 * check until both have made it, so neither can see the other's session there. Every statement
 * here is synthetic.
 */
@TestPropertySource(properties = {
        "app.statement-storage.provider=filesystem",
        "app.statement-storage.filesystem.root=${java.io.tmpdir}/finora-it-statement-storage",
        // The direct endpoint, as a locked PDF whose password is not kept always takes.
        "app.import.queue.enabled=false"
})
class ConcurrentSameFileStagingIT extends AbstractIntegrationTest {

    private static final String CSV = """
            Date,Description,Amount,Type,Balance
            2026-07-10,SYNTHETIC FOOD ORDER,486.00,DEBIT,99514.00
            2026-07-11,SYNTHETIC GROCERIES,1240.50,DEBIT,98273.50
            2026-07-14,SYNTHETIC SALARY CREDIT,52000.00,CREDIT,150273.50
            """;

    private static final String PASSWORD = "sample-pass";

    @Autowired private ImportService importService;
    @Autowired private UserRepository userRepository;
    @Autowired private StatementAnalysisSessionRepository analysisRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    private final ObjectMapper mapper = new ObjectMapper();

    /** Real behaviour, plus the pause described in the class comment. */
    @MockitoSpyBean private ImportSessionService importSessionService;
    /** Real unless a test gives each upload thread its own build. */
    @MockitoSpyBean private com.finora.config.BuildVersionResolver buildVersionResolver;

    @Test
    void twoUploadsOfTheSamePdfAtOnce_shareOneStagedStatement() throws Exception {
        User user = user();
        byte[] pdf = PdfFixtureBuilder.buildReverseChronologicalRunningBalanceSample();

        List<UUID> sessionIds = twiceAtOnce(() ->
                importService.parseAndStagePdfWithSession(user.getId(), "statement.pdf", pdf, null).sessionId());

        assertOneStagedStatementSharedByBoth(user, pdf, sessionIds);
    }

    @Test
    void twoUploadsOfTheSameMultiAccountPdfAtOnce_shareOneStagedStatement() throws Exception {
        User user = user();
        byte[] pdf = PdfFixtureBuilder.buildMultiSectionCompositeStatementSample();

        List<UUID> sessionIds = twiceAtOnce(() -> {
            var staged = importService.parseAndStagePdfWithSession(user.getId(), "statement.pdf", pdf, null);
            assertThat(staged.multiAccount()).as("both answers describe several accounts").isTrue();
            return staged.sessionId();
        });

        assertOneStagedStatementSharedByBoth(user, pdf, sessionIds);
    }

    @Test
    void twoUploadsOfTheSameCsvAtOnce_shareOneStagedStatement() throws Exception {
        User user = user();
        byte[] csv = CSV.getBytes(StandardCharsets.UTF_8);

        List<UUID> sessionIds = twiceAtOnce(() ->
                importService.parseAndStageWithSession(user.getId(), "statement.csv", csv).sessionId());

        assertOneStagedStatementSharedByBoth(user, csv, sessionIds);
    }

    /**
     * During a deploy the two copies can be read by different builds. The losing copy must still
     * answer with the winner's statement -- not treat it as stale, delete it, and fail, which would
     * leave neither upload with a statement.
     */
    @Test
    void twoUploadsReadByDifferentBuilds_shareTheWinnersStatement() throws Exception {
        doAnswer(invocation -> "build-" + Thread.currentThread().getName())
                .when(buildVersionResolver).currentCommit();
        User user = user();
        byte[] pdf = PdfFixtureBuilder.buildReverseChronologicalRunningBalanceSample();

        List<UUID> sessionIds = twiceAtOnce(() ->
                importService.parseAndStagePdfWithSession(user.getId(), "statement.pdf", pdf, null).sessionId());

        assertOneStagedStatementSharedByBoth(user, pdf, sessionIds);
    }

    /**
     * The case seen in production, end to end through the endpoint the phone calls: a locked PDF
     * whose password is not kept, which the trust check holds. Both uploads are answered OK, and both
     * follow the one review -- one held job, one held statement.
     */
    @Test
    void twoUploadsOfTheSameHeldLockedPdfAtOnce_bothFollowOneReview() throws Exception {
        User user = user();
        byte[] locked = PdfFixtureBuilder.encrypt(PdfFixtureBuilder.buildFuturePeriodLedgerSample(), PASSWORD);

        List<JsonNode> answers = twiceAtOnce(() -> {
            ResponseEntity<String> response = stagePdf(user, locked);
            assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
            return mapper.readTree(response.getBody()).get("data");
        });

        List<UUID> sessionIds = answers.stream().map(a -> UUID.fromString(a.get("sessionId").asText())).toList();
        assertOneStagedStatementSharedByBoth(user, locked, sessionIds);
        JsonNode firstHeld = answers.get(0).get("heldForReviewJobId");
        JsonNode secondHeld = answers.get(1).get("heldForReviewJobId");
        assertThat(firstHeld).as("the premise: this statement is held").isNotNull();
        assertThat(firstHeld.isNull()).isFalse();
        assertThat(secondHeld).as("both answers follow the same held job").isEqualTo(firstHeld);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM import_jobs WHERE user_id = ?",
                Integer.class, user.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM held_statements WHERE user_id = ?",
                Integer.class, user.getId())).isEqualTo(1);
    }

    /** Runs {@code upload} twice in parallel, both held after the "already staged?" check until
     *  both have passed it. Fails the test if either upload throws. */
    private <T> List<T> twiceAtOnce(Callable<T> upload) throws Exception {
        CountDownLatch bothChecked = new CountDownLatch(2);
        doAnswer(invocation -> {
            Object found = invocation.callRealMethod();
            bothChecked.countDown();
            assertThat(bothChecked.await(30, TimeUnit.SECONDS))
                    .as("both uploads reached the check").isTrue();
            return found;
        }).when(importSessionService).findLiveSessionByContentHash(any(UUID.class), anyString());

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<T> first = pool.submit(upload);
            Future<T> second = pool.submit(upload);
            return List.of(first.get(60, TimeUnit.SECONDS), second.get(60, TimeUnit.SECONDS));
        } finally {
            pool.shutdownNow();
        }
    }

    private void assertOneStagedStatementSharedByBoth(User user, byte[] content, List<UUID> sessionIds) {
        assertThat(sessionIds.get(0)).as("both uploads are answered with the same staged statement")
                .isNotNull().isEqualTo(sessionIds.get(1));
        Integer staged = jdbc.queryForObject(
                "SELECT COUNT(*) FROM import_sessions WHERE user_id = ? AND content_hash = ? AND status = 'STAGED'",
                Integer.class, user.getId(), ContentAddress.hashOf(content));
        assertThat(staged).isEqualTo(1);
        List<StatementAnalysisSession> reads = analysisRepository.findAll().stream()
                .filter(s -> user.getId().equals(s.getUserId()))
                .toList();
        assertThat(reads).as("no failure is recorded for the copy that lost the race")
                .noneMatch(s -> s.getOutcome() == StatementAnalysisSession.Outcome.FAILED);
        assertThat(reads).as("one read is recorded, as for any upload that staged")
                .hasSize(1);
    }

    private ResponseEntity<String> stagePdf(User user, byte[] content) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(content) {
            @Override public String getFilename() { return "statement.pdf"; }
        });
        body.add("password", PASSWORD);
        return restTemplate.exchange("/api/v1/import/pdf/stage", HttpMethod.POST,
                new HttpEntity<>(body, headers), String.class);
    }

    private User user() {
        User user = new User();
        user.setEmail("concurrent-staging-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Concurrent Staging IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }
}
