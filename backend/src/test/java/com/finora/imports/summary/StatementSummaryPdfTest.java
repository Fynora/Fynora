package com.finora.imports.summary;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Lays out synthetic statements and reads the text back out of the PDF.
 *
 * <p>Isolated: two tests here time the build. The unit suite runs test classes side by side
 * (junit-platform.properties), and with the CPU shared the same 20,000-row build measured 0.5 s
 * alone, 3.8 s inside the full suite on a 10-core Mac and 11.7 s on a 4-core CI runner. Run alone,
 * the limits measure the PDF code, not the other tests.
 */
@Isolated
class StatementSummaryPdfTest {

    private static final LocalDate MADE_ON = LocalDate.parse("2026-12-21");
    private final StatementSummaryPdf pdf = new StatementSummaryPdf(
            bytes("fonts/Inter-Regular.ttf"), bytes("fonts/Inter-Bold.ttf"), bytes("fonts/Manrope-ExtraBold.ttf"),
            bytes("branding/fynora-mark.png"));

    private static byte[] bytes(String path) {
        try (InputStream in = new ClassPathResource(path).getInputStream()) {
            return in.readAllBytes();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    private static StatementSummaryPdf.Row out(String date, String description, String merchant, String category, String amount) {
        return new StatementSummaryPdf.Row(LocalDate.parse(date), description, merchant, category, new BigDecimal(amount), false);
    }

    private static StatementSummaryPdf.Row in(String date, String description, String amount) {
        return new StatementSummaryPdf.Row(LocalDate.parse(date), description, null, "Salary", new BigDecimal(amount), true);
    }

    private static StatementSummaryPdf.Content savings(BigDecimal opening, BigDecimal closing,
                                                       List<StatementSummaryPdf.Row> rows,
                                                       List<StatementSummaryPdf.CategoryLine> categories) {
        return new StatementSummaryPdf.Content("Axis Savings \u2022\u20221234", "Nov 2026 statement", "Axis salary account",
                "Axis Bank", LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), false,
                opening, closing, null, null, rows, categories, MADE_ON, "PLUS", false);
    }

    private static String textOf(byte[] bytes) throws IOException {
        try (PDDocument doc = Loader.loadPDF(bytes)) {
            // One line: figure cards put the label above the value, and rows wrap; reading order is
            // still label then value, which is what these checks are about.
            return new PDFTextStripper().getText(doc).replaceAll("\\s+", " ");
        }
    }

    @Test
    void savingsSummary_showsNameNoticeFiguresAndRows() throws IOException {
        List<StatementSummaryPdf.Row> rows = List.of(
                in("2026-11-01", "SALARY CREDIT SYNTHETIC EMPLOYER", "123456.78"),
                out("2026-11-03", "UPI/SYNTHETIC GROCER/PAYMENT", null, "Groceries", "2500.00"),
                out("2026-11-05", "POS SYNTHETIC CAFE", null, "Food", "350.50"));
        String text = textOf(pdf.render(savings(new BigDecimal("1000.00"), new BigDecimal("121606.28"), rows,
                List.of(new StatementSummaryPdf.CategoryLine("Groceries", new BigDecimal("2500.00")),
                        new StatementSummaryPdf.CategoryLine("Food", new BigDecimal("350.50"))))));

        assertThat(text).contains("STATEMENT SUMMARY PLUS", "Axis Savings \u2022\u20221234", "Nov 2026 statement",
                "Axis salary account", "1 Nov 2026 \u2013 30 Nov 2026");
        assertThat(text).contains("Fynora summary. Made from the transactions in Fynora for the statement "
                + "you uploaded, including any changes you made. Not issued or checked by Axis Bank. For an official "
                + "statement, use the original file or ask your bank.");
        assertThat(text).contains("AS SHOWN ON YOUR STATEMENT", "Opening balance", "\u20B91,000.00",
                "Closing balance", "\u20B91,21,606.28");
        assertThat(text).contains("FROM YOUR TRANSACTIONS IN FYNORA", "Money in", "\u20B91,23,456.78",
                "Money out", "\u20B92,850.50", "Transactions");
        assertThat(text).contains("WHERE THE MONEY WENT", "Groceries", "\u20B92,500.00");
        assertThat(text).contains("1 Nov 2026", "SALARY CREDIT SYNTHETIC EMPLOYER", "+\u20B91,23,456.78",
                "UPI/SYNTHETIC GROCER/PAYMENT", "-\u20B92,500.00", "-\u20B9350.50");
        // Balanced: 1,000.00 + 1,23,456.78 - 2,850.50 = 1,21,606.28.
        assertThat(text).doesNotContain(StatementSummaryPdf.DIFFERENCE_NOTE_START);
        assertThat(text).contains("Made by Fynora from your statement on 21 Dec 2026 \u00B7 fynora.net \u00B7 page 1 of 1");
    }

    @Test
    void aZeroRow_hasNoSign() throws IOException {
        // Imports keep ₹0.00 rows (a reversed charge, a zero-value notice). Such a row is neither
        // money in nor money out, so it carries no + or -.
        List<StatementSummaryPdf.Row> rows = List.of(
                out("2026-11-03", "SYNTHETIC ZERO CHARGE", null, "Fees", "0.00"),
                in("2026-11-04", "SYNTHETIC ZERO CREDIT", "0"));
        String text = textOf(pdf.render(savings(null, null, rows, List.of())));
        assertThat(text).contains("SYNTHETIC ZERO CHARGE Fees ₹0.00", "SYNTHETIC ZERO CREDIT Salary ₹0.00");
        assertThat(text).doesNotContain("-₹0.00", "+₹0.00");
    }

    @Test
    void rowsInStatementOrder() throws IOException {
        List<StatementSummaryPdf.Row> rows = List.of(
                out("2026-11-09", "SYNTHETIC ROW ALPHA", null, "Food", "1.00"),
                out("2026-11-02", "SYNTHETIC ROW BETA", null, "Food", "2.00"),
                out("2026-11-05", "SYNTHETIC ROW GAMMA", null, "Food", "3.00"));
        String text = textOf(pdf.render(savings(null, null, rows, List.of())));
        assertThat(text.indexOf("ALPHA")).isLessThan(text.indexOf("BETA"));
        assertThat(text.indexOf("BETA")).isLessThan(text.indexOf("GAMMA"));
    }

    @Test
    void missingStatementFigures_sayNotOnStatement_neverZero() throws IOException {
        String text = textOf(pdf.render(savings(null, null, List.of(out("2026-11-03", "SYNTHETIC SHOP", null, "Food", "10.00")),
                List.of())));
        assertThat(text).contains("Opening balance Not on statement", "Closing balance Not on statement");
        assertThat(text).doesNotContain("Opening balance \u20B90.00").doesNotContain("Closing balance \u20B90.00").doesNotContain(StatementSummaryPdf.DIFFERENCE_NOTE_START);
    }

    @Test
    void figuresThatDoNotAddUp_areNoted() throws IOException {
        String text = textOf(pdf.render(savings(new BigDecimal("1000.00"), new BigDecimal("900.00"),
                List.of(out("2026-11-03", "SYNTHETIC SHOP", null, "Food", "50.00")), List.of())));
        assertThat(text).contains(StatementSummaryPdf.DIFFERENCE_NOTE_START
                + " on your statement (a difference of \u20B950.00).");
    }

    @Test
    void creditCard_showsTotalDueAndDueDate_andNoBalanceNote() throws IOException {
        StatementSummaryPdf.Content card = new StatementSummaryPdf.Content("Axis Credit Card \u2022\u20221234",
                "Nov 2026 statement", "Axis card", "Axis Bank", LocalDate.parse("2026-10-24"), LocalDate.parse("2026-11-22"),
                true, new BigDecimal("100.00"), new BigDecimal("5.00"), new BigDecimal("12345.00"), LocalDate.parse("2026-12-12"),
                List.of(out("2026-11-01", "SYNTHETIC CARD SPEND", null, "Shopping", "12345.00")), List.of(), MADE_ON, "PREMIUM", false);
        String text = textOf(pdf.render(card));
        assertThat(text).contains("Total amount due \u20B912,345.00", "Payment due date 12 Dec 2026");
        assertThat(text).contains("STATEMENT SUMMARY PREMIUM").doesNotContain("PLUS");
        assertThat(text).doesNotContain("Opening balance").doesNotContain(StatementSummaryPdf.DIFFERENCE_NOTE_START);

        StatementSummaryPdf.Content cardNoFigures = new StatementSummaryPdf.Content("Axis Credit Card", "Uploaded Dec 2026",
                "Axis card", "Axis Bank", null, null, true, null, null, null, null, List.of(), List.of(), MADE_ON, null, false);
        String none = textOf(pdf.render(cardNoFigures));
        assertThat(none).contains("Total amount due Not on statement", "Payment due date Not on statement",
                "STATEMENT PERIOD Not on statement", "No transactions on this statement.", "No spending on this statement.");
    }

    @Test
    void unknownBank_saysYourBank() throws IOException {
        StatementSummaryPdf.Content c = new StatementSummaryPdf.Content("Savings \u2022\u20221234", "Nov 2026 statement",
                "Account", null, LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), false,
                null, null, null, null, List.of(), List.of(), MADE_ON, null, false);
        String text = textOf(pdf.render(c));
        assertThat(text).contains("Not issued or checked by your bank.");
        // No plan code the badge knows: no badge, never a wrong one.
        assertThat(text).doesNotContain("PLUS").doesNotContain("PREMIUM");
    }

