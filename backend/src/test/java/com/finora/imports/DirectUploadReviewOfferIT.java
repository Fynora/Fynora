package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.imports.jobs.ImportJobService;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;

import java.io.ByteArrayOutputStream;
import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V343, end to end over real HTTP and Postgres: a locked statement Fynora could not read, sent to
 * the synchronous path, records that the apps offered "keep the password and send it to our team";
 * queuing the same file with its password kept records the offer as taken. And the server's note
 * no longer promises a review that this path never runs. Synthetic fixtures only.
 */
@TestPropertySource(properties = {
        "app.statement-storage.provider=filesystem",
        "app.statement-storage.filesystem.root=${java.io.tmpdir}/finora-it-statement-storage",
        // Off so no worker picks the queued job up mid-test; availability is switched on per test.
        "app.import.queue.enabled=false",
        "app.statement-passwords.save.enabled=true",
        "app.rate-limit.import-stage.max=10000"
})
class DirectUploadReviewOfferIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "SYNTH9876";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private ImportJobService importJobService;
    @Autowired private com.finora.imports.jobs.ImportJobWorker worker;
    private final ObjectMapper mapper = new ObjectMapper();
    /** Every customer this class made, so its queued jobs are run before it leaves (shared tables). */
    private final List<UUID> made = new java.util.ArrayList<>();

    @BeforeEach
    void queueAvailable() {
        ReflectionTestUtils.setField(importJobService, "queueEnabled", true);
    }

    @AfterEach
    void queueOff() {
        ReflectionTestUtils.setField(importJobService, "queueEnabled", false);
        // Leave no job of ours QUEUED for another class's worker pass to pick up. Bounded.
        for (int i = 0; i < 10 && queuedJobsOfMine() > 0; i++) worker.drainOnce();
        made.clear();
    }

    private int queuedJobsOfMine() {
        if (made.isEmpty()) return 0;
        String ids = String.join(",", made.stream().map(id -> "'" + id + "'").toList());
        Integer n = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM import_jobs WHERE status = 'QUEUED' AND user_id IN (" + ids + ")", Integer.class);
        return n == null ? 0 : n;
    }

    // --- fixtures --------------------------------------------------------------------------------

    /** A ledger header the engine finds, with dates it cannot read: an unread statement layout
     *  (looksLikeAStatement), the same shape ImportJobWrongFileIT holds on the queue. */
    private static byte[] unreadStatement(String payer) throws Exception {
        float[] col = {40f, 120f, 330f, 410f, 490f};
        return pdfColumns(col,
                new String[] {"Date", "Transaction Details", "Deposits", "Withdrawals", "Balance"},
                new String[] {"30th of Oct", "NEFT FROM " + payer, "50,000.00", "", "58,000.00"},
                new String[] {"31st of Oct", "UPI SAMPLE PAYEE ONE", "", "1,000.00", "57,000.00"});
    }

    private static byte[] locked(byte[] pdf) throws Exception {
        return PdfFixtureBuilder.encrypt(pdf, PASSWORD);
    }

    /** The wrong file: no ledger, too few transaction-shaped lines. */
    private static byte[] invoice() throws Exception {
        try (PDDocument d = new PDDocument()) {
            PDPage p = new PDPage();
            d.addPage(p);
            try (PDPageContentStream cs = new PDPageContentStream(d, p)) {
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                cs.setLeading(14f);
                cs.newLineAtOffset(40, 780);
                for (String l : List.of("TAX INVOICE", "Invoice No: INV-2026-0042", "Invoice Date: 12/03/2026",
                        "Item Qty Rate Amount", "Web hosting 1 4,500.00 4,500.00", "Total Due 5,310.00")) {
                    cs.showText(l);
                    cs.newLine();
                }
                cs.endText();
            }
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            d.save(o);
            return o.toByteArray();
        }
    }

    private static byte[] pdfColumns(float[] xs, String[]... rows) throws Exception {
        try (PDDocument d = new PDDocument()) {
            PDPage p = new PDPage();
            d.addPage(p);
            try (PDPageContentStream cs = new PDPageContentStream(d, p)) {
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                float y = 760;
                for (String[] row : rows) {
                    for (int i = 0; i < row.length && i < xs.length; i++) {
                        if (row[i] == null || row[i].isEmpty()) continue;
                        cs.beginText();
                        cs.newLineAtOffset(xs[i], y);
                        cs.showText(row[i]);
                        cs.endText();
                    }
                    y -= 14;
                }
            }
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            d.save(o);
            return o.toByteArray();
        }
    }

    // --- helpers ---------------------------------------------------------------------------------

    private User user() {
        User user = new User();
        user.setEmail("review-offer-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Review Offer IT User");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        made.add(saved.getId());
        return saved;
    }

    private HttpHeaders bearer(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        return headers;
    }

    private MultiValueMap<String, Object> body(byte[] pdf, String password) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new ByteArrayResource(pdf) {
            @Override public String getFilename() { return "statement.pdf"; }
        });
        if (password != null) body.add("password", password);
        return body;
    }

    /** The synchronous path -- where an app sends a locked PDF whose password was not kept. */
    private JsonNode stageDirect(User user, byte[] pdf, String password) throws Exception {
        return stageDirect(user, pdf, password, null, null);
    }

    /** As an app sends it: its own platform and build headers (either may be absent). */
    private JsonNode stageDirect(User user, byte[] pdf, String password, String platform, String version)
            throws Exception {
        HttpHeaders headers = bearer(user);
        if (platform != null) headers.set("X-Client-Platform", platform);
        if (version != null) headers.set("X-App-Version", version);
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/pdf/stage", HttpMethod.POST,
                new HttpEntity<>(body(pdf, password), headers), String.class);
        assertThat(r.getStatusCode().is4xxClientError()).as("refused: " + r.getBody()).isTrue();
        return mapper.readTree(r.getBody());
    }

    /** The offer's button: the same file through the queue, password kept. */
    private void queueKeepingPassword(User user, byte[] pdf) {
        MultiValueMap<String, Object> body = body(pdf, PASSWORD);
        body.add("savePassword", "true");
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/import/jobs", HttpMethod.POST,
                new HttpEntity<>(body, bearer(user)), String.class);
        assertThat(r.getStatusCode().is2xxSuccessful()).as("queued: " + r.getBody()).isTrue();
    }

    private List<Map<String, Object>> rows(User user) {
        return jdbcTemplate.queryForList("SELECT reference, failure_code, failure_detail, review_offered_at, "
                + "review_offer_client, review_offer_accepted_at FROM statement_analysis_sessions WHERE user_id = ? "
                + "AND source_format = 'PDF' AND outcome = 'FAILED' ORDER BY created_at", user.getId());
    }

    // --- the offer -------------------------------------------------------------------------------

    @Test
    void anUnreadLockedStatementOnTheDirectPathIsRecordedAsOffered_andQueuingItRecordsTheOfferTaken() throws Exception {
        User user = user();
        byte[] file = locked(unreadStatement("SAMPLE PAYER"));

        JsonNode refused = stageDirect(user, file, PASSWORD);
        JsonNode again = stageDirect(user, file, PASSWORD);

        // What the apps read to show the offer.
        assertThat(refused.path("errorCode").asText()).isEqualTo("IMPORT_007");
        assertThat(refused.path("details").path("looksLikeAStatement").asBoolean()).isTrue();
        List<Map<String, Object>> offered = rows(user);
        assertThat(offered).hasSize(2);
        assertThat(offered).allSatisfy(r -> {
            assertThat(r.get("review_offered_at")).as("offered").isNotNull();
            assertThat(r.get("review_offer_accepted_at")).as("not yet taken").isNull();
        });

        queueKeepingPassword(user, file);

        // Both attempts were offers for this one file.
        assertThat(rows(user)).allSatisfy(r ->
                assertThat(r.get("review_offer_accepted_at")).as("taken").isNotNull());
        assertThat(again.path("errorCode").asText()).isEqualTo("IMPORT_007");
    }

    @Test
    void theOfferRecordsWhichAppAndBuildItWentTo() throws Exception {
        User user = user();
        byte[] file = locked(unreadStatement("SAMPLE PAYER"));

        stageDirect(user, file, PASSWORD, "MOBILE_ANDROID", "1.2.2");
        stageDirect(user, file, PASSWORD, "WEB", "1a2b3c4");
        stageDirect(user, file, PASSWORD, "mobile_ios", null);
        // An app build from before the platform header: not called the web, which it is not.
        stageDirect(user, file, PASSWORD, null, "1.0.0");

        assertThat(rows(user)).extracting(r -> r.get("review_offer_client"))
                .containsExactly("MOBILE_ANDROID 1.2.2", "WEB 1a2b3c4", "MOBILE_IOS", "UNKNOWN 1.0.0");
    }

    @Test
    void theNoteNoLongerPromisesAReviewThisPathNeverRuns() throws Exception {
        User user = user();

        JsonNode refused = stageDirect(user, locked(unreadStatement("SAMPLE PAYER")), PASSWORD);

        String message = refused.path("message").asText();
        assertThat(message).doesNotContain("recorded for review");
        assertThat(message).containsPattern("\\d+ line\\(s\\) of text could not be read as transactions\\.");
        assertThat((String) rows(user).get(0).get("failure_detail")).doesNotContain("recorded for review");
    }

    // --- when the apps make no offer, nothing is recorded ---------------------------------------

    @Test
    void notOffered_whenThisDeploymentCannotKeepThePassword() throws Exception {
        ReflectionTestUtils.setField(importJobService, "queueEnabled", false);
        User user = user();

        JsonNode refused = stageDirect(user, locked(unreadStatement("SAMPLE PAYER")), PASSWORD);

        assertThat(refused.path("details").path("looksLikeAStatement").asBoolean()).isTrue();
        assertThat(rows(user).get(0).get("review_offered_at")).isNull();
    }

    @Test
    void notOffered_forTheWrongFile() throws Exception {
        User user = user();

        JsonNode refused = stageDirect(user, locked(invoice()), PASSWORD);

        assertThat(refused.path("details").path("looksLikeAStatement").asBoolean()).isFalse();
        assertThat(rows(user).get(0).get("review_offered_at")).isNull();
    }

    @Test
    void notOffered_withoutAPassword() throws Exception {
        User user = user();

        stageDirect(user, unreadStatement("SAMPLE PAYER"), null);

        assertThat(rows(user).get(0).get("review_offered_at")).isNull();
    }

    @Test
    void theQueueNeverRecordsAnOffer_itHoldsAnUnreadStatementItself() throws Exception {
        User user = user();

        queueKeepingPassword(user, locked(unreadStatement("SAMPLE PAYER")));
        for (int i = 0; i < 6 && queuedJobsOfMine() > 0; i++) worker.drainOnce();

        List<Map<String, Object>> queuedFailure = rows(user);
        assertThat(queuedFailure).as("the worker's own evidence row").hasSize(1);
        assertThat(queuedFailure.get(0).get("review_offered_at")).isNull();
    }

    // --- what does not count as taking it --------------------------------------------------------

    @Test
    void queuingADifferentFile_orAnotherCustomerQueuingThisOne_doesNotTakeTheOffer() throws Exception {
        User user = user();
        User other = user();
        byte[] file = locked(unreadStatement("SAMPLE PAYER"));
        stageDirect(user, file, PASSWORD);

        queueKeepingPassword(user, locked(unreadStatement("ANOTHER PAYER")));
        queueKeepingPassword(other, file);

        assertThat(rows(user).get(0).get("review_offered_at")).isNotNull();
        assertThat(rows(user).get(0).get("review_offer_accepted_at")).isNull();
    }

    @Test
    void queuingItMoreThanADayAfterTheOffer_doesNotTakeIt() throws Exception {
        User user = user();
        byte[] file = locked(unreadStatement("SAMPLE PAYER"));
        stageDirect(user, file, PASSWORD);
        String reference = (String) rows(user).get(0).get("reference");
        jdbcTemplate.update("UPDATE statement_analysis_sessions SET review_offered_at = ? WHERE reference = ?",
                Timestamp.from(java.time.Instant.now().minus(java.time.Duration.ofHours(25))), reference);

        queueKeepingPassword(user, file);

        assertThat(rows(user).get(0).get("review_offer_accepted_at")).isNull();
    }

    @Test
    void theAdminTraceShowsTheOfferAndThatItWasTaken() throws Exception {
        User user = user();
        byte[] file = locked(unreadStatement("SAMPLE PAYER"));
        stageDirect(user, file, PASSWORD);
        String reference = (String) rows(user).get(0).get("reference");
        User admin = user();
        admin.setRole("ADMIN");
        admin.setAccountScope(User.SCOPE_ADMIN);
        userRepository.save(admin);

        JsonNode before = trace(admin, reference);
        queueKeepingPassword(user, file);
        JsonNode after = trace(admin, reference);

        assertThat(before.path("reviewOfferedAt").isNull()).as("offered").isFalse();
        assertThat(before.path("reviewOfferAcceptedAt").isNull()).as("not yet taken").isTrue();
        assertThat(after.path("reviewOfferAcceptedAt").isNull()).as("taken").isFalse();
    }

    /** The evidence row the admin Import Trace and Layout Studio show. */
    private JsonNode trace(User admin, String reference) throws Exception {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, admin));
        ResponseEntity<String> r = restTemplate.exchange("/api/v1/admin/imports/traces/by-analysis/" + reference,
                HttpMethod.GET, new HttpEntity<>(headers), String.class);
        assertThat(r.getStatusCode().is2xxSuccessful()).as(r.getBody()).isTrue();
        return mapper.readTree(r.getBody()).path("data").path("analysis");
    }
}
