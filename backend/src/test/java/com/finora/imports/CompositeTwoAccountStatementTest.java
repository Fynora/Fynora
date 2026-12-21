package com.finora.imports;

import com.finora.dto.ImportDto;
import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A statement with two account sections, each ledger ending in its own "Closing Balance" line: a
 * savings ledger with transactions, then a second account's ledger with none.
 *
 * <p>The layout of a real Punjab National Bank statement, held for "a transaction's amount could
 * not be read" although every transaction on it was read. Its savings ledger's closing line (the
 * label right-aligned under Deposit, dated like the last row) counted as a row whose amount could
 * not be read, and with two sections the document's printed balances were withheld, so nothing
 * established the closing balance. Now each section takes the balance lines printed inside its own
 * table -- see PrintedBalanceExtractor.fromLedgerRows -- and the statement's totals are checked
 * against them.
 *
 * <p>The same statement's savings ledger was also named "Bank Statement Import": the IFSC and
 * branch block print above the first table (the deposit summary) only, so the ledger below read no
 * bank from its own text. A section that names no bank now takes the one the whole document names
 * -- see DocumentContext.documentBank.
 *
 * <p>Every value here is invented.
 */
class CompositeTwoAccountStatementTest {

    private static final PDType1Font FONT = new PDType1Font(Standard14Fonts.FontName.HELVETICA);
    private static final float SIZE = 7f;