    @Test
    void textTheFontCannotDraw_fallsBackToMerchant_elseIsMarked_neverDropped() throws IOException {
        List<StatementSummaryPdf.Row> rows = List.of(
                // Devanagari description, English merchant: the merchant is printed.
                out("2026-11-02", "\u0915\u093F\u0930\u093E\u0928\u093E \u0926\u0941\u0915\u093E\u0928", "Synthetic Kirana",
                        "Groceries", "10.00"),
                // Emoji inside an otherwise drawable description, no merchant: drawable part plus the mark.
                out("2026-11-03", "SYNTHETIC GIFT \uD83C\uDF81 SHOP", null, "Gifts", "20.00"),
                // Nothing drawable at all: the mark alone.
                out("2026-11-04", "\u0915\u093F\u0930\u093E\u0928\u093E", null, "Groceries", "30.00"));
        String text = textOf(pdf.render(savings(null, null, rows,
                List.of(new StatementSummaryPdf.CategoryLine("\u0916\u093E\u0928\u093E", new BigDecimal("60.00"))))));
        assertThat(text).contains("Synthetic Kirana");
        assertThat(text).contains("SYNTHETIC GIFT SHOP " + StatementSummaryPdf.NOT_DRAWN_MARK);
        assertThat(countOf(text, StatementSummaryPdf.NOT_DRAWN_MARK)).isGreaterThanOrEqualTo(3);
        assertThat(text).doesNotContain("\u0915");
    }

