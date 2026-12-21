package com.finora.imports;

import com.finora.imports.blanked.BlankedCopy;
import com.finora.imports.blanked.BlankedCopyService;
import com.finora.imports.blanked.StaffStatementContent;
import com.finora.imports.pdf.PdfTableLocator;
import com.finora.imports.pdf.PositionedText;
import com.finora.imports.pdf.trace.PdfTraceRedactor;
import com.finora.imports.pdf.trace.TraceFormat;
import com.finora.observability.BlankedCopyMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The blanked copy of a statement with two accounts locates the same sections as the statement.
 *
 * <p>The layout of a real Punjab National Bank statement: a deposit summary naming both accounts,
 * the savings ledger, then the second account's ledger with no transactions, each ledger opened by
 * an "Account Number" line. Up to redactor version 6 both 16-digit account numbers became the same
 * sixteen 9s in the copy, so the second ledger's "Account Number" line read as the savings ledger's
 * repeated on a new page: the second ledger merged into the savings section, and the copy located
 * one section fewer than the statement. From version 7 the second number keeps its own placeholder.
 *
 * <p>Every value here is invented.
 */
class BlankedCopyTwoAccountTest {

    private static final PDType1Font FONT = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    private static final float SIZE = 7f;
    private static final String SAVINGS = "1000000000000001";  // synthetic-ok: invented account number
    private static final String CURRENT = "2000000000000002";  // synthetic-ok: invented account number

    @Test
    void theCopyLocatesTheSameSections_withTheSameRowsInEach() throws Exception {
        byte[] pdf = statement();
        List<PositionedText> real = PdfGeneratorTestSupport.generator().acquire(pdf, null).runs();
        BlankedCopy copy = service().make(new StaffStatementContent("HLD-2026-000001", "PDF", pdf));
        List<PositionedText> copyRuns = TraceFormat.parse(copy.trace());

        List<Integer> realRows = rowsPerSection(real);
        assertThat(realRows).as("the statement: deposit summary, savings ledger, second ledger").hasSize(3);
        assertThat(rowsPerSection(copyRuns)).isEqualTo(realRows);
    }

    @Test
    void theCopyShowsTwoDifferentAccountNumbers_neitherOfThemReal() throws Exception {
        byte[] pdf = statement();
        String trace = service().make(new StaffStatementContent("HLD-2026-000001", "PDF", pdf)).trace();

        assertThat(trace).doesNotContain(SAVINGS).doesNotContain(CURRENT);
        assertThat(trace).contains("9999999999999999").contains("9999999999999991");
    }

    /** The same copy with its placeholders read back as 9s is what version 6 wrote: it merges the
     *  second ledger into the savings section. This pins that the layout above exercises the fault. */
    @Test
    void theSameCopyWithEveryNumberAllNines_mergesTheSecondLedger() throws Exception {
        byte[] pdf = statement();
        List<PositionedText> copyRuns = TraceFormat.parse(
                service().make(new StaffStatementContent("HLD-2026-000001", "PDF", pdf)).trace());
        List<PositionedText> allNines = copyRuns.stream()
                .map(r -> new PositionedText(PdfTraceRedactor.withoutPlaceholders(r.text()), r.x(), r.y(), r.pageIndex(), r.width()))
                .toList();

        assertThat(rowsPerSection(allNines)).hasSize(2);
    }

    /** Past the privacy checks, and the copy reads the same as the statement: sections, rows,
     *  balances and descriptions (the placeholders in the copy's UPI references included). */
    @Test
    void theCopyIsNotRefused_andReadsTheSameAsTheStatement() throws Exception {
        BlankedCopy copy = service().make(new StaffStatementContent("HLD-2026-000001", "PDF", statement()));

        assertThat(copy.differences()).isEmpty();
        assertThat(copy.check()).isEqualTo(BlankedCopy.Check.MATCHES);
    }

    private static List<Integer> rowsPerSection(List<PositionedText> runs) {
        return new PdfTableLocator().locateAll(runs).sections().stream().map(s -> s.rows().size()).toList();
    }

    private static BlankedCopyService service() {
        return new BlankedCopyService(PdfGeneratorTestSupport.generator(), new BlankedCopyMetrics(new SimpleMeterRegistry()),
                new com.finora.imports.pdf.LocalStatementPdfChecks(),
                Clock.fixed(Instant.parse("2026-12-21T10:00:00Z"), ZoneOffset.UTC));
    }