    @Test
    void theSavingsLedgerTakesItsOwnClosingLine_theTotalsAreChecked_andItIsNotHeld() throws Exception {
        StagedAccountSection savings = savingsSection(sections("1500.00CR.", false));

        assertThat(savings.rows()).hasSize(4);
        assertThat(savings.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
        assertThat(savings.detectedAccount().closingBalance()).isEqualByComparingTo("1500.00");
        assertThat(finding(savings, StatementTotalsValidator.RULE).outcome()).isEqualTo("VERIFIED");
        assertThat(finding(savings, RowAccountingValidator.RULE).details())
                .doesNotContainKey(RowAccountingValidator.UNREADABLE_AMOUNT_ROW_COUNT);
        assertThat(hold(sections("1500.00CR.", false)).hold()).isFalse();
    }

    @Test
    void aClosingLineThatDisagreesWithTheTransactions_isCaughtByTheTotals_andHeld() throws Exception {
        List<StagedAccountSection> sections = sections("1400.00CR.", false);
        StagedAccountSection savings = savingsSection(sections);

        assertThat(savings.detectedAccount().closingBalance()).isEqualByComparingTo("1400.00");
        assertThat(finding(savings, StatementTotalsValidator.RULE).outcome()).isEqualTo("FAILED");
        assertThat(hold(sections).hold()).isTrue();
    }

    @Test
    void twoClosingLinesThatDisagreeInOneSection_establishNoClosing_andTheUnreadLineStillHolds() throws Exception {
        List<StagedAccountSection> sections = sections("1500.00CR.", true);
        StagedAccountSection savings = savingsSection(sections);

        assertThat(savings.detectedAccount().closingBalance()).isNull();
        assertThat(finding(savings, RowAccountingValidator.RULE).details())
                .containsKey(RowAccountingValidator.UNREADABLE_AMOUNT_ROW_COUNT);
        HoldDecision hold = hold(sections);
        assertThat(hold.hold()).isTrue();
        assertThat(hold.reasons()).contains("A transaction's amount could not be read");
    }

    @Test
    void theEmptySecondAccount_stagesNothing_andIsNotGivenTheSavingsBalances() throws Exception {
        List<StagedAccountSection> sections = sections("1500.00CR.", false);
        StagedAccountSection empty = sections.stream()
                .filter(s -> s.rows().isEmpty() && !s.unparseableRows().isEmpty()
                        && s.unparseableRows().stream().anyMatch(u -> u.raw().containsValue("Closing Balance")))
                .findFirst().orElseThrow();

        assertThat(empty.detectedAccount() == null ? null : empty.detectedAccount().closingBalance()).isNull();
        assertThat(empty.detectedAccount() == null ? null : empty.detectedAccount().openingBalance()).isNull();
    }

    // ---- The bank: printed above the first table only, so the ledgers below read none of their own.

    @Test
    void theSavingsLedgerIsNamedForTheBankTheDocumentNames_notBankStatementImport() throws Exception {
        List<StagedAccountSection> sections = sections("1500.00CR.", false);

        for (StagedAccountSection s : sections) {
            assertThat(s.detectedAccount().bank().id()).as("every section of one bank's statement").isEqualTo("PNB");
            assertThat(s.detectedAccount().suggestedName()).isEqualTo("Punjab National Bank");
        }
        // The account number is still each ledger's own, not borrowed with the bank.
        assertThat(savingsSection(sections).detectedAccount().accountNumberMasked()).endsWith("0001");
    }

    /** Rows are never read for the bank: a counterparty's bank and IFSC print there. On this layout
     *  a line printed between the two ledgers lands among the savings ledger's rows. */
    @Test
    void anIfscPrintedAmongTheRows_doesNotChangeTheBank() throws Exception {
        List<StagedAccountSection> sections = sections("1500.00CR.", false, "IFSC : PUNB0XXXXXX",
                "IFSC : HDFC0XXXXXX");

        assertThat(sections.stream().map(s -> s.detectedAccount().bank().id())).containsOnly("PNB");
        assertThat(savingsSection(sections).rows()).hasSize(4);
    }

    @Test
    void aDocumentThatNamesNoBankLeavesEverySectionUnnamed() throws Exception {
        List<StagedAccountSection> sections = sections("1500.00CR.", false, null, null);

        for (StagedAccountSection s : sections) {
            assertThat(s.detectedAccount().bank().id()).isEqualTo(com.finora.util.BankRegistry.UNKNOWN_ID);
            assertThat(s.detectedAccount().suggestedName()).isEqualTo("Bank Statement Import");
        }
    }

    private static StagedAccountSection savingsSection(List<StagedAccountSection> sections) {
        return sections.stream().filter(s -> !s.rows().isEmpty()).findFirst().orElseThrow();
    }

    private static ImportDto.VerificationFinding finding(StagedAccountSection section, String rule) {
        return section.verification().findings().stream().filter(f -> rule.equals(f.rule())).findFirst().orElseThrow();
    }

    private static HoldDecision hold(List<StagedAccountSection> sections) {
        return TrustPredicate.evaluate(sections.stream().map(StagedAccountSection::verification).toList(),
                List.of(), LocalDate.of(2026, 12, 21));
    }

    /**
     * @param savingsClosing the figure the savings ledger's own closing line prints
     * @param secondClosingLine print a second, different closing line inside the savings ledger
     */
    private static List<StagedAccountSection> sections(String savingsClosing, boolean secondClosingLine) throws Exception {
        return sections(savingsClosing, secondClosingLine, "IFSC : PUNB0XXXXXX", null);
    }

    /**
     * @param ifscLine the line naming the bank, above the deposit summary; null for none
     * @param secondAccountOwnBank a line printed just above the second account's ledger; null for none
     */
    private static List<StagedAccountSection> sections(String savingsClosing, boolean secondClosingLine,
                                                       String ifscLine, String secondAccountOwnBank) throws Exception {
        byte[] bytes;
        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            try (PDPageContentStream c = new PDPageContentStream(document, page)) {
                c.setFont(FONT, SIZE);
                float y = 800f;
                left(c, 38, y, "Name & Address :"); left(c, 300, y, "Branch :"); y -= 10;
                left(c, 38, y, "SYNTHETIC CUSTOMER"); y -= 10;
                if (ifscLine != null) left(c, 38, y, ifscLine);
                y -= 16;
                left(c, 38, y, "Statement Period : 01-Nov-2026 to 30-Nov-2026"); y -= 18;
                // The deposit summary above the ledgers.
                left(c, 50, y, "Deposit Account SUMMARY"); y -= 12;
                left(c, 60, y, "Account No"); left(c, 125, y, "TYPE of Facility"); left(c, 210, y, "Deposit");
                left(c, 270, y, "Period/No of"); left(c, 330, y, "Date of"); left(c, 400, y, "Balance");
                left(c, 450, y, "Interest Rate"); left(c, 510, y, "Nomination"); y -= 8;
                left(c, 125, y, "availed"); left(c, 205, y, "Amt/Installmen"); left(c, 270, y, "Installments");
                left(c, 330, y, "Maturity"); left(c, 515, y, "Available"); y -= 8;
                left(c, 215, y, "t"); y -= 10;
                left(c, 38, y, "1000000000000001"); left(c, 110, y, "SBA"); right(c, 424, y, "1500.00");
                right(c, 470, y, "2.50"); y -= 10;
                left(c, 38, y, "2000000000000002"); left(c, 110, y, "CAA"); right(c, 424, y, "0.00");
                right(c, 470, y, "0.00"); y -= 22;
                // The savings ledger.
                left(c, 40, y, "Account Number");
                left(c, 109, y, "1000000000000001  (SAVINGS FUND GENERAL)   SYNTHETIC CUSTOMER"); y -= 10;
                header(c, y); y -= 10;
                left(c, 109, y, "Opening Balance"); right(c, 559, y, "10000.00CR."); y -= 10;
                txn(c, y, "01-Nov-2026", "UPI/CR/100000000001/SYNTH A/UTIB/synth@okaxis/P", "", "500.00", "10500.00CR."); y -= 10;
                txn(c, y, "02-Nov-2026", "UPI/DR/100000000002/SYNTH B/SBIN/synth@ybl/S", "2000.00", "", "8500.00CR."); y -= 10;
                txn(c, y, "15-Nov-2026", "ACH/SYNTHETIC CLEARING/00001", "1000.00", "", "7500.00CR."); y -= 10;
                txn(c, y, "30-Nov-2026", "UPI/DR/100000000003/SYNTH C/HDFC/synth@paytm/S", "6000.00", "", "1500.00CR."); y -= 10;
                right(c, 487, y, "Closing Balance"); right(c, 559, y, savingsClosing); y -= 10;
                if (secondClosingLine) { right(c, 487, y, "Closing Balance"); right(c, 559, y, "900.00CR."); y -= 10; }
                y -= 2;
                // The second account's ledger, with no transactions.
                if (secondAccountOwnBank != null) { left(c, 40, y, secondAccountOwnBank); y -= 10; }
                left(c, 40, y, "Account Number");
                left(c, 109, y, "2000000000000002  (CA NATIONAL MOBILITY CARD)   SYNTHETIC CUSTOMER"); y -= 10;
                header(c, y); y -= 10;
                left(c, 109, y, "Opening Balance"); right(c, 559, y, "0.00CR."); y -= 20;
                right(c, 487, y, "Closing Balance"); right(c, 559, y, "0.00CR."); y -= 18;
                left(c, 38, y, "Total relationship value of customer with bank as on 30-Nov-2026"); y -= 12;
                left(c, 200, y, "Asset"); left(c, 290, y, "Liablity"); y -= 10;
                left(c, 190, y, "1500.00"); left(c, 280, y, "0.00");
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            document.save(out);
            bytes = out.toByteArray();
        }
        return PdfGeneratorTestSupport.generator().generateSections(UUID.randomUUID(), "synthetic.pdf", bytes);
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
