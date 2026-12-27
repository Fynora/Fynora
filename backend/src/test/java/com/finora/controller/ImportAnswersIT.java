package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.dto.ImportDto.DetectedAccountInfo;
import com.finora.dto.ImportDto.DuplicateMatch;
import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ReviewAnswersDto.NewAccountAnswers;
import com.finora.dto.ReviewAnswersDto.ReviewAnswers;
import com.finora.dto.ReviewAnswersDto.RowAnswer;
import com.finora.dto.ReviewAnswersDto.SectionAnswers;
import com.finora.entity.ImportJob;
import com.finora.entity.ImportSession;
import com.finora.entity.User;
import com.finora.imports.ImportSessionService;
import com.finora.repository.ImportJobRepository;
import com.finora.repository.ImportSessionRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PUT /import/sessions/{id}/answers: a person's unfinished answers are kept with the import, come back
 * as they were, and decide nothing.
 */
class ImportAnswersIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private ImportSessionService importSessionService;
    @Autowired private ImportSessionRepository importSessionRepository;
    @Autowired private ImportJobRepository importJobRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate transaction;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    private static final LocalDate DAY = LocalDate.of(2026, 11, 14);

    private User user() {
        User user = new User();
        user.setEmail("import-answers-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Import Answers IT User");
        user.setRole("USER");
        user.setAccountScope(User.SCOPE_USER);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private HttpHeaders bearer(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        return headers;
    }

    private static StagedRow row(String description, boolean duplicate) {
        DuplicateMatch match = !duplicate ? null : new DuplicateMatch(UUID.randomUUID(), UUID.randomUUID(), DAY,
                description, new BigDecimal("100.00"), "EXPENSE", null, 1, "EXACT", "Same date and amount");
        return new StagedRow(DAY, description, new BigDecimal("100.00"), "EXPENSE", "Other", "default",
                null, duplicate, null, null, match);
    }

    private static DetectedAccountInfo detected() {
        return new DetectedAccountInfo("Zorbic Bank", "SAVINGS", new BigDecimal("1000"), new BigDecimal("900"),
                LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30), null, null, null, null, null, null, null, null,
                "SAVINGS", 0.85, false, List.of(), null, null, null, null, null, null, null, null);
    }

    private UUID single(User user) {
        return importSessionService.createSession(user.getId(), "statement.csv",
                ("file " + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8),
                List.of(row("ZORBIC TEAHOUSE", false), row("QELTHAR WIDGETS", true)), detected()).getId();
    }

    private UUID twoAccounts(User user) {
        return importSessionService.createMultiSection(user.getId(), "two.pdf",
                ("file " + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8), List.of(
                        new StagedAccountSection(detected(), List.of(row("ZORBIC TEAHOUSE", false)), 1, 0, List.of()),
                        new StagedAccountSection(detected(), List.of(row("QELTHAR WIDGETS", true)), 1, 1, List.of())))
                .getId();
    }

    private static ReviewAnswers answers(int revision, SectionAnswers... sections) {
        return new ReviewAnswers(revision, false, false, List.of(sections));
    }

    private static SectionAnswers withCategory(String category) {
        return new SectionAnswers(List.of(new RowAnswer(0, null, null, category)), "new", null, null, null, null, false);
    }

    private ResponseEntity<String> save(User user, UUID sessionId, ReviewAnswers answers) {
        return restTemplate.exchange("/api/v1/import/sessions/" + sessionId + "/answers", HttpMethod.PUT,
                new HttpEntity<>(answers, bearer(user)), String.class);
    }

    private ResponseEntity<String> open(User user, UUID sessionId) {
        return restTemplate.exchange("/api/v1/import/sessions/" + sessionId, HttpMethod.GET,
                new HttpEntity<>(bearer(user)), String.class);
    }

    private JsonNode data(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    private ReviewAnswers savedAnswers(User user, UUID sessionId) throws Exception {
        return mapper.treeToValue(data(open(user, sessionId)).get("answers"), ReviewAnswers.class);
    }

    private String errorCode(ResponseEntity<String> response) throws Exception {
        return mapper.readTree(response.getBody()).path("errorCode").asText(null);
    }

    private String stored(UUID sessionId) {
        return jdbc.queryForObject("SELECT encrypted_review_answers FROM import_sessions WHERE id = ?", String.class, sessionId);
    }

    @Test
    void answersComeBackAsTheyWereSaved() throws Exception {
        User user = user();
        UUID id = single(user);
        assertThat(data(open(user, id)).get("answers").isNull()).isTrue();
        UUID account = UUID.randomUUID();
        SectionAnswers section = new SectionAnswers(
                List.of(new RowAnswer(0, false, null, "Food"), new RowAnswer(1, true, "import", null)),
                "existing", account, account,
                new NewAccountAnswers("My account", "SAVINGS", "1000.50", null, "2026-12-05", "HDFC", true),
                "2500.75", false);

        JsonNode saved = data(save(user, id, new ReviewAnswers(0, true, true, List.of(section))));

        assertThat(saved.get("revision").asInt()).isEqualTo(1);
        assertThat(savedAnswers(user, id)).isEqualTo(new ReviewAnswers(1, true, true, List.of(section)));
    }

    @Test
    void severalAccountsKeepTheirOwnAnswers() throws Exception {
        User user = user();
        UUID id = twoAccounts(user);
        SectionAnswers first = withCategory("Food");
        SectionAnswers second = new SectionAnswers(List.of(new RowAnswer(0, null, "skip", null)), "existing",
                UUID.randomUUID(), null, null, null, true);

        data(save(user, id, answers(0, first, second)));

        assertThat(savedAnswers(user, id).sections()).containsExactly(first, second);
    }

    @Test
    void anOldRevisionIsRefusedAndChangesNothing() throws Exception {
        User user = user();
        UUID id = single(user);
        data(save(user, id, answers(0, withCategory("Food"))));

        ResponseEntity<String> stale = save(user, id, answers(0, withCategory("Travel")));

        assertThat(stale.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(errorCode(stale)).isEqualTo("IMPORT_028");
        assertThat(savedAnswers(user, id)).isEqualTo(answers(1, withCategory("Food")));
    }

    /** A save whose reply was lost on a weak connection. Refusing the second try would tell the person
     *  another tab changed their answers, and the page would drop what they did since. */
    @Test
    void sendingTheSameSaveAgainIsNotAClash() throws Exception {
        User user = user();
        UUID id = single(user);
        data(save(user, id, answers(0, withCategory("Food"))));

        JsonNode again = data(save(user, id, answers(0, withCategory("Food"))));

        assertThat(again.get("revision").asInt()).isEqualTo(1);
        assertThat(savedAnswers(user, id)).isEqualTo(answers(1, withCategory("Food")));

        // Only straight after: once another save has landed, the same old one is a clash.
        data(save(user, id, answers(1, withCategory("Travel"))));
        data(save(user, id, answers(2, withCategory("Food"))));
        assertThat(errorCode(save(user, id, answers(0, withCategory("Food"))))).isEqualTo("IMPORT_028");
    }

    @Test
    void ofTwoSavesAtOnceExactlyOneIsKept() throws Exception {
        User user = user();
        UUID id = single(user);
        ExecutorService threads = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            List<Future<ResponseEntity<String>>> both = new ArrayList<>();
            for (String category : List.of("Food", "Travel")) {
                both.add(threads.submit(() -> {
                    start.await();
                    return save(user, id, answers(0, withCategory(category)));
                }));
            }
            start.countDown();

            assertThat(List.of(both.get(0).get().getStatusCode(), both.get(1).get().getStatusCode()))
                    .containsExactlyInAnyOrder(HttpStatus.OK, HttpStatus.CONFLICT);
        } finally {
            threads.shutdownNow();
        }
        assertThat(savedAnswers(user, id).revision()).isEqualTo(1);
    }

    @Test
    void anotherPersonsImportCannotBeSavedTo() throws Exception {
        User owner = user();
        User other = user();
        UUID id = single(owner);

        ResponseEntity<String> refused = save(other, id, answers(0, withCategory("Food")));

        assertThat(refused.getStatusCode()).isEqualTo(open(other, id).getStatusCode());
        assertThat(refused.getStatusCode().is4xxClientError()).isTrue();
        assertThat(stored(id)).isNull();
    }

    @Test
    void expiredAddedAndHeldImportsRefuse() throws Exception {
        User user = user();
        UUID expired = single(user);
        jdbc.update("UPDATE import_sessions SET expires_at = ? WHERE id = ?",
                Timestamp.from(Instant.now().minusSeconds(60)), expired);
        UUID added = single(user);
        jdbc.update("UPDATE import_sessions SET status = 'CONFIRMED' WHERE id = ?", added);
        UUID held = single(user);
        ImportJob job = new ImportJob(user.getId(), "statement.pdf", "hash-" + UUID.randomUUID(),
                "objects/key-" + UUID.randomUUID(), "PDF");
        job.markClaimed("worker", Instant.now());
        job.holdForTrustReview(held, null, Instant.now());
        importJobRepository.save(job);

        assertThat(save(user, expired, answers(0, withCategory("Food"))).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(errorCode(save(user, added, answers(0, withCategory("Food"))))).isEqualTo("IMPORT_012");
        assertThat(errorCode(save(user, held, answers(0, withCategory("Food"))))).isEqualTo("IMPORT_016");
        assertThat(List.of(expired, added, held)).allSatisfy(id -> assertThat(stored(id)).isNull());
    }

    @Test
    void savingDoesNotMoveTheExpiry() throws Exception {
        User user = user();
        UUID id = single(user);
        Instant before = importSessionRepository.findById(id).orElseThrow().getExpiresAt();

        data(save(user, id, answers(0, withCategory("Food"))));

        assertThat(importSessionRepository.findById(id).orElseThrow().getExpiresAt()).isEqualTo(before);
    }

    @Test
    void theStoredTextIsNotReadable() throws Exception {
        User user = user();
        UUID id = single(user);

        data(save(user, id, answers(0, withCategory("Zorbic secret category"))));

        assertThat(stored(id)).startsWith("r1:").doesNotContain("Zorbic", "category");
        Map<String, Object> row = jdbc.queryForMap("SELECT * FROM import_sessions WHERE id = ?", id);
        assertThat(row.values()).noneMatch(v -> String.valueOf(v).contains("Zorbic secret category"));
    }

    @Test
    void addingClearsTheAnswers() throws Exception {
        User user = user();
        UUID id = single(user);
        data(save(user, id, answers(0, withCategory("Food"))));

        importSessionService.claimForConfirmation(user.getId(), id);

        assertThat(stored(id)).isNull();
    }

    /** Other code saves the whole row; an entity loaded before the answers must not put the old ones back. */
    @Test
    void anotherSaveOfTheSameRowDoesNotUndoTheAnswers() throws Exception {
        User user = user();
        UUID id = single(user);
        ImportSession loadedBefore = importSessionRepository.findById(id).orElseThrow();
        data(save(user, id, answers(0, withCategory("Food"))));

        transaction.executeWithoutResult(t -> {
            loadedBefore.setExpiresAt(Instant.now().plusSeconds(3600));
            importSessionRepository.saveAndFlush(loadedBefore);
        });

        assertThat(savedAnswers(user, id)).isEqualTo(answers(1, withCategory("Food")));
    }

    @Test
    void savedAnswersDoNotChangeWhatIsAdded() throws Exception {
        User user = user();
        UUID id = single(user);
        data(save(user, id, answers(0, new SectionAnswers(List.of(new RowAnswer(0, false, null, "Travel")),
                "new", null, null, null, null, false))));
        List<Map<String, Object>> rows = new ArrayList<>();
        for (StagedRow row : importSessionService.readStagedRows(importSessionRepository.findById(id).orElseThrow())) {
            Map<String, Object> sent = new HashMap<>();
            sent.put("date", row.date().toString());
            sent.put("description", row.description());
            sent.put("amount", row.amount());
            sent.put("type", row.type());
            sent.put("category", "Other");
            sent.put("include", row.duplicateMatch() == null);
            sent.put("categorySource", row.categorySource());
            sent.put("likelyDuplicate", row.likelyDuplicate());
            rows.add(sent);
        }
        Map<String, Object> request = Map.of("sessionId", id, "rows", rows,
                "newAccount", Map.of("name", "Zorbic account", "accountType", "SAVINGS"));

        ResponseEntity<String> added = restTemplate.exchange("/api/v1/import/csv/confirm", HttpMethod.POST,
                new HttpEntity<>(request, bearer(user)), String.class);

        assertThat(data(added).get("imported").asInt()).isEqualTo(1);
        assertThat(data(added).get("skipped").asInt()).isEqualTo(1);
        assertThat(data(added).get("categoriesAssigned").has("Travel")).isFalse();
    }

    @Test
    void answersThatCannotBeReadDoNotBlockOpening() throws Exception {
        User user = user();
        UUID id = single(user);
        data(save(user, id, answers(0, withCategory("Food"))));
        jdbc.update("UPDATE import_sessions SET encrypted_review_answers = 'r1:1:AAAA' WHERE id = ?", id);

        JsonNode opened = data(open(user, id));

        assertThat(opened.get("answers").isNull()).isTrue();
        assertThat(opened.get("staging").get("rows")).hasSize(2);
        // The page starts again from the current revision, so it can still save.
        assertThat(opened.get("answersRevision").asInt()).isEqualTo(1);
        data(save(user, id, answers(1, withCategory("Travel"))));
        assertThat(savedAnswers(user, id)).isEqualTo(answers(2, withCategory("Travel")));
    }
}