    private static byte[] statement() throws Exception {
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            try (PDPageContentStream c = new PDPageContentStream(document, page)) {
                c.setFont(FONT, SIZE);
                float y = 800f;
                left(c, 38, y, "Name & Address :"); left(c, 300, y, "Branch :"); y -= 10;
                left(c, 38, y, "SYNTHETIC CUSTOMER"); y -= 10;
                left(c, 38, y, "IFSC : PUNB0XXXXXX"); y -= 16;
                left(c, 38, y, "Statement Period : 01-Nov-2026 to 30-Nov-2026"); y -= 18;
                // The deposit summary above the ledgers.
                left(c, 50, y, "Deposit Account SUMMARY"); y -= 12;
                left(c, 60, y, "Account No"); left(c, 125, y, "TYPE of Facility"); left(c, 210, y, "Deposit");
                left(c, 270, y, "Period/No of"); left(c, 330, y, "Date of"); left(c, 400, y, "Balance");
                left(c, 450, y, "Interest Rate"); left(c, 510, y, "Nomination"); y -= 8;
                left(c, 125, y, "availed"); left(c, 205, y, "Amt/Installmen"); left(c, 270, y, "Installments");
                left(c, 330, y, "Maturity"); left(c, 515, y, "Available"); y -= 8;
                left(c, 215, y, "t"); y -= 10;
                left(c, 38, y, SAVINGS); left(c, 110, y, "SBA"); right(c, 424, y, "1500.00");
                right(c, 470, y, "2.50"); y -= 10;
                left(c, 38, y, CURRENT); left(c, 110, y, "CAA"); right(c, 424, y, "0.00");
                right(c, 470, y, "0.00"); y -= 22;
                // The savings ledger.
                left(c, 40, y, "Account Number");
                left(c, 109, y, SAVINGS + "  (SAVINGS FUND GENERAL)   SYNTHETIC CUSTOMER"); y -= 10;
                header(c, y); y -= 10;
                left(c, 109, y, "Opening Balance"); right(c, 559, y, "10000.00CR."); y -= 10;
                txn(c, y, "01-Nov-2026", "UPI/CR/100000000001/SYNTH A/UTIB/synth@okaxis/P", "", "500.00", "10500.00CR."); y -= 10;
                txn(c, y, "02-Nov-2026", "UPI/DR/100000000002/SYNTH B/SBIN/synth@ybl/S", "2000.00", "", "8500.00CR."); y -= 10;
                txn(c, y, "15-Nov-2026", "ACH/SYNTHETIC CLEARING/00001", "1000.00", "", "7500.00CR."); y -= 10;
                txn(c, y, "30-Nov-2026", "UPI/DR/100000000003/SYNTH C/HDFC/synth@paytm/S", "6000.00", "", "1500.00CR."); y -= 10;
                right(c, 487, y, "Closing Balance"); right(c, 559, y, "1500.00CR."); y -= 12;
                // The second account's ledger, with no transactions.
                left(c, 40, y, "Account Number");
                left(c, 109, y, CURRENT + "  (CA NATIONAL MOBILITY CARD)   SYNTHETIC CUSTOMER"); y -= 10;
                header(c, y); y -= 10;
                left(c, 109, y, "Opening Balance"); right(c, 559, y, "0.00CR."); y -= 20;
                right(c, 487, y, "Closing Balance"); right(c, 559, y, "0.00CR."); y -= 18;
                left(c, 38, y, "Total relationship value of customer with bank as on 30-Nov-2026"); y -= 12;
                left(c, 200, y, "Asset"); left(c, 290, y, "Liablity"); y -= 10;
                left(c, 190, y, "1500.00"); left(c, 280, y, "0.00");
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        }
    }

    private static void header(PDPageContentStream c, float y) throws Exception {
        left(c, 66, y, "Date"); left(c, 215, y, "Particulars"); left(c, 353, y, "Cheque No.");
        left(c, 398, y, "Withdrawal"); left(c, 452, y, "Deposit"); left(c, 510, y, "Balance");
    }

    private static void txn(PDPageContentStream c, float y, String date, String narration, String withdrawal,
                            String deposit, String balance) throws Exception {
        left(c, 38, y, date); left(c, 109, y, narration);
        if (!withdrawal.isEmpty()) right(c, 437, y, withdrawal);
        if (!deposit.isEmpty()) right(c, 487, y, deposit);
        right(c, 559, y, balance);
    }

    private static void left(PDPageContentStream c, float x, float y, String s) throws Exception {
        c.beginText(); c.newLineAtOffset(x, y); c.showText(s); c.endText();
    }

    private static void right(PDPageContentStream c, float xRight, float y, String s) throws Exception {
        left(c, xRight - FONT.getStringWidth(s) / 1000f * SIZE, y, s);
    }
}