    @Test
    void controlCharactersInText_becomeSpaces() throws IOException {
        String text = textOf(pdf.render(savings(null, null,
                List.of(out("2026-11-02", "SYNTHETIC\r\nLINE\tBREAK", null, "Food", "1.00")), List.of())));
        assertThat(text).contains("SYNTHETIC LINE BREAK");
    }

    @Test
    void veryLongDescription_isCutWithTheMark() throws IOException {
        String longText = "SYNTHETIC ".repeat(80).strip();
        String text = textOf(pdf.render(savings(null, null, List.of(out("2026-11-02", longText, null, "Food", "1.00")),
                List.of())));
        assertThat(text).contains("\u2026 " + StatementSummaryPdf.NOT_DRAWN_MARK);
    }

    @Test
    void moreThanSixCategories_pointsToTheApp() throws IOException {
        List<StatementSummaryPdf.CategoryLine> categories = new ArrayList<>();
        for (int i = 0; i < 9; i++) categories.add(new StatementSummaryPdf.CategoryLine("Synthetic category " + i, new BigDecimal(100 - i)));
        String text = textOf(pdf.render(savings(null, null, List.of(), categories)));
        assertThat(text).contains("Synthetic category 5").doesNotContain("Synthetic category 6");
        assertThat(text).contains("And 3 more in the app.");
    }

