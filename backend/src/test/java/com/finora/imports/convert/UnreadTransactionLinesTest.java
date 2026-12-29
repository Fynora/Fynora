package com.finora.imports.convert;

import com.finora.dto.ImportDto.UnparseableRow;
import com.finora.imports.TransactionNormalizer;
import com.finora.imports.pdf.PdfMetadataExtractor;
import com.finora.imports.pdf.PdfPreviewGenerator;
import com.finora.imports.pdf.PdfTableLocator;
import com.finora.imports.pdf.PdfTextExtractor;
import com.finora.imports.pdf.acquisition.NativePdfAcquirer;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.product.ProductAttributeExtractor;
import com.finora.imports.product.ProductDiscovery;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class UnreadTransactionLinesTest {

    private static int count(String... cells) {
        Map<String, String> raw = new java.util.LinkedHashMap<>();
        for (int i = 0; i < cells.length; i++) raw.put("c" + i, cells[i]);
        return UnreadTransactionLines.count(List.of(new UnparseableRow(raw, "why")));
    }

    @Test
    void aDatedLineWithAFigure_isOne_evenWithLettersReadForDigits() {
        assertThat(count("05/09/2026", "UPI SAMPLE", "2OO.OO")).isEqualTo(1);
        assertThat(count("2B/O9/2026", "UPI SAMPLE", "1,000.00")).isEqualTo(1);
        assertThat(count("05 Sep 2026", "UPI SAMPLE", null, "1,000.00")).isEqualTo(1);
        assertThat(count("05-Sep-26", "UPI SAMPLE", "1,000.00")).isEqualTo(1);
        assertThat(count("01SEP2026", "UPI SAMPLE", "56,000.00")).isEqualTo(1);
    }

    /** Through the parser, so the reason is the one it really gives. */
    @Test
    void anAmountWithNoDigitsAtAll_isOne() throws Exception {
        var generated = new PdfPreviewGenerator(new NativePdfAcquirer(new PdfTextExtractor()), new PdfTableLocator(),
                new PdfMetadataExtractor(), TransactionNormalizer.withoutAccount(), ProductDiscovery.standard(),
                new ProductAttributeExtractor(), StatementConversionServiceTest.verifier(), null)
                .generateSectionsWithContext(null, "statement.pdf",
                        PdfFixtureBuilder.buildExplicitZeroTransactionCountInACompositeStatementSample(), null);
        assertThat(generated.sections()).anySatisfy(section ->
                assertThat(UnreadTransactionLines.count(section.unparseableRows())).isEqualTo(1));
    }

    /** The shapes the local real statements' unread lines had, and a balance line with a date. */
    @Test
    void aFooterASummaryOrAZeroLine_isNot() {
        assertThat(count("Sample terms and conditions apply w.e.f. 05.09.2026.", "and 1234 more words", "5.00")).isZero();
        assertThat(count("Opening Balance 10,000.00", "Total Debits 11,000.00", "Closing Balance 19,000.00")).isZero();
        assertThat(count("30/09/2026", "Closing Balance", "", "19,000.00")).isZero();
        assertThat(count("30/09/2026", "Balance Carried Forward", "", "19,000.00")).isZero();
        assertThat(count("Card holder", "400000******1234 SAMPLE NAME")).isZero();
        assertThat(count("05/09/2026", "CHEQUE BOOK CHARGE WAIVED", "0.00")).isZero();
        assertThat(count("05/09/2026")).isZero();
        assertThat(UnreadTransactionLines.count(null)).isZero();
        assertThat(UnreadTransactionLines.count(List.of(new UnparseableRow(null, "why")))).isZero();
    }
}
