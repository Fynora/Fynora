package com.finora.imports.pdf;

import com.finora.imports.DocumentContext;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** PRINTED_OPENING_CLOSING_BALANCE: the two real shapes, grid and inline. All values synthetic. */
class PrintedBalanceExtractorTest {

    /** Runs carry their rendered width, as real extraction gives them; a grid value is matched to
     *  its label by horizontal overlap. */
    private static PositionedText run(String text, float x, float y) {
        return new PositionedText(text, x, y, 0, 6f * text.length());
    }

    @Test
    void aGridOfLabelsWithCurrencyPrefixedValuesBelow_isRead() {
        // A savings statement's summary: four labels on one row, the values (with an "INR" prefix)
        // on a row further down, as a real Bandhan Bank statement prints them.
        List<PositionedText> runs = List.of(
                run("Opening Balance", 50f, 100f), run("Total Credits", 180f, 100f),
                run("Total Debits", 300f, 100f), run("Closing Balance", 430f, 100f),
                run("INR10,728.84", 50f, 124f), run("INR12,000.00", 180f, 124f),
                run("INR3,281.00", 300f, 124f), run("INR19,447.84", 430f, 124f));
        DocumentContext ctx = new DocumentContext("PDF", "test");

        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, ctx);

        assertThat(printed.opening()).isEqualByComparingTo("10728.84");
        assertThat(printed.closing()).isEqualByComparingTo("19447.84");
        assertThat(ctx.capabilities().stream().map(c -> c.capability())).contains("PRINTED_OPENING_CLOSING_BALANCE");
    }

    @Test
    void aLabelWithItsAmountOnTheSameRow_isRead() {
        // As a real Canara Bank statement prints them: the label, then the figure to its right.
        List<PositionedText> runs = List.of(
                run("Opening Balance", 200f, 100f), run("1,15,238.60", 420f, 100f),
                run("Closing Balance", 200f, 700f), run("1,07,279.08", 420f, 700f));

        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, new DocumentContext("PDF", "test"));

        assertThat(printed.opening()).isEqualByComparingTo("115238.60");
        assertThat(printed.closing()).isEqualByComparingTo("107279.08");
    }

    @Test
    void balanceBroughtForward_isAnOpeningBalance() {
        List<PositionedText> runs = List.of(run("Balance Brought Forward", 200f, 100f), run("6,681.29", 520f, 100f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).opening()).isEqualByComparingTo("6681.29");
    }

    @Test
    void aPageCarryOverIsNotTheStatementsClosingBalance_theClosingBalanceLineIs() {
        // A newer HSBC savings layout: each page ends "BALANCE CARRIED FORWARD", the next opens
        // "BALANCE BROUGHT FORWARD", and the statement ends "CLOSING BALANCE".
        List<PositionedText> runs = new java.util.ArrayList<>(List.of(
                run("BALANCE BROUGHT FORWARD", 120f, 100f), run("8,000.00", 490f, 100f),
                run("BALANCE CARRIED FORWARD", 120f, 700f), run("57,000.00", 490f, 700f),
                run("CLOSING BALANCE", 120f, 760f), run("56,500.00", 490f, 760f)));
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, null);
        assertThat(printed.opening()).isEqualByComparingTo("8000.00");
        assertThat(printed.closing()).isEqualByComparingTo("56500.00");
    }

    @Test
    void theLastCarryOverIsTheClosingBalance_whenNoClosingBalanceLineIsPrinted() {
        List<PositionedText> runs = List.of(
                run("Balance Brought Forward", 120f, 100f), run("8,000.00", 490f, 100f),
                run("Balance Carried Forward", 120f, 400f), run("57,000.00", 490f, 400f),
                run("Balance Brought Forward", 120f, 450f), run("57,000.00", 490f, 450f),
                run("Balance Carried Forward", 120f, 700f), run("56,500.00", 490f, 700f));
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, null);
        assertThat(printed.opening()).isEqualByComparingTo("8000.00");
        assertThat(printed.closing()).isEqualByComparingTo("56500.00");
    }

    @Test
    void anExplicitClosingBalanceIsKept_overACarryOverPrintedAfterIt() {
        // A summary printed before the ledger names the closing balance; the ledger's page
        // carry-overs below it are not the statement's end.
        List<PositionedText> runs = List.of(
                run("Closing Balance", 120f, 100f), run("56,500.00", 490f, 100f),
                run("Balance Carried Forward", 120f, 700f), run("57,000.00", 490f, 700f));
        assertThat(PrintedBalanceExtractor.extract(runs, null).closing()).isEqualByComparingTo("56500.00");
    }

    @Test
    void aLabelWithNoFigureBesideOrBelowIt_yieldsNothing() {
        List<PositionedText> runs = List.of(
                run("Opening Balance", 50f, 100f), run("Total Credits", 180f, 100f),
                run("First transaction narration", 50f, 124f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).isEmpty()).isTrue();
    }

    @Test
    void aFigureBesideTheLabel_winsOverADigitRunBelowIt() {
        // A scanned statement's brought-forward row: the balance beside the label, a 12-digit
        // reference number on the row below, left-aligned under the label.
        List<PositionedText> runs = List.of(
                run("BALANCE BROUGHT FORWARD", 106f, 187f), run("103,456.78", 495f, 187f),
                run("21JUN2026", 34f, 197f), run("UPI00000000000001", 106f, 197f),
                run("000000000001", 105f, 207f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).opening()).isEqualByComparingTo("103456.78");
    }

    @Test
    void aBareDigitRun_isNeverAnAmount() {
        assertThat(PrintedBalanceExtractor.amountOf("000000000001")).isNull();
        assertThat(PrintedBalanceExtractor.amountOf("1,234")).isNotNull();
        assertThat(PrintedBalanceExtractor.amountOf("500.00")).isNotNull();
    }

    @Test
    void aLedgerHeaderEndingInClosingBalance_isNotASummaryLabel() {
        // Two real HDFC statements: the ledger header's last column is "Closing Balance"; the
        // summary grid with the statement's own closing balance is printed further down.
        List<PositionedText> runs = List.of(
                run("Txn Date", 55f, 314f), run("Narration", 176f, 314f), run("Withdrawals", 296f, 314f),
                run("Deposits", 386f, 314f), run("Closing Balance", 473f, 314f),
                run("01/07/2026", 52f, 328f), run("FIRST NARRATION", 111f, 328f), run("10,000.00", 408f, 328f), run("10,500.00", 526f, 328f),
                run("Opening Balance", 127f, 442f), run("Debit Amount", 227f, 442f), run("Credit Amount", 319f, 442f), run("Closing Balance", 448f, 442f),
                run("500.00", 133f, 461f), run("100.00", 243f, 461f), run("10,000.00", 338f, 461f), run("10,400.00", 446f, 461f));

        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, null);

        assertThat(printed.opening()).isEqualByComparingTo("500.00");
        assertThat(printed.closing()).as("the summary grid's figure, not the first row's balance").isEqualByComparingTo("10400.00");
    }

    @Test
    void aLedgersOwnOpeningBalanceRow_isReadAcrossTheWideGapToTheBalanceColumn() {
        // A Union Bank of India ledger's first row: SI, "Opening Balance" in the narration column,
        // and the amount in the Balance column -- 344pt from the label's end, past the inline cap.
        List<PositionedText> runs = List.of(
                run("1", 34f, 318.5f), new PositionedText("Opening Balance", 102.5f, 318.5f, 0, 56.1f),
                new PositionedText("40.97 Cr", 502.8f, 318.5f, 0, 27.6f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).opening()).isEqualByComparingTo("40.97");
    }

    @Test
    void aDrBalanceIsOverdrawn_negative_asTheLedgersOwnBalanceCellsAre() {
        List<PositionedText> runs = List.of(
                run("Opening Balance", 200f, 100f), run("500.00 Dr", 420f, 100f),
                run("Closing Balance", 200f, 130f), run("1,250.00Dr", 420f, 130f));

        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(runs, null);

        assertThat(printed.opening()).isEqualByComparingTo("-500.00");
        assertThat(printed.closing()).isEqualByComparingTo("-1250.00");
        assertThat(PrintedBalanceExtractor.amountOf("500.00 Cr")).isEqualByComparingTo("500.00");
    }

    @Test
    void pastTheInlineCap_aRowWithAnythingElseBesideTheLabelLendsItNoValue() {
        // The same far-off figure, but the row carries other text to the label's right: whose figure
        // it is is no longer settled, so nothing is read.
        List<PositionedText> runs = List.of(
                new PositionedText("Opening Balance", 102.5f, 318.5f, 0, 56.1f), run("Branch Code", 250f, 318.5f),
                new PositionedText("40.97 Cr", 502.8f, 318.5f, 0, 27.6f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).opening()).isNull();
    }

    @Test
    void theFirstPrintedValueWins_aLaterRepeatIsIgnored() {
        List<PositionedText> runs = List.of(
                run("Opening Balance", 200f, 100f), run("100.00", 420f, 100f),
                run("Opening Balance", 200f, 900f), run("999.00", 420f, 900f));

        assertThat(PrintedBalanceExtractor.extract(runs, null).opening()).isEqualByComparingTo("100.00");
    }

    // around: which carried balances are the statement's own, once the payments are placed.

    private static List<RowLines.Line> paymentsAt(float... ys) {
        List<RowLines.Line> lines = new java.util.ArrayList<>();
        for (float y : ys) lines.add(new RowLines.Line(0, Math.round(y * 100)));
        return lines;
    }

    /** "Balance Brought Forward" at 100 and 400, "Balance Carried Forward" at 390 and 700. */
    private static PrintedBalanceExtractor.PrintedBalances carriedTwice() {
        return PrintedBalanceExtractor.extract(List.of(
                run("Balance Brought Forward", 120f, 100f), run("8,000.00", 490f, 100f),
                run("Balance Carried Forward", 120f, 390f), run("57,000.00", 490f, 390f),
                run("Balance Brought Forward", 120f, 410f), run("57,000.00", 490f, 410f),
                run("Balance Carried Forward", 120f, 700f), run("56,500.00", 490f, 700f)), null);
    }

    @Test
    void carriedBalancesOutsideThePayments_areTheStatementsOwn() {
        PrintedBalanceExtractor.PrintedBalances printed = carriedTwice().around(paymentsAt(200f, 500f), false);

        assertThat(printed.opening()).isEqualByComparingTo("8000.00");
        assertThat(printed.closing()).isEqualByComparingTo("56500.00");
    }

    @Test
    void carriedBalancesAmongThePayments_areNeither() {
        PrintedBalanceExtractor.PrintedBalances printed = carriedTwice().around(paymentsAt(50f, 200f, 500f, 800f), false);

        assertThat(printed.opening()).isNull();
        assertThat(printed.closing()).isNull();
    }

    @Test
    void anExplicitOpeningBalancePrintedLater_isReadPastACarriedOne() {
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.extract(List.of(
                run("Balance Carried Forward", 120f, 300f), run("9,000.00", 490f, 300f),
                run("Balance Brought Forward", 120f, 320f), run("9,000.00", 490f, 320f),
                run("Opening Balance", 120f, 600f), run("10,000.00", 490f, 600f)), null)
                .around(paymentsAt(200f, 400f), false);

        assertThat(printed.opening()).isEqualByComparingTo("10000.00");
        assertThat(printed.closing()).isNull();
    }

    @Test
    void onANewestFirstStatement_theOpeningIsUnderThePaymentsAndTheClosingAboveThem() {
        List<PositionedText> runs = List.of(
                run("Balance Carried Forward", 120f, 100f), run("9,000.00", 490f, 100f),
                run("Balance Brought Forward", 120f, 600f), run("10,000.00", 490f, 600f));

        PrintedBalanceExtractor.PrintedBalances newestFirst =
                PrintedBalanceExtractor.extract(runs, null).around(paymentsAt(200f, 400f), true);
        assertThat(newestFirst.opening()).isEqualByComparingTo("10000.00");
        assertThat(newestFirst.closing()).isEqualByComparingTo("9000.00");

        PrintedBalanceExtractor.PrintedBalances oldestFirst =
                PrintedBalanceExtractor.extract(runs, null).around(paymentsAt(200f, 400f), false);
        assertThat(oldestFirst.opening()).isNull();
        assertThat(oldestFirst.closing()).isNull();
    }

    @Test
    void withNoPaymentsPlaced_theBalancesStandAsPrinted() {
        PrintedBalanceExtractor.PrintedBalances printed = carriedTwice().around(List.of(), false);

        assertThat(printed.opening()).isEqualByComparingTo("8000.00");
        assertThat(printed.closing()).isEqualByComparingTo("56500.00");
    }

    // fromLedgerRows: the balance lines printed inside one section's own table.

    private static java.util.Map<String, String> cells(String... keyValues) {
        java.util.Map<String, String> row = new java.util.LinkedHashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) row.put(keyValues[i], keyValues[i + 1]);
        return row;
    }

    @Test
    void ledgerRows_openingLabelUnderDateAndClosingLabelUnderDeposit_areRead() {
        // The two-account layout's shape: "Opening Balance" lands in the Date column, the closing
        // line's label right-aligned under Deposit and dated like the last row.
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Date", "Opening Balance", "Balance", "10000.00CR."),
                cells("Date", "01-Nov-2026", "Particulars", "SYNTHETIC SHOP", "Withdrawal", "500.00", "Balance", "9500.00CR."),
                cells("Date", "01-Nov-2026", "Deposit", "Closing Balance", "Balance", "9500.00CR.")));

        assertThat(printed.opening()).isEqualByComparingTo("10000.00");
        assertThat(printed.closing()).isEqualByComparingTo("9500.00");
    }

    @Test
    void ledgerRows_anOverdrawnBalanceReadsNegative() {
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Deposit", "Closing Balance", "Balance", "250.00DR.")));

        assertThat(printed.closing()).isEqualByComparingTo("-250.00");
    }

    @Test
    void ledgerRows_aCarriedForwardLineIsNotTheClosingBalance() {
        // A page's carry-over restates a running balance part way through the statement.
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Particulars", "Balance Carried Forward", "Balance", "7000.00"),
                cells("Particulars", "Balance Brought Forward", "Balance", "7000.00")));

        assertThat(printed.isEmpty()).isTrue();
    }

    @Test
    void ledgerRows_twoClosingLinesThatDisagree_readNeither_butTheOpeningStands() {
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Date", "Opening Balance", "Balance", "100.00"),
                cells("Deposit", "Closing Balance", "Balance", "200.00"),
                cells("Deposit", "Closing Balance", "Balance", "300.00")));

        assertThat(printed.opening()).isEqualByComparingTo("100.00");
        assertThat(printed.closing()).isNull();
    }

    @Test
    void ledgerRows_theSameClosingLinePrintedTwice_isRead() {
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Deposit", "Closing Balance", "Balance", "200.00"),
                cells("Deposit", "Closing Balance:", "Balance", "200.00")));

        assertThat(printed.closing()).isEqualByComparingTo("200.00");
    }

    @Test
    void ledgerRows_aBalanceColumnHeadedClosingBalance_isNotALabel() {
        // A ledger whose running-balance column is headed "Closing Balance": every row has that key,
        // none has the label as a value.
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Date", "01/11/2026", "Narration", "SYNTHETIC SHOP", "Withdrawal Amt.", "500.00", "Closing Balance", "9500.00")));

        assertThat(printed.isEmpty()).isTrue();
    }

    @Test
    void ledgerRows_aLabelWithNoReadableFigure_orALineThatIsBothLabels_isNotRead() {
        PrintedBalanceExtractor.PrintedBalances printed = PrintedBalanceExtractor.fromLedgerRows(List.of(
                cells("Deposit", "Closing Balance", "Balance", "see overleaf"),
                cells("Date", "Opening Balance", "Deposit", "Closing Balance", "Balance", "500.00"),
                cells("Deposit", "Closing Balance")));

        assertThat(printed.isEmpty()).isTrue();
        assertThat(PrintedBalanceExtractor.fromLedgerRows(List.of())).isEqualTo(PrintedBalanceExtractor.PrintedBalances.NONE);
        assertThat(PrintedBalanceExtractor.fromLedgerRows(null)).isEqualTo(PrintedBalanceExtractor.PrintedBalances.NONE);
    }

    @Test
    void aLabelAndItsFigureInOnePieceOfText_isRead() {
        PrintedBalanceExtractor.PrintedBalances apart = PrintedBalanceExtractor.extract(List.of(
                run("Opening Balance: 10,000.00", 40f, 100f), run("Closing Balance : INR 19,000.00", 40f, 116f)), null);
        assertThat(apart.opening()).isEqualByComparingTo("10000.00");
        assertThat(apart.closing()).isEqualByComparingTo("19000.00");

        PrintedBalanceExtractor.PrintedBalances together = PrintedBalanceExtractor.extract(List.of(
                run("Opening Balance: 10,000.00   Closing Balance: 500.00 Dr", 40f, 100f)), null);
        assertThat(together.opening()).isEqualByComparingTo("10000.00");
        assertThat(together.closing()).isEqualByComparingTo("-500.00");
    }

    @Test
    void aFigurePrintedWithTheLabelsColon_isRead() {
        assertThat(PrintedBalanceExtractor.extract(List.of(
                run("Opening Balance", 40f, 100f), run(": 10,000.00", 180f, 100f)), null).opening())
                .isEqualByComparingTo("10000.00");
    }

    @Test
    void aSentenceThatMentionsABalance_isNotOne() {
        for (String text : List.of("Your opening balance 10,000.00 was carried over", "Opening Balance 10,000.00 as on 1 April",
                "Opening Balance 000000001234", "Opening Balance 10,000.00 Reward 5")) {
            assertThat(PrintedBalanceExtractor.extract(List.of(run(text, 40f, 100f)), null).isEmpty()).as(text).isTrue();
        }
    }

    @Test
    void aLongRunOfSpacesAfterTheLabel_isReadQuickly() {
        String hostile = "Opening Balance" + " ".repeat(200_000) + "x";
        org.junit.jupiter.api.Assertions.assertTimeoutPreemptively(java.time.Duration.ofSeconds(5),
                () -> PrintedBalanceExtractor.extract(List.of(run(hostile, 40f, 100f)), null));
    }
}
