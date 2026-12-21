package com.finora.security.crossuser;

import com.fasterxml.jackson.databind.JsonNode;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Subscription;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.PlanRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.SubscriptionRepository;
import com.finora.repository.TransactionRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Fynora statement names and the summary PDF, through the real server and database: the names in the
 * statement list and detail, the Fynora file name and unchanged bytes of "Download original", and the
 * summary's order of checks -- another customer's statement is refused before the plan is looked at,
 * a Free customer gets ENTITLEMENT_001, a Plus customer gets the PDF.
 */
class StatementSummaryAndNamesIT extends CrossUserRefusalSupport {

    @Autowired private AccountRepository accounts;
    @Autowired private StatementImportRepository statements;
    @Autowired private TransactionRepository transactions;
    @Autowired private PlanRepository plans;
    @Autowired private SubscriptionRepository subscriptions;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;

    private StatementImport ownersStatement;
    private Transaction ownersRow;
    private byte[] storedBytes;
    private final String narration = "SYNTHETIC SUMMARY ROW " + UUID.randomUUID().toString().substring(0, 8);
    private final String uploadedName = "Credit%20Card%20Statement.pdf";

    @BeforeEach
    void storeTheOwnersStatement() {
        Account account = new Account();
        account.setUserId(owner.getId());
        account.setName("Synthetic card");
        account.setAccountType(Account.Type.CREDIT_CARD);
        account.setBankId("AXIS");
        account.setAccountNumberMasked("XXXXXXXXXXXX1234");
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accounts.save(account).getId();

        // Synthetic stand-in for an uploaded PDF: the bytes only have to survive unchanged.
        storedBytes = ("%PDF-1.4\n% synthetic statement " + UUID.randomUUID() + "\n%%EOF\n").getBytes(StandardCharsets.US_ASCII);
        StatementImport statement = new StatementImport();
        statement.setUserId(owner.getId());
        statement.setAccountId(accountId);
        statement.setFileName(uploadedName);
        statement.setSourceFormat("PDF");
        statement.setFileContent(storedBytes);
        statement.setContentHash("summary-it-" + UUID.randomUUID());
        statement.setStatementPeriodStart(LocalDate.of(2026, 10, 24));
        statement.setStatementPeriodEnd(LocalDate.of(2026, 11, 22));
        statement.setTotalAmountDue(new BigDecimal("2486.00"));
        statement.setPaymentDueDate(LocalDate.of(2026, 12, 12));
        ownersStatement = statements.save(statement);

        ownersRow = new Transaction();
        Transaction t = ownersRow;
        t.setUserId(owner.getId());
        t.setAccountId(accountId);
        t.setTxnDate(LocalDate.of(2026, 11, 2));
        t.setAmount(new BigDecimal("2486.00"));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setDescription(narration);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setStatementImportId(ownersStatement.getId());
        t.setSourceRowPosition(3);
        ownersRow = transactions.save(t);
    }

    private void onPlan(User user, String planCode) {
        Subscription subscription = new Subscription();
        subscription.setUserId(user.getId());
        subscription.setPlanId(plans.findByCode(planCode).orElseThrow().getId());
        subscription.setStatus(Subscription.STATUS_ACTIVE);
        subscription.setStartDate(LocalDate.now());
        subscriptions.save(subscription);
    }

    private ResponseEntity<byte[]> download(User user, String suffix) {
        HttpHeaders headers = TestSessions.bearerFor(jwtService, refreshTokens, user);
        return rest.exchange("/api/v1/statement-imports/" + ownersStatement.getId() + suffix, HttpMethod.GET,
                new HttpEntity<>(headers), byte[].class);
    }

    private static String fileNameOf(ResponseEntity<?> response) {
        return ContentDisposition.parse(response.getHeaders().getFirst(HttpHeaders.CONTENT_DISPOSITION)).getFilename();
    }

