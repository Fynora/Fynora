package com.finora.imports.convert;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.imports.TransactionNormalizer;
import com.finora.imports.pdf.PdfMetadataExtractor;
import com.finora.imports.pdf.PdfPreviewGenerator;
import com.finora.imports.pdf.PdfTableLocator;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.acquisition.NativePdfAcquirer;
import com.finora.imports.product.ProductAttributeExtractor;
import com.finora.imports.product.ProductDiscovery;
import com.finora.imports.trust.TrustPredicate;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A statement whose first or last payment was never read. Its rows still add up, because the opening
 * and closing balances are worked out from them, so only the balances the statement PRINTS can show
 * it. Before 2026-12-29 the mismatch was recorded and nothing acted on it: the converter gave the
 * file and an import went through, in every layout below.
 */
class PrintedBalanceMissingRowTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 10, 5);
    private static final float[] X = {40, 120, 330, 400, 470};
    private static final String[] HEADER = {"Date", "Description", "Debit", "Credit", "Balance"};
    private static final List<String[]> ROWS = List.of(
            line("02/09/2026", "UPI SAMPLE GROCER", "500.00", "", "9,500.00"),
            line("05/09/2026", "SALARY SAMPLE CO", "", "20,000.00", "29,500.00"),
            line("09/09/2026", "UPI SAMPLE CAFE", "250.00", "", "29,250.00"),
            line("20/09/2026", "RENT SAMPLE", "9,250.00", "", "20,000.00"),
            line("28/09/2026", "UPI SAMPLE FUEL", "1,000.00", "", "19,000.00"));

    enum Layout {
        LINES(false, line("Opening Balance", "10,000.00"), line("Closing Balance", "19,000.00")),
        LINES_BELOW(true, line("Opening Balance", "10,000.00"), line("Closing Balance", "19,000.00")),
        GRID(false, line("Opening Balance", "", "Total Debits", "Total Credits", "Closing Balance"),
                line("10,000.00", "", "11,000.00", "20,000.00", "19,000.00")),
        GRID_BELOW(true, line("Opening Balance", "", "Total Debits", "Total Credits", "Closing Balance"),
                line("10,000.00", "", "11,000.00", "20,000.00", "19,000.00")),
        ONE_TEXT(false, line("Opening Balance: 10,000.00   Closing Balance: 19,000.00")),
        ONE_TEXT_EACH(false, line("Opening Balance: 10,000.00"), line("Closing Balance: 19,000.00")),
        ONE_TEXT_EACH_BELOW(true, line("Opening Balance: 10,000.00"), line("Closing Balance: 19,000.00"));

        final boolean below;
        final List<String[]> balances;

        Layout(boolean below, String[]... balances) {
            this.below = below;
            this.balances = List.of(balances);
        }
    }

    @ParameterizedTest
    @EnumSource(Layout.class)
    void everyPaymentRead_isConfirmed(Layout layout) throws Exception {
        assertConfirmed(layout, ROWS, true);
        List<String[]> newestFirst = new ArrayList<>(ROWS);
        Collections.reverse(newestFirst);
        assertConfirmed(layout, newestFirst, true);
    }

    @ParameterizedTest
    @EnumSource(Layout.class)
    void theFirstOrLastPaymentMissing_isHeldAndGivesNoFile(Layout layout) throws Exception {
        assertConfirmed(layout, ROWS.subList(1, 5), false);
        assertConfirmed(layout, ROWS.subList(0, 4), false);
        assertConfirmed(layout, ROWS.subList(1, 4), false);
        List<String[]> newestFirst = new ArrayList<>(ROWS.subList(0, 4));
        Collections.reverse(newestFirst);
        assertConfirmed(layout, newestFirst, false);
    }

    private static void assertConfirmed(Layout layout, List<String[]> rows, boolean confirmed) throws Exception {
        List<StagedAccountSection> sections = new PdfPreviewGenerator(new NativePdfAcquirer(new PdfTextExtractor()),
                new PdfTableLocator(), new PdfMetadataExtractor(), TransactionNormalizer.withoutAccount(),
                ProductDiscovery.standard(), new ProductAttributeExtractor(), StatementConversionServiceTest.verifier(),
                null).generateSectionsWithContext(null, "s.pdf", statement(layout, rows), null).sections();
        assertThat(sections).hasSize(1);
        assertThat(sections.get(0).rows()).hasSameSizeAs(rows);
        var period = new LocalDate[]{sections.get(0).detectedAccount().statementPeriodStart(),
                sections.get(0).detectedAccount().statementPeriodEnd()};
        var hold = TrustPredicate.evaluate(List.of(sections.get(0).verification()), Collections.singletonList(period), TODAY);

        assertThat(hold.hold()).as("import held").isEqualTo(!confirmed);
        assertThat(AmountsConfirmed.of(sections, TODAY).confirmed()).as("converter gives the file").isEqualTo(confirmed);
        if (!confirmed) {
            assertThat(hold.categories()).contains(TrustPredicate.Category.STATEMENT_TOTALS_DISAGREE);
        }
    }

    private static byte[] statement(Layout layout, List<String[]> rows) throws Exception {
        List<String[]> lines = new ArrayList<>(List.of(line("Sample Bank Savings Account Statement"),
                line("Account Number: XXXXXX1234"), line("Statement Period: 01/09/2026 to 30/09/2026")));
        if (!layout.below) {
            lines.addAll(layout.balances);
            lines.add(line());
            lines.add(line());
        }
        lines.add(HEADER);
        lines.addAll(rows);
        if (layout.below) {
            lines.addAll(List.of(line(), line(), line()));
            lines.addAll(layout.balances);
        }
        try (PDDocument document = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                float y = 790;
                for (String[] cells : lines) {
                    for (int i = 0; i < cells.length; i++) {
                        if (cells[i].isEmpty()) continue;
                        content.beginText();
                        content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 9);
                        content.newLineAtOffset(X[i], y);
                        content.showText(cells[i]);
                        content.endText();
                    }
                    y -= 16;
                }
            }
            document.save(out);
            return out.toByteArray();
        }
    }

    private static String[] line(String... cells) {
        return cells;
    }
}
