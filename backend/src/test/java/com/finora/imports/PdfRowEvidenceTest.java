package com.finora.imports;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.imports.pdf.PdfPreviewGenerator;
import com.finora.imports.pdf.PdfTableLocator;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * What a PDF says about the rows it did not stage -- the PDF twin of {@link CsvRowEvidenceTest}.
 *
 * <p>The histogram used to hold only the lines {@link PdfTableLocator} abandoned. A located row the
 * generator could not read was listed as unparseable and counted nowhere, so a statement with most
 * of its rows unread showed "0 unmatched lines" in Layout Studio. Every value below is invented.
 */
class PdfRowEvidenceTest {

    private static final String[] HEADER = {"Date", "Description", "Debit", "Credit", "Balance"};

    /** One printed line per entry, 14pt apart, on one A4 page. */
    private static byte[] pdf(String[]... lines) throws Exception {
        float[] column = {50f, 130f, 300f, 380f, 460f};
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 9f);
                float y = 770f;
                for (String[] cells : lines) {
                    for (int i = 0; i < cells.length; i++) {
                        if (cells[i].isEmpty()) continue;
                        content.beginText();
                        content.newLineAtOffset(column[i], y);
                        content.showText(cells[i]);
                        content.endText();
                    }
                    y -= 14f;
                }
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            return out.toByteArray();
        }
    }

    private static PdfPreviewGenerator.PdfGenerationResult read(byte[] bytes) throws Exception {
        return PdfGeneratorTestSupport.generator()
                .generateSectionsWithContext(UUID.randomUUID(), "synthetic.pdf", bytes, null);
    }

    private static int staged(PdfPreviewGenerator.PdfGenerationResult result) {
        return result.sections().stream().mapToInt(s -> s.rows().size()).sum();
    }

    private static int unparseable(PdfPreviewGenerator.PdfGenerationResult result) {
        return result.sections().stream().map(StagedAccountSection::unparseableRows)
                .mapToInt(rows -> rows == null ? 0 : rows.size()).sum();
    }

    private static int total(Map<String, Integer> histogram) {
        return histogram.values().stream().mapToInt(Integer::intValue).sum();
    }

    @Test
    void everyUnreadRowOfTheTableIsCountedByReason() throws Exception {
        var result = read(pdf(HEADER,
                new String[] {"01/07/2026", "SYNTHETIC SHOP ONE", "100.00", "", "9900.00"},
                new String[] {"02/07/2026", "SYNTHETIC SHOP TWO", "200.00/-", "", ""},
                new String[] {"03/07/2026", "SYNTHETIC SHOP THREE", "", "", ""},
                new String[] {"04/07/2026", "SYNTHETIC SHOP FOUR", "300.00/-", "", "9400.00"},
                new String[] {"05/07/2026", "SYNTHETIC SHOP FIVE", "400.00", "", "9000.00"}));

        assertThat(staged(result)).isEqualTo(2);
        assertThat(unparseable(result)).isEqualTo(3);
        // Two faults: an amount no number format accepts (one row with no balance, one with), and a
        // dated row with nothing under any amount column.
        assertThat(result.documentContext().unanchoredReasons()).containsExactlyInAnyOrderEntriesOf(Map.of(
                "UNANCHORED_AMOUNT_UNPARSEABLE:999.99/-", 2,
                TransactionNormalizer.REASON_AMOUNT_COLUMN_EMPTY, 1));
    }

    /** A PDF row holds only the cells that had text, so on its own it cannot say whether the blank
     *  column exists. The table's header can. */
    @Test
    void aBlankCellIsNotReportedAsAMissingColumn() throws Exception {
        var result = read(pdf(HEADER,
                new String[] {"01/07/2026", "SYNTHETIC SHOP ONE", "", "", ""},
                new String[] {"02/07/2026", "SYNTHETIC SHOP TWO", "", "", ""}));

        assertThat(unparseable(result)).isEqualTo(2);
        assertThat(result.documentContext().unanchoredReasons())
                .isEqualTo(Map.of(TransactionNormalizer.REASON_AMOUNT_COLUMN_EMPTY, 2));
    }

    @Test
    void aFullyReadTableCountsNothing() throws Exception {
        var result = read(pdf(HEADER,
                new String[] {"01/07/2026", "SYNTHETIC SHOP ONE", "100.00", "", "9900.00"},
                new String[] {"02/07/2026", "SYNTHETIC SHOP TWO", "200.00", "", "9700.00"}));

        assertThat(staged(result)).isEqualTo(2);
        assertThat(result.documentContext().unanchoredReasons()).isEmpty();
    }

    @Test
    void aValueUnderAnUnknownColumnIsCountedUnderItsOwnReason() throws Exception {
        var result = read(pdf(new String[] {"Date", "Description", "Debit", "Settled", "Balance"},
                new String[] {"01/07/2026", "SYNTHETIC SHOP ONE", "100.00", "", "9900.00"},
                new String[] {"02/07/2026", "SYNTHETIC SHOP TWO", "", "250.00", "9650.00"},
                new String[] {"03/07/2026", "SYNTHETIC SHOP THREE", "300.00", "", "9350.00"}));

        assertThat(staged(result)).isEqualTo(2);
        assertThat(result.documentContext().unanchoredReasons())
                .isEqualTo(Map.of(PreviewGenerator.REASON_UNRECOGNIZED_COLUMN_VALUE, 1));
    }

    @Test
    void aRowWhoseBalanceMovedWithNoAmountIsCountedUnderItsOwnReason() throws Exception {
        var result = read(PdfFixtureBuilder.buildAmountOnLastLineSample());

        assertThat(result.documentContext().unanchoredReasons())
                .containsEntry("UNANCHORED_BALANCE_MOVED_WITHOUT_AN_AMOUNT", 1);
    }

    @Test
    void aDocumentWithNoTableShowsItsTextButCountsNoUnreadRow() throws Exception {
        var result = read(pdf(
                new String[] {"SYNTHETIC LETTER"},
                new String[] {"This page has no table of transactions."}));

        assertThat(staged(result)).isZero();
        assertThat(unparseable(result)).isEqualTo(2);
        assertThat(result.documentContext().unanchoredReasons()).isEmpty();
    }

    /** Over every synthetic statement layout: the histogram is exactly the lines the locator abandoned
     *  plus the rows set aside, so nothing is missed and nothing is counted twice. */
    @Test
    void theCountIsTheAbandonedLinesPlusTheUnreadRows_onEveryFixture() throws Exception {
        int withUnreadRows = 0;
        for (Method method : PdfFixtureBuilder.class.getDeclaredMethods()) {
            if (!Modifier.isPublic(method.getModifiers()) || !Modifier.isStatic(method.getModifiers())
                    || method.getParameterCount() != 0 || method.getReturnType() != byte[].class) continue;
            byte[] bytes = (byte[]) method.invoke(null);
            PdfPreviewGenerator.PdfGenerationResult result;
            List<com.finora.imports.pdf.PositionedText> runs;
            try {
                runs = new PdfTextExtractor().extract(bytes);
                result = read(bytes);
            } catch (com.finora.exception.ApiException unreadable) {
                continue; // locked or damaged on purpose
            }
            DocumentContext locatorOnly = new DocumentContext("PDF", "PdfTableLocator");
            boolean tableFound = !new PdfTableLocator().locateAll(runs, locatorOnly).sections().isEmpty();
            if (!tableFound) continue;

            int unread = unparseable(result);
            if (unread > 0) withUnreadRows++;
            Map<String, Integer> histogram = result.documentContext().unanchoredReasons();
            assertThat(total(histogram)).as(method.getName())
                    .isEqualTo(total(locatorOnly.unanchoredReasons()) + unread);
            assertThat(histogram.keySet()).as("%s: reasons and shapes only, never a cell", method.getName())
                    .allSatisfy(key -> assertThat(key)
                            .matches("UNANCHORED_[A-Z_]+(:[^\\p{Ll}0-8A-WYZ]*)?"));
        }
        assertThat(withUnreadRows).as("fixtures that exercise the new counting").isGreaterThan(5);
    }
}