    @Test
    void listAndDetail_carryTheFynoraName_andKeepTheUploadedName() throws Exception {
        JsonNode list = json.readTree(call(owner, HttpMethod.GET, "/api/v1/statement-imports").getBody()).path("data");
        JsonNode summary = list.get(0).path("statements").get(0);
        assertThat(summary.path("displayTitle").asText()).isEqualTo("Axis Credit Card \u2022\u20221234");
        assertThat(summary.path("displaySubtitle").asText()).isEqualTo("Nov 2026 statement");
        assertThat(summary.path("downloadFileName").asText()).isEqualTo("Fynora_Axis_CC_1234_Nov2026.pdf");
        assertThat(summary.path("summaryFileName").asText()).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Summary.pdf");
        // Shown exactly as uploaded, no decoding.
        assertThat(summary.path("fileName").asText()).isEqualTo(uploadedName);

        JsonNode detail = json.readTree(call(owner, HttpMethod.GET,
                "/api/v1/statement-imports/" + ownersStatement.getId()).getBody()).path("data");
        assertThat(detail.path("displayTitle").asText()).isEqualTo("Axis Credit Card \u2022\u20221234");
        assertThat(detail.path("fileName").asText()).isEqualTo(uploadedName);
    }

    @Test
    void aTransactionsSource_namesItsStatementTheSameWay() throws Exception {
        JsonNode source = json.readTree(call(owner, HttpMethod.GET,
                "/api/v1/transactions/" + ownersRow.getId() + "/source").getBody()).path("data");
        assertThat(source.path("available").asBoolean()).isTrue();
        assertThat(source.path("displayTitle").asText()).isEqualTo("Axis Credit Card \u2022\u20221234");
        assertThat(source.path("displaySubtitle").asText()).isEqualTo("Nov 2026 statement");
        assertThat(source.path("fileName").asText()).isEqualTo(uploadedName);
    }

