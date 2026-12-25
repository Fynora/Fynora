package com.finora.imports;

import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.UUID;

import static com.finora.imports.CsvReadings.amounts;
import static com.finora.imports.CsvReadings.csv;
import static com.finora.imports.CsvReadings.hold;
import static com.finora.imports.CsvReadings.money;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

/**
 * A comma in a narration the bank did not quote, from the uploaded file through to whether it is held.
 * It pushes the rest of its row one column on, so a payment's amount lands under the money-in heading.
 *
 * <p>All data is synthetic.
 */
class CommaMovedRowsTest {

    private static final String HEADINGS = "Tran Date,CHQNO,PARTICULARS,Debit,Credit,BAL,SOL\n";
    private static final String RENT = "13-01-2026,-,SYNTHETIC RENT,1000.00, ,9000.00,001\n";
    private static final String REFUND = "14-01-2026,-,SYNTHETIC REFUND, ,250.00,9250.00,001\n";

    private static void assertRead(StagingResponse result, String... rows) {
        assertThat(result.rows()).extracting(r -> r.type() + " " + r.amount() + " " + r.balanceAfter()).containsExactly(rows);
        assertThat(result.unparseableRows()).isEmpty();
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    private static void assertLastRowReportedAndHeld(String file) throws Exception {
        StagingResponse result = csv(file);
        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.unparseableRows()).hasSize(1);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    // ------------------------------------------------------------------------ a row that was moved

    /** On the last row no later balance contradicts the wrong side, and it was confirmed as money in. */
    @ParameterizedTest
    @CsvSource({"Debit,Credit", "DR,CR", "Dr Amount,Cr Amount", "Debit Amount,Credit Amount",
            "Withdrawal Amt.,Deposit Amt.", "Withdrawal Amount,Deposit Amount", "Withdrawal (Dr.),Deposit (Cr.)",
            "Withdrawals,Deposit", "Withdrawal,Deposits", "Withdrawals,Deposits"})
    void aPaymentStaysAPaymentUnderEveryPairOfHeadings(String debit, String credit) throws Exception {
        String headings = HEADINGS.replace("Debit,Credit", debit + "," + credit);

        StagingResponse result = csv(headings + RENT + REFUND + "15-01-2026,-,SYNTHETIC, GROCERIES,75.00, ,9175.00,001\n");

        assertRead(result, "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
        assertThat(result.rows().getLast().description()).isEqualTo("SYNTHETIC, GROCERIES");
    }

    @ParameterizedTest
    @ValueSource(strings = {"SHOP, CITY", "SHOP, ROAD, CITY", "SHOP,,CITY", "SHOP,", "SHOP NO,12", "SHOP NO,12,CITY",
            "UPI,1234567", "PAID, DR", "SHOP, 1,500", "SHOP, ,0.00"})
    void theRowIsPutBackWhateverTheNarrationHolds(String narration) throws Exception {
        for (String headings : List.of(HEADINGS, HEADINGS.replace("Debit,Credit", "DR,CR"))) {
            StagingResponse paid = csv(headings + RENT + REFUND + "15-01-2026,-," + narration + ",75.00, ,9175.00,001\n");
            assertRead(paid, "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
            assertThat(paid.rows().getLast().description()).isEqualTo(narration);

            StagingResponse received = csv(headings + RENT + REFUND + "15-01-2026,-," + narration + ", ,75.00,9325.00,001\n");
            assertRead(received, "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "INCOME 75.00 9325.00");
            assertThat(received.rows().getLast().description()).isEqualTo(narration);
        }
    }

    @Test
    void theRowMayBeTheFirstTheOnlyOneOrInAStatementPrintedNewestFirst() throws Exception {
        String shop = "12-01-2026,-,SHOP, CITY,75.00, ,10000.00,001\n";

        assertRead(csv(HEADINGS + shop + RENT + REFUND),
                "EXPENSE 75.00 10000.00", "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00");
        assertRead(csv(HEADINGS + REFUND + RENT + shop),
                "INCOME 250.00 9250.00", "EXPENSE 1000.00 9000.00", "EXPENSE 75.00 10000.00");
        // The day is over 12, or the file would be held for not saying which way round its dates are.
        assertRead(csv(HEADINGS + shop.replace("12-01", "15-01")), "EXPENSE 75.00 10000.00");
    }

    @Test
    void everyRowMayBeMoved() throws Exception {
        assertRead(csv(HEADINGS + RENT.replace("SYNTHETIC RENT", "RENT, FLAT") + REFUND.replace("SYNTHETIC REFUND", "SHOP NO,12")
                        + "15-01-2026,-,SHOP, ROAD, CITY,75.00, ,9175.00,001\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
    }

    @Test
    void theCreditColumnMayComeFirst() throws Exception {
        assertRead(csv("Date,Narration,Deposit,Withdrawal,Balance\n13-01-2026,RENT,,1000.00,9000.00\n"
                + "14-01-2026,SHOP, CITY,,75.00,8925.00\n"), "EXPENSE 1000.00 9000.00", "EXPENSE 75.00 8925.00");
    }

    /** A date and a reference in the row move with it. */
    @Test
    void everyOtherColumnIsPutBackToo() throws Exception {
        StagingResponse result = csv("Date,Narration,Value Date,Debit Amount,Credit Amount,Chq/Ref Number,Closing Balance\n"
                + "13-01-2026,RENT,13-01-2026,1000.00,0.00,4001,9000.00\n"
                + "14-01-2026,SHOP, CITY,14-01-2026,75.00,0.00,4002,8925.00\n");

        assertRead(result, "EXPENSE 1000.00 9000.00", "EXPENSE 75.00 8925.00");
        assertThat(result.rows()).extracting(StagedRow::date)
                .containsExactly(LocalDate.of(2026, 1, 13), LocalDate.of(2026, 1, 14));
    }

    /** The value date and the reference move into the amount columns, where neither is a damaged amount: the
     *  row has a cell too many, and the next row starts from its balance. */
    @Test
    void aDateOrAReferenceMovedUnderAnAmountIsNotADamagedAmount() throws Exception {
        for (String sides : List.of("Debit,Credit", "DR,CR")) {
            assertRead(csv("Date,Narration,Value Date," + sides + ",Ref No,Closing Balance\n"
                            + "13-01-2026,SHOP, CITY,13-01-2026,75.00,-,00004001,9925.00\n14-01-2026,RENT,14-01-2026,1000.00,-,00004002,8925.00\n"),
                    "EXPENSE 75.00 9925.00", "EXPENSE 1000.00 8925.00");
            assertRead(csv("Date,Narration,Ref No," + sides + ",Balance\n"
                            + "13-01-2026,SHOP, CITY,R100, ,75.00,10075.00\n14-01-2026,RENT,R101,1000.00, ,9075.00\n"),
                    "INCOME 75.00 10075.00", "EXPENSE 1000.00 9075.00");
        }
    }

    /** With its last cells left out, a moved row ends within the table, so only the balances tell. */
    @Test
    void aMovedRowIsPutBackWhenTheBankLeftItsLastCellOut() throws Exception {
        for (String narration : List.of("SHOP, CITY", "SHOP,")) {
            assertRead(csv(HEADINGS + RENT + REFUND + "15-01-2026,-," + narration + ",75.00, ,9175.00\n"),
                    "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
            assertRead(csv(HEADINGS + RENT + REFUND + "15-01-2026,-," + narration + ", ,75.00,9325.00\n"),
                    "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "INCOME 75.00 9325.00");
        }
    }

    // -------------------------------------------------------------------- a row that cannot be put back

    @ParameterizedTest
    @ValueSource(strings = {
            "SHOP, CITY,75.00, ,9I75.00,001",        // the balance is damaged
            "SHOP,,75.00, ,9I75.00,001",             // the same, and the amount is alone under Credit
            "SHOP, CITY,7S.00, ,9175.00,001",        // the amount is damaged
            "SHOP, CITY, , ,9175.00,001",            // there is no amount
            "SHOP, CITY,75.00, ,5555.00,001",        // the balance contradicts the only reading
            "SHOP NO,12, ,75.00,5555.00,001",        // two readings, and the balances agree with neither
            "SHOP, CITY,75.00, ,5555.00",            // the last cell left out as well
            "SHOP, CITY,1,000.00,,8,250.00,001",     // amounts split at their own commas
            "SHOP,1,000.00,,8,250.00"})              // the same, with the first piece alone under Debit
    void aRowThatCannotBePutBackIsReportedAndTheFileIsHeld(String cells) throws Exception {
        assertLastRowReportedAndHeld(HEADINGS + RENT + REFUND + "15-01-2026,-," + cells + "\n");
        assertLastRowReportedAndHeld(HEADINGS.replace("Debit,Credit", "DR,CR") + RENT + REFUND + "15-01-2026,-," + cells + "\n");
    }

    /** With one payment in the file, nothing says whether 12 was paid or 75.00 received. */
    @ParameterizedTest
    @ValueSource(strings = {"SHOP NO,12, ,75.00,9325.00,001", "SHOP NO,12, ,75.00,9325.00", "X,1,000.00,,9,175.00"})
    void theOnlyRowIsNotGuessed(String cells) throws Exception {
        StagingResponse result = csv(HEADINGS + "15-01-2026,-," + cells + "\n");

        assertThat(result.rows()).isEmpty();
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    /** Two rows of 24,000 cells, every third of them an amount: minutes when each way of reading the one was
     *  compared with each of the other. */
    @Test
    void veryWideRowsAreGivenUpOnQuickly() {
        String[] headings = "Date,Narration,Debit,Credit,Balance".split(",");
        List<String[]> rows = new ArrayList<>();
        rows.add(headings);
        for (int row = 1; row <= 2; row++) {
            rows.add(("13-01-2026,SHOP" + ("," + row + ".50,,100" + row + ".00").repeat(8_000)).split(","));
        }

        List<String[]> read = assertTimeoutPreemptively(Duration.ofSeconds(20), () -> CommaMovedRows.putBack(headings, rows, 0));

        assertThat(read.get(1)[2]).startsWith("1.50 |  | 1001.00 | ");
        assertThat(read.get(2)[2]).startsWith("2.50 |  | 1002.00 | ");
    }

    /** Without balances no row can be told from the others, and each must not be compared with every other. */
    @Test
    void aFileOfManyRowsIsReadQuickly() {
        String[] headings = "Date,Narration,Debit,Credit".split(",");
        List<String[]> rows = new ArrayList<>();
        rows.add(headings);
        for (int row = 0; row < 60_000; row++) {
            rows.add((row % 2 == 0 ? "13-01-2026,RENT,1000.00," : "13-01-2026,REFUND,-,250.00").split(",", -1));
        }

        List<String[]> read = assertTimeoutPreemptively(Duration.ofSeconds(20), () -> CommaMovedRows.putBack(headings, rows, 0));

        assertThat(read).containsExactlyElementsOf(rows);
    }

    /** Which column the comma was in is not known, so the row is noticed and not repaired. */
    @Test
    void aMovedRowUnderAnUnknownNarrationHeadingIsReported() throws Exception {
        assertLastRowReportedAndHeld((HEADINGS + RENT + REFUND).replace("PARTICULARS", "WHAT FOR")
                + "15-01-2026,-,SHOP, CITY,75.00, ,9175.00,001\n");
    }

    @Test
    void aMovedRowInATableWithoutBalancesIsNotReadAsMoneyIn() throws Exception {
        StagingResponse result = csv("Date,Narration,Debit,Credit\n13-01-2026,RENT,1000.00,\n14-01-2026,SHOP, CITY,75.00,\n");

        assertThat(amounts(result)).containsExactly(money("1000.00"));
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    // ------------------------------------------------------------------- rows that were never moved

    @Test
    void aQuotedNarrationIsReadAsItAlwaysWas() throws Exception {
        StagingResponse result = csv(HEADINGS + RENT + REFUND + "15-01-2026,-,\"SHOP, CITY, 12\",75.00, ,9175.00,001\n");

        assertRead(result, "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
        assertThat(result.rows().getLast().description()).isEqualTo("SHOP, CITY, 12");
    }

    /** A cell under no heading at the end of every row, with the shapes a statement's rows come in: a
     *  balance only, a payment with no balance, nothing received and nothing paid. */
    @ParameterizedTest
    @ValueSource(strings = {"", ",", "001", "1234", "9175.00", "NOTE", "Txn 7"})
    void aCellThatEndsEveryRowMovesNothing(String extra) throws Exception {
        String table = "Date,Narration,Debit,Credit,Balance";
        List<String> rows = List.of("12-01-2026,OPENING BALANCE,,,10000.00", "13-01-2026,RENT,1000.00,,9000.00",
                "13-01-2026,REFUND,,250.00,", "14-01-2026,SHOP,75.00,0.00,9175.00", "15-01-2026,FEE WAIVED,0.00,0.00,9175.00",
                "15-01-2026,SALARY,,500.00,9675.00");

        StagingResponse plain = csv(table + "\n" + String.join("\n", rows) + "\n");
        StagingResponse withExtra = csv(table + "\n" + String.join("," + extra + "\n", rows) + "," + extra + "\n");

        assertThat(plain.rows()).hasSize(4);
        assertThat(withExtra.rows()).usingRecursiveComparison().isEqualTo(plain.rows());
        assertThat(withExtra.unparseableRows()).isEqualTo(plain.unparseableRows());
        assertThat(hold(withExtra.verification())).isEqualTo(hold(plain.verification()));
        assertThat(hold(withExtra.verification()).hold()).isFalse();
    }

    /** The same when only some rows have the extra cell, as a remark. */
    @Test
    void aRemarkAtTheEndOfOneRowMovesNothing() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance\n13-01-2026,RENT,1000.00,,9000.00,PAID LATE\n"
                        + "14-01-2026,REFUND,,250.00,9250.00\n15-01-2026,SHOP,75.00,,9175.00,42\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
    }

    @Test
    void aFileWithAnExtraColumnAndAMovedRowIsRead() throws Exception {
        assertRead(csv(HEADINGS + RENT.replace("001\n", "001,77\n") + REFUND.replace("001\n", "001,77\n")
                        + "15-01-2026,-,SHOP, CITY,75.00, ,9175.00,001,77\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
    }

    /** The first row could be read as its balance received, leaving the available one, and the 0.00 in the
     *  moved row below it as the balance it started from. */
    @Test
    void twoBalancesSideBySideAreNotAPayment() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance,Available Balance\n"
                        + "13-01-2026,RENT,1000.00,0.00,9000.00,9000.00\n14-01-2026,SHOP,,,0.00,250.00,9250.00,9250.00\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00");
    }

    /** Nor is the only payment in the file in doubt for having them. */
    @Test
    void theOnlyPaymentInATableWithTwoBalances() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance,Available Balance\n13-01-2026,SHOP,75.00,,9175.00,9675.50\n"),
                "EXPENSE 75.00 9175.00");
    }

    /** What the other rows show about the extra cell holds for one whose neighbour prints no balance. */
    @Test
    void anAmountAtTheEndOfEveryRowMovesNothing() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance\n13-01-2026,SHOP,75.00,,9175.00,60.00\n14-01-2026,RENT,1000.00,,,60.00\n"
                        + "15-01-2026,REFUND,,250.00,8425.00,60.00\n16-01-2026,SALARY,,500.00,8925.00,60.00\n"),
                "EXPENSE 75.00 9175.00", "EXPENSE 1000.00 null", "INCOME 250.00 8425.00", "INCOME 500.00 8925.00");
    }

    /** "NA" and "Nil" in the unused column are not words. */
    @ParameterizedTest
    @ValueSource(strings = {"NA", "N/A", "Nil", "-"})
    void whatTheBankPrintsForNothing(String nothing) throws Exception {
        for (String sides : List.of("Debit,Credit", "DR,CR")) {
            assertRead(csv("Date,Narration," + sides + ",Balance\n13-01-2026,RENT,1000.00," + nothing + ",9000.00,NOTE\n"
                            + "14-01-2026,REFUND," + nothing + ",250.00,9250.00,NOTE\n15-01-2026,SHOP, CITY,75.00," + nothing + ",9175.00,NOTE\n"),
                    "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
        }
    }

    /** An unreadable amount is not a part of the narration, however well the rest would then read. */
    @Test
    void aDamagedAmountIsStillADamagedAmount() throws Exception {
        StagingResponse result = csv("Date,Narration,Debit,Credit,Balance,Available Balance\n"
                + "13-01-2026,RENT,1S00.00,,9000.00,8000.00\n14-01-2026,REFUND,,250.00,9250.00,8250.00\n");

        assertThat(amounts(result)).containsExactly(money("250.00"));
        assertThat(result.unparseableRows()).hasSize(1);
    }

    /** Words in the unused column, with the balance where it should be, were never a moved row. */
    @Test
    void aWordInTheUnusedColumnMovesNothing() throws Exception {
        assertRead(csv(HEADINGS + RENT.replace("1000.00, ", "1000.00,PAID") + REFUND.replace("REFUND, ", "REFUND,DUE")),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00");

        StagingResponse withoutBalances = csv("Date,Narration,Debit,Credit\n13-01-2026,RENT,1000.00,PAID\n14-01-2026,REFUND,DUE,250.00\n");
        assertThat(withoutBalances.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME");
        assertThat(amounts(withoutBalances)).containsExactly(money("1000.00", "250.00"));
        assertThat(withoutBalances.unparseableRows()).isEmpty();
    }

    /** A narration to the right of the amounts can only push on what follows it. */
    @Test
    void aNarrationAfterTheAmountsMovesNoAmount() throws Exception {
        assertRead(csv("Date,Debit,Credit,Balance,Narration\n13-01-2026,1000.00,,9000.00,RENT\n"
                        + "14-01-2026,,250.00,9250.00,SHOP, CITY\n15-01-2026,75.00,,9175.00,SHOP NO,12,5.00\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00");
    }

    /** With an amount column as well, the two sides are not where the amount is read from. */
    @Test
    void aTableWithAnAmountColumnToo() throws Exception {
        StagingResponse result = csv("Date,Narration,Amount,Debit,Credit,Balance\n13-01-2026,RENT,1000.00,,,9000.00,x\n"
                + "14-01-2026,SHOP,75.00,,,8925.00,x\n");

        assertRead(result, "EXPENSE 1000.00 9000.00", "EXPENSE 75.00 8925.00");
    }

    // ------------------------------------------------------- a balance printed before the narration

    private static final String BALANCE_FIRST = "Date,Balance,Narration,Debit,Credit\n";

    /** The comma does not move a balance to its left, so the balance tells which way the money went. */
    @ParameterizedTest
    @ValueSource(strings = {"SHOP, CITY,75.00,", "SHOP NO,12,75.00,", "SHOP NO,0,75.00,-", "SHOP NO,0,75.00,0.00", "SHOP, ROAD, CITY,75.00, "})
    void aMovedRowWithItsBalanceBeforeTheNarrationIsPutBack(String cells) throws Exception {
        assertRead(csv(BALANCE_FIRST + "13-01-2026,9000.00,RENT,1000.00,\n14-01-2026,9250.00,REFUND,,250.00\n"
                        + "15-01-2026,9175.00," + cells + "\n16-01-2026,9165.00,TEA,10.00,\n"),
                "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00", "EXPENSE 75.00 9175.00", "EXPENSE 10.00 9165.00");
    }

    /** No row is older than it, so no balance says which way its money went. It was confirmed the wrong way round. */
    @ParameterizedTest
    @ValueSource(strings = {"NO,0,1000.00,-", "SHOP NO,12, ,1000.00", "NO,0,1000.00,", "NO,0,,1000.00", "SHOP NO,12,,1S00.00"})
    void theOldestRowWithItsBalanceBeforeTheNarrationIsNotGuessed(String cells) throws Exception {
        String oldest = "13-01-2026,9000.00," + cells + "\n";
        String next = "14-01-2026,9250.00,REFUND,-,250.00\n";
        for (String rows : List.of(oldest + next, next + oldest)) {
            StagingResponse result = csv(BALANCE_FIRST + rows);
            assertThat(amounts(result)).containsExactly(money("250.00"));
            assertThat(result.unparseableRows()).hasSize(1);
            assertThat(hold(result.verification()).hold()).isTrue();
        }
    }

    @Test
    void theOldestRowWithItsBalanceBeforeTheNarrationIsPutBackWhenItSaysOneThing() throws Exception {
        assertRead(csv(BALANCE_FIRST + "13-01-2026,9925.00,SHOP, CITY,75.00,\n14-01-2026,10175.00,REFUND,,250.00\n"),
                "EXPENSE 75.00 9925.00", "INCOME 250.00 10175.00");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", ",", ",NOTE"})
    void aStatementWithItsBalanceBeforeTheNarrationAndNoCommaIsReadAsPrinted(String extra) throws Exception {
        assertRead(csv(BALANCE_FIRST + "13-01-2026,9250.00,REFUND,,250.00" + extra + "\n14-01-2026,8250.00,RENT,1000.00," + extra + "\n"),
                "INCOME 250.00 9250.00", "EXPENSE 1000.00 8250.00");
        assertRead(csv(BALANCE_FIRST + "13-01-2026,9250.00,REFUND,,250.00\n"), "INCOME 250.00 9250.00");
    }

    /** A cheque number after the amounts is not one of them, whatever became of the amount. */
    @Test
    void aReferenceAfterADamagedAmountIsNotTheAmount() throws Exception {
        StagingResponse result = csv("Date,Balance,Narration,Debit,Credit,Ref No\n13-01-2026,9000.00,RENT,SS.SS,,4001\n"
                + "14-01-2026,9250.00,REFUND,,250.00,4002\n");

        assertThat(amounts(result)).containsExactly(money("250.00"));
        assertThat(result.unparseableRows()).hasSize(1);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    /** The bank left the row's last cell out, but the balance before it says which way the money went. */
    @Test
    void theBalanceBeforeARowDecidesWhereItsOwnDoesNotMove() throws Exception {
        assertRead(csv(BALANCE_FIRST + "13-01-2026,10000.00,OPENING BALANCE\n13-01-2026,9925.00,PAID,-,75.00\n14-01-2026,10175.00,REFUND, ,250.00\n"),
                "EXPENSE 75.00 9925.00", "INCOME 250.00 10175.00");
    }

    /** The rest of the file leaves the unused side blank, so the dash or the zero is a part of the narration. */
    @ParameterizedTest
    @ValueSource(strings = {"PAID,-", "NO,0"})
    void anUnusedCellUnlikeEveryOtherIsNotOne(String narration) throws Exception {
        for (String file : List.of(BALANCE_FIRST + "13-01-2026,9925.00," + narration + ",75.00\n14-01-2026,10175.00,REFUND,,250.00\n",
                "Date,Narration,Debit,Credit,Balance\n14-01-2026,REFUND,,250.00,10175.00\n13-01-2026," + narration + ",75.00\n")) {
            StagingResponse result = csv(file);
            assertThat(amounts(result)).containsExactly(money("250.00"));
            assertThat(hold(result.verification()).hold()).isTrue();
        }
        assertRead(csv(BALANCE_FIRST + "13-01-2026,9250.00,REFUND,-,250.00\n14-01-2026,9500.00,REFUND,-,250.00\n"),
                "INCOME 250.00 9250.00", "INCOME 250.00 9500.00");
    }

    /** The second of two equal payments also fits the first one read the other way round, as if printed newest first. */
    @Test
    void twoEqualPaymentsInARowStayAsPrinted() throws Exception {
        for (String unused : List.of("0.00", "-", "")) {
            assertRead(csv(BALANCE_FIRST + "13-01-2026,9250.00,REFUND," + unused + ",250.00\n14-01-2026,9500.00,REFUND," + unused + ",250.00\n"
                    + "15-01-2026,9425.00,TEA,75.00," + unused + "\n"), "INCOME 250.00 9250.00", "INCOME 250.00 9500.00", "EXPENSE 75.00 9425.00");
            assertRead(csv(BALANCE_FIRST + "15-01-2026,8750.00,RENT,250.00," + unused + "\n14-01-2026,9000.00,RENT,250.00," + unused + "\n"),
                    "EXPENSE 250.00 8750.00", "EXPENSE 250.00 9000.00");
        }
    }

    @Test
    void anExtraColumnDoesNotDecideForTheOldestRow() throws Exception {
        StagingResponse result = csv(BALANCE_FIRST + "13-01-2026,9000.00,NO,0,1000.00,-\n14-01-2026,9250.00,REFUND,-,250.00,NOTE\n");

        assertThat(amounts(result)).containsExactly(money("250.00"));
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    // ------------------------------------------------------------------ a row without its balance

    /** Only a blank cell more than the other rows have shows that it was moved. */
    @ParameterizedTest
    @ValueSource(strings = {"SHOP,,,75.00,", "12,MG ROAD,,75.00,", "PAID,-,75.00,-,", "SHOP,,75.00,,"})
    void aMovedRowWithoutItsBalanceIsReportedAndTheFileIsHeld(String cells) throws Exception {
        assertLastRowReportedAndHeld("Date,Narration,Debit,Credit,Balance\n13-01-2026,RENT,1000.00,,9000.00\n"
                + "14-01-2026,REFUND,,250.00,9250.00\n15-01-2026," + cells + "\n");
    }

    /** No row shows how long one is that was not moved, but those that were put back do. */
    @Test
    void aMovedRowWithoutItsBalanceIsReportedWhenEveryRowWasMoved() throws Exception {
        assertLastRowReportedAndHeld("Date,Narration,Debit,Credit,Balance\n13-01-2026,SHOP, CITY,1000.00,,9000.00\n"
                + "14-01-2026,SHOP, ROAD,,250.00,9250.00\n15-01-2026,SHOP,,75.00,,\n");
    }

    /** "POS,9175.00" beside it can be read as a payment that left 10.00, which "PAID,-" would then restate. */
    @Test
    void aMovedPaymentIsNotABalanceRestated() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance\n16-01-2026,RENT,1000.00,,1655.53\n15-01-2026,POS,9175.00,,10.00,2655.53\n"
                        + "14-01-2026,PAID,-,,10.00,2645.53\n"),
                "EXPENSE 1000.00 1655.53", "INCOME 10.00 2655.53", "INCOME 10.00 2645.53");
    }

    @Test
    void anAmountTwoCellsPastItsHeadingIsFound() throws Exception {
        assertLastRowReportedAndHeld(HEADINGS + RENT + REFUND + "15-01-2026,SHOP, CITY, 560001,,,75.00,,\n");
    }

    @Test
    void aRowThatRestatesABalanceMayEndInACommaTheOthersDoNotHave() throws Exception {
        assertRead(csv("Date,Narration,Debit,Credit,Balance\n13-01-2026,OPENING BALANCE,,,10000.00,\n13-01-2026,RENT,1000.00,,9000.00\n"
                + "14-01-2026,REFUND,,250.00,9250.00\n14-01-2026,CLOSING BALANCE,,,9250.00,\n"), "EXPENSE 1000.00 9000.00", "INCOME 250.00 9250.00");
    }

    // ------------------------------------------------------------------------ the only payment

    /** A cheque number, or a part of the narration, read as the amount because the bank left the balance out. */
    @ParameterizedTest
    @ValueSource(strings = {"-,CHQ,000123,,350.00,,001", "-,SHOP NO,123,0.00,350.00,,001", "-,SHOP, CITY,560001,,350.00,75.S0"})
    void aReferenceIsNotTheOnlyPaymentsAmount(String cells) throws Exception {
        StagingResponse result = csv(HEADINGS + "13-01-2026," + cells + "\n");

        assertThat(result.rows()).isEmpty();
        assertThat(result.unparseableRows()).hasSize(1);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"13-01-2026,-,RENT,1000,,9000.50,001", "13-01-2026,-,RENT,1000.00,,9000.50,001,", "13-01-2026,-,RENT,1000,,9000,001,"})
    void theOnlyPaymentIsReadWhenNothingSpeaksAgainstIt(String row) throws Exception {
        StagingResponse result = csv(HEADINGS + row + "\n");

        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE");
        assertThat(result.rows().getFirst().amount()).isEqualByComparingTo("1000");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    // ------------------------------------------------------------------- an amount that cannot be read

    /** The other side printed 0.00 and the bank left the balance out: it was staged as a payment of zero. */
    @ParameterizedTest
    @ValueSource(strings = {"7S.00,0.00,", "0.00,7S.00,", "0.00,0.00,9I75.00"})
    void aZeroBesideAnUnreadableFigureIsNotThePayment(String figures) throws Exception {
        assertLastRowReportedAndHeld("Date,Narration,Debit,Credit,Balance\n13-01-2026,RENT,1000.00,0.00,9000.00\n"
                + "14-01-2026,REFUND,0.00,250.00,9250.00\n15-01-2026,SHOP," + figures + "\n");
    }

    /** A cheque number under a heading we do not know hid that the amount beside it could not be read. */
    @ParameterizedTest
    @ValueSource(strings = {"13-01-2026,OPENING BALANCE,,,,10000.00\n", ""})
    void anUnreadableAmountHoldsTheFileWhateverElseTheRowHas(String opening) throws Exception {
        String rent = "13-01-2026,RENT,4001,1000.00,,9000.00\n";
        String refund = "14-01-2026,REFUND,4002,,250.00,9250.00\n";
        String shop = "15-01-2026,SHOP,4003,7S.00,,9175.00\n";
        for (String rows : List.of(opening + rent + refund + shop, shop + refund + rent + opening)) {
            StagingResponse result = csv("Txn Date,Description,Ref No./Cheque No.,Debit,Credit,Balance\n" + rows);
            assertThat(amounts(result)).containsExactlyInAnyOrder(money("1000.00", "250.00"));
            assertThat(result.unparseableRows()).hasSize(1);
            assertThat(hold(result.verification()).categories()).extracting(Enum::name).contains("DROPPED_TRANSACTION");
        }
    }

    // ------------------------------------------------------------------------------ random statements

    private record Payment(LocalDate date, boolean received, BigDecimal amount) {
        static Payment of(StagedRow row) {
            return new Payment(row.date(), "INCOME".equals(row.type()), row.amount().stripTrailingZeros());
        }
    }

    private static final String[] SIDES = {"Debit,Credit", "Withdrawal,Deposit", "Withdrawal Amt.,Deposit Amt.",
            "Debit Amount,Credit Amount", "DR,CR", "Dr Amount,Cr Amount", "Withdrawal (Dr.),Deposit (Cr.)", "Withdrawals,Deposits"};
    private static final String[] LAYOUTS = {"Date,Narration,%s,Balance", "Tran Date,CHQNO,PARTICULARS,%s,BAL,SOL",
            "Date,Narration,Value Date,%s,Ref No,Closing Balance", "Date,Value Date,Description,%s,Ref No,Balance,Branch",
            "Date,Narration,%s,Balance,Available Balance", "Date,Balance,Narration,%s", "Date,Closing Balance,Narration,%s,Ref No"};
    private static final String[] PLAIN = {"RENT", "SHOP CITY", "UPI/402912/SHOP", "REFUND 12"};
    private static final String[] WITH_COMMAS = {"SHOP, CITY", "SHOP,CITY,ROAD", "SHOP,,CITY", "SHOP,", "SHOP,,", "SHOP NO,12",
            "UPI,1234567", "SHOP NO,12,CITY", "PAID, DR", "SHOP, 1,500", "SHOP,-", "SHOP, ,CITY", "NO,0.00", "15,000"};

    /** A file that is not held has every payment right. The seeds are fixed, so a failure repeats. */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 2, 3})
    void noConfirmedFileHasAWrongAmountOrDirection(int batch) throws Exception {
        PreviewGenerator generator = CsvReadings.generator();
        int files = 150;
        int confirmed = 0;
        for (int n = 0; n < files; n++) {
            Random random = new Random(batch * 1_000L + n);
            List<Payment> truth = new ArrayList<>();
            String file = randomStatement(random, truth, random.nextInt(5) > 0);
            StagingResponse result = generator.generateWithContext(UUID.randomUUID(), "statement.csv",
                    new ByteArrayInputStream(file.getBytes(StandardCharsets.UTF_8))).response();
            // No table was found, as when "PAID, DR" puts a marker under "DR": the file is refused, not misread.
            if (result.verification() == null) {
                assertThat(result.rows()).as(file).isEmpty();
                continue;
            }
            if (hold(result.verification()).hold()) continue;
            confirmed++;
            assertThat(result.rows()).as(file).extracting(Payment::of).containsExactlyElementsOf(truth);
        }
        // Holding everything would pass the check above.
        assertThat(confirmed).isGreaterThan(files * 7 / 10);
    }

    private static String randomStatement(Random random, List<Payment> truth, boolean commas) {
        String layout = LAYOUTS[random.nextInt(LAYOUTS.length)];
        String unused = new String[] {"", " ", "0.00", "-"}[random.nextInt(4)];
        String extra = new String[] {"", "", "", ",", ",001", ",NOTE"}[random.nextInt(6)];
        // With the balance on the left, a row without its last cell shows nothing of having been moved.
        boolean lastCellLeftOut = random.nextInt(4) == 0 && !layout.contains("Balance,Narration");
        BigDecimal balance = BigDecimal.valueOf(100_000 + random.nextInt(90_000_000), 2);
        LocalDate date = LocalDate.of(2026, 1, 13);
        List<String> rows = new ArrayList<>();
        for (int i = 2 + random.nextInt(5); i > 0; i--) {
            date = date.plusDays(random.nextInt(3));
            boolean received = random.nextBoolean();
            BigDecimal amount = BigDecimal.valueOf(1 + random.nextInt(5_000_000), 2);
            balance = received ? balance.add(amount) : balance.subtract(amount);
            truth.add(new Payment(date, received, amount.stripTrailingZeros()));
            String[] narrations = commas && random.nextBoolean() ? WITH_COMMAS : PLAIN;
            String day = date.format(DateTimeFormatter.ofPattern("dd-MM-yyyy"));
            String row = layout.replace("Value Date", day).replace("Tran Date", day).replace("Date", day)
                    .replaceFirst("Narration|PARTICULARS|Description", narrations[random.nextInt(narrations.length)])
                    .replace("%s", received ? unused + "," + amount : amount + "," + unused)
                    .replaceFirst("Closing Balance|Balance|BAL", balance.toString())
                    .replace("Available Balance", balance.toString())
                    .replace("CHQNO", "-").replace("Ref No", random.nextBoolean() ? "" : "40" + i)
                    .replace("SOL", lastCellLeftOut ? "" : "001").replace("Branch", lastCellLeftOut ? "" : "BR1");
            rows.add(lastCellLeftOut && extra.isEmpty() ? row.replaceFirst("[, ]+$", "") : row + extra);
        }
        if (random.nextInt(3) == 0) {
            Collections.reverse(rows);
            Collections.reverse(truth);
        }
        return layout.replace("%s", SIDES[random.nextInt(SIDES.length)]) + "\n" + String.join("\n", rows) + "\n";
    }
}
