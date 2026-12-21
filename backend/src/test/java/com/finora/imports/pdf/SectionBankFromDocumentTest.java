package com.finora.imports.pdf;

import com.finora.util.BankRegistry;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Which bank a section is named for: its own text first, then the bank the whole document names.
 * See {@link PdfPreviewGenerator#bankFor} and {@code CompositeTwoAccountStatementTest} for the
 * statement this came from.
 */
class SectionBankFromDocumentTest {

    private static final BankRegistry.BankInfo PNB = BankRegistry.get("PNB");
    private static final BankRegistry.BankInfo HDFC = BankRegistry.get("HDFC");
    private static final BankRegistry.BankInfo UNKNOWN = BankRegistry.get(BankRegistry.UNKNOWN_ID);

    @Test
    void aSectionThatNamesItsOwnBankKeepsIt_evenWhereTheDocumentReadsAnother() {
        assertThat(PdfPreviewGenerator.bankFor(HDFC, PNB)).isSameAs(HDFC);
    }

    @Test
    void aSectionThatNamesNoBankTakesTheDocumentsBank() {
        assertThat(PdfPreviewGenerator.bankFor(UNKNOWN, PNB)).isSameAs(PNB);
    }

    @Test
    void whenNeitherNamesABank_theSectionStaysUnrecognised() {
        assertThat(PdfPreviewGenerator.bankFor(UNKNOWN, UNKNOWN)).isSameAs(UNKNOWN);
        assertThat(PdfPreviewGenerator.bankFor(UNKNOWN, null)).isSameAs(UNKNOWN);
    }
}