    @Test
    void downloadOriginal_isTheExactUploadUnderTheFynoraName_neverCached() throws Exception {
        ResponseEntity<byte[]> response = download(owner, "/file");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(sha256(response.getBody())).isEqualTo(sha256(storedBytes));
        assertThat(fileNameOf(response)).isEqualTo("Fynora_Axis_CC_1234_Nov2026.pdf");
        assertThat(response.getHeaders().getContentType()).hasToString("application/pdf");
        assertThat(response.getHeaders().getCacheControl()).contains("no-store");
        assertThat(response.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
    }

    @Test
    void anotherCustomersSummary_isRefusedBeforeThePlanIsChecked() {
        // The intruder is on Plus, so a refusal can only come from the ownership check.
        onPlan(intruder, "PLUS");
        assertRefused(call(intruder, HttpMethod.GET, "/api/v1/statement-imports/" + ownersStatement.getId() + "/summary"),
                narration, uploadedName);
        // The ownership refusal (403, "does not belong to you", as on every statement route), not
        // the plan's: a plan refusal would carry ENTITLEMENT_001.
        ResponseEntity<String> refused = call(intruder, HttpMethod.GET,
                "/api/v1/statement-imports/" + ownersStatement.getId() + "/summary");
        assertThat(refused.getBody()).doesNotContain("ENTITLEMENT_001").contains("does not belong to you");
    }

    @Test
    void aStatementThatDoesNotExist_is404_forAPlusCustomer() {
        onPlan(intruder, "PLUS");
        assertThat(call(intruder, HttpMethod.GET, "/api/v1/statement-imports/" + UUID.randomUUID() + "/summary")
                .getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void freeCustomer_getsTheUpgradeAnswer_notThePdf() throws Exception {
        onPlan(owner, "FREE");
        ResponseEntity<String> response = call(owner, HttpMethod.GET,
                "/api/v1/statement-imports/" + ownersStatement.getId() + "/summary");

        assertThat(response.getStatusCode().value()).isEqualTo(403);
        assertThat(json.readTree(response.getBody()).path("errorCode").asText()).isEqualTo("ENTITLEMENT_001");
        assertThat(response.getBody()).doesNotContain(narration);
    }

    @Test
    void plusCustomer_getsTheSummaryPdf() throws Exception {
        onPlan(owner, "PLUS");
        ResponseEntity<byte[]> response = download(owner, "/summary");

        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getHeaders().getContentType()).hasToString("application/pdf");
        assertThat(fileNameOf(response)).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Summary.pdf");
        assertThat(response.getHeaders().getCacheControl()).contains("no-store");
        assertThat(response.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        try (PDDocument doc = Loader.loadPDF(response.getBody())) {
            // One line: the figure cards put each label above its value.
            String text = new PDFTextStripper().getText(doc).replaceAll("\\s+", " ");
            assertThat(text).contains("STATEMENT SUMMARY PLUS", "Axis Credit Card \u2022\u20221234", "Nov 2026 statement",
                    narration, "Total amount due \u20B92,486.00", "Payment due date 12 Dec 2026", "page 1 of 1",
                    "Not issued or checked by Axis Bank.");
        }
        // The original is untouched by building a summary.
        assertThat(sha256(statements.findById(ownersStatement.getId()).orElseThrow().getFileContent()))
                .isEqualTo(sha256(storedBytes));
    }

    @Test
    void premiumCustomer_alsoGetsTheSummaryPdf_withTheirOwnPlanOnTheBadge() throws Exception {
        onPlan(owner, "PREMIUM");
        ResponseEntity<byte[]> response = download(owner, "/summary");
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        try (PDDocument doc = Loader.loadPDF(response.getBody())) {
            String text = new PDFTextStripper().getText(doc).replaceAll("\\s+", " ");
            assertThat(text).contains("STATEMENT SUMMARY PREMIUM").doesNotContain("PLUS");
        }
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    @Test
    void aReplacedStatement_isNamedAsReplaced_andItsSummarySaysWhy() throws Exception {
        // A later upload of the same period replaced it (StatementImportService.supersede marks the
        // original and its rows; set directly here, the names only read the mark).
        StatementImport replacement = new StatementImport();
        replacement.setUserId(owner.getId());
        replacement.setAccountId(ownersStatement.getAccountId());
        replacement.setFileName("replacement.pdf");
        replacement.setSourceFormat("PDF");
        replacement.setFileContent(storedBytes);
        replacement.setContentHash("summary-it-replacement-" + UUID.randomUUID());
        replacement.setStatementPeriodStart(ownersStatement.getStatementPeriodStart());
        replacement.setStatementPeriodEnd(ownersStatement.getStatementPeriodEnd());
        UUID replacementId = statements.save(replacement).getId();
        StatementImport original = statements.findById(ownersStatement.getId()).orElseThrow();
        original.setSupersededBy(replacementId);
        statements.save(original);
        Transaction row = transactions.findById(ownersRow.getId()).orElseThrow();
        row.setReconciliationStatus(Transaction.ReconciliationStatus.SUPERSEDED);
        transactions.save(row);

        JsonNode groups = json.readTree(call(owner, HttpMethod.GET, "/api/v1/statement-imports").getBody()).path("data");
        java.util.Map<String, JsonNode> byId = new java.util.HashMap<>();
        for (JsonNode s : groups.get(0).path("statements")) byId.put(s.path("id").asText(), s);
        assertThat(byId.get(ownersStatement.getId().toString()).path("displaySubtitle").asText())
                .isEqualTo("Nov 2026 statement \u00B7 Replaced");
        assertThat(byId.get(replacementId.toString()).path("displaySubtitle").asText()).isEqualTo("Nov 2026 statement");
        assertThat(fileNameOf(download(owner, "/file"))).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Replaced.pdf");

        onPlan(owner, "PLUS");
        ResponseEntity<byte[]> summary = download(owner, "/summary");
        assertThat(summary.getStatusCode().value()).isEqualTo(200);
        assertThat(fileNameOf(summary)).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Replaced_Summary.pdf");
        try (PDDocument doc = Loader.loadPDF(summary.getBody())) {
            String text = new PDFTextStripper().getText(doc).replaceAll("\\s+", " ");
            assertThat(text).contains("Nov 2026 statement \u00B7 Replaced", narration,
                    "Not counted: this statement was replaced by a later upload.");
            assertThat(text).doesNotContain("No spending on this statement.");
        }
    }
}
