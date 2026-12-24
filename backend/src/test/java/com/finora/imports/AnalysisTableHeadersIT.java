package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.analysis.StatementAnalysisReportService;
import com.finora.imports.analysis.StatementAnalysisReportService.AnalysisView;
import com.finora.imports.analysis.StatementAnalysisSessionRepository;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V348, against Postgres: every upload's evidence row records the column headers of the table the
 * reader located -- on a read that worked, and on one that failed, where they show which row was
 * taken for the header. The review queue shows them per layout, and deleting the account clears
 * them. Every value is synthetic; each test's layout carries a random column so it is its own.
 */
class AnalysisTableHeadersIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private StatementAnalysisReportService reports;
    @Autowired private StatementAnalysisSessionRepository analysisRepository;
    @Autowired private LayoutCurationService curationService;
    @Autowired private UserRepository userRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    @MockitoBean private LayoutReviewAlertService alertService;

    private User user() {
        User user = new User();
        user.setEmail("analysis-headers-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Analysis Headers IT");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(saved.getId());
        return saved;
    }

    private static String randomColumn() {
        return "Remark" + UUID.randomUUID().toString().substring(0, 6);
    }

    private static byte[] csv(String extraColumn, String... rows) {
        StringBuilder csv = new StringBuilder("Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance,"
                + extraColumn + "\n");
        for (String row : rows) csv.append(row).append('\n');
        return csv.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** The one analysis row this user's upload wrote. */
    private AnalysisView onlyAnalysisOf(User user) {
        List<String> refs = jdbc.queryForList(
                "SELECT reference FROM statement_analysis_sessions WHERE user_id = ?", String.class, user.getId());
        assertThat(refs).hasSize(1);
        return reports.byReference(refs.getFirst()).orElseThrow();
    }

    private String storedHeadersOf(String reference) {
        return jdbc.queryForObject("SELECT table_headers_json FROM statement_analysis_sessions WHERE reference = ?",
                String.class, reference);
    }

    @Test
    void aReadUploadRecordsItsHeadersInOrder_andNamesTheOneNoHintRecognises() throws Exception {
        User user = user();
        String extra = randomColumn();
        importService.parseAndStageWithSession(user.getId(), "statement.csv", csv(extra,
                "01/04/25,SYNTHETIC SHOP,100.00,,1900.00,x",
                "03/04/25,SYNTHETIC SALARY CREDIT,,5000.00,6900.00,y"));

        AnalysisView view = onlyAnalysisOf(user);
        assertThat(view.outcome()).isEqualTo("PARSED");
        assertThat(view.tableHeaders()).containsExactly(
                "Date", "Narration", "Withdrawal Amt.", "Deposit Amt.", "Closing Balance", extra);
        assertThat(view.unrecognisedHeaders()).containsExactly(extra);
        assertThat(storedHeadersOf(view.reference())).startsWith("[\"Date\",\"Narration\"");
    }

    @Test
    void aFailedReadRecordsTheHeaderRowItFound() throws Exception {
        User user = user();
        String extra = randomColumn();
        // A header the reader finds, with dates it cannot read: nothing stages.
        byte[] unread = csv(extra, "30th of Oct,SYNTHETIC SHOP,100.00,,1900.00,x",
                "31st of Oct,SYNTHETIC PAYEE,200.00,,1700.00,y");

        assertThatThrownBy(() -> importService.parseAndStageWithSession(user.getId(), "statement.csv", unread))
                .isInstanceOf(ApiException.class);

        AnalysisView view = onlyAnalysisOf(user);
        assertThat(view.outcome()).isEqualTo("FAILED");
        assertThat(view.tableHeaders()).contains("Date", "Narration", extra);
    }

    @Test
    void aFailedPdfReadRecordsTheHeaderRowItFound() throws Exception {
        User user = user();

        assertThatThrownBy(() -> importService.parseAndStagePdfWithSession(user.getId(), "statement.pdf",
                unreadPdf(), null)).isInstanceOf(ApiException.class);

        AnalysisView view = onlyAnalysisOf(user);
        assertThat(view.outcome()).isEqualTo("FAILED");
        assertThat(view.failureCode()).isEqualTo("IMPORT_NO_TRANSACTIONS_FOUND");
        assertThat(view.tableHeaders())
                .containsExactly("Date", "Transaction Details", "Deposits", "Withdrawals", "Balance");
        // And why its rows were not read -- the two things an engineer needs from a file that is gone.
        assertThat(view.unanchoredReasons()).isEqualTo(Map.of("UNANCHORED_DATE_UNPARSEABLE:99XX XX XXX", 2));
        assertThat(view.unanchoredRowCount()).isEqualTo(2);
    }

    @Test
    void aReadPdfRecordsTheRowsItCouldNotRead_byShapeAndNeverByValue() throws Exception {
        User user = user();

        importService.parseAndStagePdfWithSession(user.getId(), "statement.pdf",
                PdfFixtureBuilder.buildUnreadableAmountCellSample(), null);

        AnalysisView view = onlyAnalysisOf(user);
        assertThat(view.outcome()).isEqualTo("PARSED");
        assertThat(view.rowCount()).isEqualTo(3);
        assertThat(view.unanchoredReasons()).isEqualTo(Map.of("UNANCHORED_AMOUNT_UNPARSEABLE:9XX.XX", 1));
    }

    @Test
    void aFileWithNoTableRecordsNoHeaders() throws Exception {
        User user = user();

        assertThatThrownBy(() -> importService.parseAndStagePdfWithSession(user.getId(), "invoice.pdf",
                textPdf("TAX INVOICE", "Invoice No: INV-2026-0042", "Total Due 5,310.00"), null))
                .isInstanceOf(ApiException.class);

        AnalysisView view = onlyAnalysisOf(user);
        assertThat(view.tableHeaders()).isEmpty();
        assertThat(view.unrecognisedHeaders()).isEmpty();
        // Its lines are the document's text, not rows of a table that failed to read.
        assertThat(view.unanchoredReasons()).isEmpty();
        assertThat(storedHeadersOf(view.reference())).isNull();
    }

    @Test
    void theReviewQueueShowsTheFlaggedLayoutsHeaders() throws Exception {
        User user = user();
        String extra = randomColumn();
        byte[] unread = csv(extra, "30th of Oct,SYNTHETIC SHOP,100.00,,1900.00,x",
                "31st of Oct,SYNTHETIC PAYEE,200.00,,1700.00,y");
        assertThatThrownBy(() -> importService.parseAndStageWithSession(user.getId(), "statement.csv", unread))
                .isInstanceOf(ApiException.class);
        String fingerprint = onlyAnalysisOf(user).layoutFingerprint();

        LayoutCurationService.RegistryEntry entry = curationService.reviewQueue().stream()
                .filter(e -> e.fingerprint().equals(fingerprint)).findFirst().orElseThrow();
        assertThat(entry.headers()).isNotNull();
        assertThat(entry.headers().names()).contains("Date", "Narration", extra);
        assertThat(entry.headers().unrecognised()).containsExactly(extra);
        // Every other listing leaves it unchecked.
        assertThat(curationService.registry().stream().filter(e -> e.fingerprint().equals(fingerprint))
                .findFirst().orElseThrow().headers()).isNull();
    }

    @Test
    void deletingTheAccountClearsTheHeaders_andTheLayoutKeepsNone() throws Exception {
        User user = user();
        String extra = randomColumn();
        byte[] unread = csv(extra, "30th of Oct,SYNTHETIC SHOP,100.00,,1900.00,x",
                "31st of Oct,SYNTHETIC PAYEE,200.00,,1700.00,y");
        assertThatThrownBy(() -> importService.parseAndStageWithSession(user.getId(), "statement.csv", unread))
                .isInstanceOf(ApiException.class);
        AnalysisView before = onlyAnalysisOf(user);
        assertThat(before.tableHeaders()).isNotEmpty();

        // The account-deletion purge runs this inside its own transaction; a bare call has none.
        new TransactionTemplate(transactionManager)
                .executeWithoutResult(status -> analysisRepository.anonymizeByUserId(user.getId()));

        assertThat(storedHeadersOf(before.reference())).isNull();
        assertThat(reports.byReference(before.reference()).orElseThrow().tableHeaders()).isEmpty();
        // The layout's fingerprint stays (it is the evidence); its header names went with the account.
        assertThat(reports.headersOfLayout(before.layoutFingerprint())).isNull();
    }

    // --- PDF fixtures ----------------------------------------------------------------------------

    /** A ledger header the engine finds, with dates it cannot read (as DirectUploadReviewOfferIT). */
    private static byte[] unreadPdf() throws Exception {
        float[] xs = {40f, 120f, 330f, 410f, 490f};
        String[][] rows = {
                {"Date", "Transaction Details", "Deposits", "Withdrawals", "Balance"},
                {"30th of Oct", "NEFT FROM SAMPLE PAYER", "50,000.00", "", "58,000.00"},
                {"31st of Oct", "UPI SAMPLE PAYEE ONE", "", "1,000.00", "57,000.00"}};
        try (PDDocument d = new PDDocument()) {
            PDPage p = new PDPage();
            d.addPage(p);
            try (PDPageContentStream cs = new PDPageContentStream(d, p)) {
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                float y = 760;
                for (String[] row : rows) {
                    for (int i = 0; i < row.length; i++) {
                        if (row[i].isEmpty()) continue;
                        cs.beginText();
                        cs.newLineAtOffset(xs[i], y);
                        cs.showText(row[i]);
                        cs.endText();
                    }
                    y -= 14;
                }
            }
            return bytes(d);
        }
    }

    private static byte[] textPdf(String... lines) throws Exception {
        try (PDDocument d = new PDDocument()) {
            PDPage p = new PDPage();
            d.addPage(p);
            try (PDPageContentStream cs = new PDPageContentStream(d, p)) {
                cs.beginText();
                cs.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 10);
                cs.setLeading(14f);
                cs.newLineAtOffset(40, 780);
                for (String line : lines) {
                    cs.showText(line);
                    cs.newLine();
                }
                cs.endText();
            }
            return bytes(d);
        }
    }

    private static byte[] bytes(PDDocument d) throws Exception {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        d.save(o);
        return o.toByteArray();
    }
}