    @Test
    void thousandRows_spanPages_everyPageNumbered_fontsEmbedded_inTime() throws IOException {
        List<StatementSummaryPdf.Row> rows = new ArrayList<>();
        for (int i = 0; i < 1000; i++) {
            rows.add(out("2026-11-01", "UPI/SYNTHETIC MERCHANT " + i + "/PAYMENT FOR ORDER REF " + (100000 + i), null,
                    "Shopping", "199.00"));
        }
        long started = System.nanoTime();
        byte[] bytes = pdf.render(savings(null, null, rows, List.of()));
        long ms = (System.nanoTime() - started) / 1_000_000;
        System.out.println("summary-pdf 1000 rows: ms=" + ms + " bytes=" + bytes.length);
        assertThat(ms).isLessThan(5_000);

        try (PDDocument doc = Loader.loadPDF(bytes)) {
            int pages = doc.getNumberOfPages();
            assertThat(pages).isGreaterThan(10);
            String text = new PDFTextStripper().getText(doc).replaceAll("\\s+", " ");
            for (int p = 1; p <= pages; p++) assertThat(text).contains("page " + p + " of " + pages);
            // The last row made it (descriptions wrap, so the two halves are checked apart).
            assertThat(text).contains("UPI/SYNTHETIC MERCHANT 999/PAYMENT", "100999");
            assertThat(text).contains("Money out \u20B91,99,000.00");
            // Every font on the first page (text, bold, headings) is embedded, so it looks the same
            // on any reader.
            int fonts = 0;
            for (var name : doc.getPage(0).getResources().getFontNames()) {
                assertThat(doc.getPage(0).getResources().getFont(name).isEmbedded()).isTrue();
                fonts++;
            }
            assertThat(fonts).isEqualTo(3);
            assertThat(doc.getDocumentInformation().getProducer()).isEqualTo("Fynora");
        }
    }

    @Test
    void theLargestAllowedStatement_isBuiltInTime() throws IOException {
        List<StatementSummaryPdf.Row> rows = new ArrayList<>();
        for (int i = 0; i < StatementSummaryPdfService.MAX_ROWS; i++) {
            rows.add(out("2026-11-01", "SYNTHETIC ROW " + i, null, "Shopping", "1.00"));
        }
        long started = System.nanoTime();
        byte[] bytes = pdf.render(savings(null, null, rows, List.of()));
        long ms = (System.nanoTime() - started) / 1_000_000;
        System.out.println("summary-pdf " + rows.size() + " rows: ms=" + ms + " bytes=" + bytes.length);
        assertThat(ms).isLessThan(5_000);
        try (PDDocument doc = Loader.loadPDF(bytes)) {
            String last = new PDFTextStripper() {{ setStartPage(doc.getNumberOfPages()); }}.getText(doc);
            assertThat(last).contains("SYNTHETIC ROW " + (StatementSummaryPdfService.MAX_ROWS - 1));
        }
    }

    private static int countOf(String text, String needle) {
        Matcher m = Pattern.compile(Pattern.quote(needle)).matcher(text);
        int n = 0;
        while (m.find()) n++;
        return n;
    }

    @Test
    void aReplacedStatement_saysSo_andNeverClaimsNoSpending() throws IOException {
        StatementSummaryPdf.Content c = new StatementSummaryPdf.Content("Axis Savings \u2022\u20221234",
                "Nov 2026 statement \u00B7 Replaced", "Axis salary account", "Axis Bank",
                LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), false, null, null, null, null,
                List.of(out("2026-11-02", "SYNTHETIC SHOP", null, "Shopping", "500.00")), List.of(), MADE_ON, "PLUS", true);
        String text = textOf(pdf.render(c));
        assertThat(text).contains(StatementSummaryPdf.REPLACED_NOTE, "Not counted: this statement was replaced by a later upload.",
                "SYNTHETIC SHOP");
        assertThat(text).doesNotContain("No spending on this statement.");
    }
}
