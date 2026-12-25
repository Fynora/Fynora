package com.finora.imports;

import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.UnparseableRow;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.imports.product.ProductDiscovery;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import com.finora.repository.TransactionRepository;
import com.finora.service.CategorizationService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A CSV whose money-out and money-in columns are headed only "DR" and "CR", as Axis Bank's account
 * export is, from the uploaded file through to whether it is held. The same two words also head
 * columns that hold nothing but a direction marker, which must never be read as amounts.
 *
 * <p>All data is synthetic. The layout comes from published descriptions of the export, not from a
 * sample: account details above the table, day-first dates, amounts padded with spaces and printed
 * without commas, a single space in the unused column, "-" for no cheque number, and notes under the
 * last row.
 */
class DrCrAmountColumnsTest {

    private static final String AXIS_EXPORT = """
            Name :- SYNTHETIC CUSTOMER
            Joint Holder :- -
            IFSC Code :- UTIB0000000
            Statement of Account No - XXXXXXXXXXX0000 for the period (From : 01-01-2026 To : 31-01-2026)

            Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL
            13-01-2026,-,SYNTHETIC RENT,         1000.00, ,         9000.00,001
            14-01-2026,-,SYNTHETIC REFUND, ,          250.00,         9250.00,001
            15-01-2026,000123,SYNTHETIC CHEQUE,           75.00, ,         9175.00,001

            Unless the constituent notifies the bank immediately, of any discrepancy, found, by them, it will be taken
            The closing balance, as shown, includes the credit, and any interest, up to the date of the statement
            We would like to reiterate, that, as a policy, the bank, does not ask for a password
            Legends :
            SYN - Synthetic legend entry
            """;

    private static StagingResponse csv(String text) throws Exception {
        return generate(text).response();
    }

    private static PreviewGenerator.CsvGenerationResult generate(String text) throws Exception {
        CategorizationService cs = mock(CategorizationService.class);
        var none = new CategorizationService.Suggestion("Uncategorized", "default", null, null, null);
        when(cs.suggestReadOnly(any(), any(), any(), any())).thenReturn(none);
        when(cs.suggestReadOnly(any(), any(), any(), any(), any())).thenReturn(none);
        when(cs.suggestReadOnly(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(none);
        TransactionRepository tr = mock(TransactionRepository.class);
        when(tr.findPotentialDuplicatesByUserAndAccountIdIn(any(), any(), any(), any(), any())).thenReturn(List.of());
        PreviewGenerator generator = new PreviewGenerator(new CsvParser(),
                new TransactionNormalizer(cs, new DuplicateDetector(tr, TestAccountRepositories.anyLive()), TestRuleEngines.empty()),
                new StatementValidator(ProductDiscovery.standard()),
                new ImportVerifier(new BalanceChainValidator(), new StatementTotalsValidator(), new SummaryTotalsValidator(),
                        new ColumnAmbiguityValidator(), new RowAccountingValidator(), new CreditCardStatementTotalsValidator(),
                        new CreditCardFlowReconciliationValidator(), new DescriptionCorruptionValidator()),
                TestRuleEngines.empty());
        return generator.generateWithContext(UUID.randomUUID(), "statement.csv",
                new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    private static HoldDecision hold(VerificationReport report) {
        return TrustPredicate.evaluate(List.of(report), List.of(), LocalDate.of(2026, 12, 25));
    }

    private static List<BigDecimal> amounts(StagingResponse result) {
        return result.rows().stream().map(StagedRow::amount).toList();
    }

    private static BigDecimal[] money(String... values) {
        return Arrays.stream(values).map(BigDecimal::new).toArray(BigDecimal[]::new);
    }

    // ------------------------------------------------------------------------ the export itself

    @Test
    void theAxisExportIsReadAndConfirmed() throws Exception {
        StagingResponse result = csv(AXIS_EXPORT);

        assertThat(result.rows()).extracting(StagedRow::date).containsExactly(
                LocalDate.of(2026, 1, 13), LocalDate.of(2026, 1, 14), LocalDate.of(2026, 1, 15));
        assertThat(result.rows()).extracting(StagedRow::description)
                .containsExactly("SYNTHETIC RENT", "SYNTHETIC REFUND", "SYNTHETIC CHEQUE");
        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME", "EXPENSE");
        assertThat(result.rows()).extracting(StagedRow::balanceAfter)
                .containsExactly(money("9000.00", "9250.00", "9175.00"));
        assertThat(result.rows()).extracting(StagedRow::referenceNumber).containsExactly(null, null, "000123");
        assertThat(result.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
        assertThat(result.detectedAccount().closingBalance()).isEqualByComparingTo("9175.00");
        assertThat(result.detectedAccount().bank().id()).isEqualTo("AXIS");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** The spreadsheet form of the same export numbers its rows and can be saved as a CSV. */
    @Test
    void theAxisExportWithASerialNumberColumnIsReadAndConfirmed() throws Exception {
        StagingResponse result = csv("SRL NO,Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL\n"
                + "1,13-01-2026,-,SYNTHETIC RENT,1000.00, ,9000.00,001\n"
                + "2,14-01-2026,-,SYNTHETIC REFUND, ,250.00,9250.00,001\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"DR,CR", "Dr,Cr", "Dr.,Cr.", "DR (INR),CR (INR)", " DR , CR "})
    void theColumnsAreReadHoweverTheirHeadingsAreWritten(String headings) throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS," + headings + ",BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,0.00,9000.00\n"
                + "14-01-2026,SYNTHETIC REFUND,0.00,250.00,9250.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** Which side the money is on comes from the heading, not from the order of the columns. */
    @Test
    void theCreditColumnMayComeFirst() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,CR,DR,BAL\n"
                + "13-01-2026,SYNTHETIC RENT,,1000.00,9000.00\n"
                + "14-01-2026,SYNTHETIC REFUND,250.00,,9250.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** A month in which money only came in leaves the whole DR column empty. */
    @Test
    void oneOfTheTwoColumnsMayBeEmptyThroughout() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,DR,CR,BAL\n"
                + "13-01-2026,SYNTHETIC SALARY, ,1000.00,11000.00\n"
                + "14-01-2026,SYNTHETIC REFUND, ,250.00,11250.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("INCOME", "INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** One damaged amount holds the file, and is reported as its own row, as under any other heading. */
    @Test
    void oneUnreadableAmountIsReportedAndTheFileIsHeld() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,DR,CR,BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,,9000.00\n"
                + "14-01-2026,SYNTHETIC UNREADABLE,Rs 75 only,,8925.00\n"
                + "15-01-2026,SYNTHETIC GROCERIES,25.00,,8900.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "25.00"));
        assertThat(result.unparseableRows()).extracting(UnparseableRow::reason)
                .containsExactly(UnparseableReasons.UNPARSEABLE_RECOGNIZED_AMOUNT);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    /** The layout is known by the headings the file prints, not by what they are read as. */
    @Test
    void theHeadingsAreRecordedAsTheFilePrintsThem() throws Exception {
        assertThat(generate(AXIS_EXPORT).documentContext().headerNames())
                .containsExactly("Tran Date", "CHQNO", "PARTICULARS", "DR", "CR", "BAL", "SOL");
    }

    @Test
    void aMonthWithNoTransactionsIsAStatementWithNoneRatherThanAnUnknownFile() throws Exception {
        PreviewGenerator.CsvGenerationResult result = generate("Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL\n");

        assertThat(result.response().rows()).isEmpty();
        assertThat(result.response().unparseableRows()).isEmpty();
    }

    // ------------------------------------------------------ the same words over a direction marker

    /** The marker under each heading, with the amount in a column this parser does not know: no column
     *  here holds an amount it can read, so nothing is staged. */
    @ParameterizedTest
    @ValueSource(strings = {"DR,", ",CR", "Dr.,", "D,", "Y,"})
    void columnsHoldingOnlyMarkersAreNotReadAsAmounts(String markers) throws Exception {
        String file = "Tran Date,PARTICULARS,VALUE,DR,CR,BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00," + markers + ",9000.00\n"
                + "14-01-2026,SYNTHETIC GROCERIES,75.00," + markers + ",8925.00\n";

        StagingResponse result = csv(file);

        assertThat(result.rows()).isEmpty();
        assertThat(result.unparseableRows()).allSatisfy(r ->
                assertThat(r.reason()).isEqualTo(UnparseableReasons.NO_HEADER_ROW));
    }

    /** One marker among amounts says the column is not a plain amount column. */
    @Test
    void aColumnMixingMarkersAndNumbersIsNotReadAsAmounts() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,DR,CR,BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,,9000.00\n"
                + "14-01-2026,SYNTHETIC GROCERIES,75.00,DR,8925.00\n");

        assertThat(result.rows()).isEmpty();
    }

    /** A bookkeeping journal names the two accounts under these headings, now and then by a number. */
    @Test
    void columnsHoldingNamesAreNotReadAsAmounts() throws Exception {
        StagingResponse result = csv("Date,Narration,Dr,Cr,Value\n"
                + "13-01-2026,SYNTHETIC RENT,Rent,Bank,1000.00\n"
                + "14-01-2026,SYNTHETIC GROCERIES,1200,Bank,75.00\n");

        assertThat(result.rows()).isEmpty();
        assertThat(result.unparseableRows()).allSatisfy(r ->
                assertThat(r.reason()).isEqualTo(UnparseableReasons.NO_HEADER_ROW));
    }

    /** With an amount column of its own, a file is read from that column as it always was. */
    @Test
    void anAmountColumnIsReadInsteadOfTheTwo() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,AMOUNT,DR,CR,BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,,7.00,9000.00\n"
                + "14-01-2026,SYNTHETIC GROCERIES,75.00,,8.00,8925.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "EXPENSE");
    }

    /** Neither word on its own says that the other side of the money has a column too. */
    @ParameterizedTest
    @ValueSource(strings = {"DR", "CR"})
    void oneOfTheTwoHeadingsAloneIsNotEnough(String heading) throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS," + heading + ",BAL\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,9000.00\n");

        assertThat(result.rows()).isEmpty();
    }

    /** A heading printed twice does not say which of its columns is the amount. */
    @Test
    void aRepeatedHeadingIsNotReadAsAmounts() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,DR,CR,BAL,CR\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,,9000.00,\n"
                + "14-01-2026,SYNTHETIC GROCERIES,75.00,,8925.00,\n");

        assertThat(result.rows()).isEmpty();
    }

    /** A table under the headings this parser has always known is still the one that is read, even when
     *  a smaller DR and CR table is printed above it. */
    @Test
    void aTableWithKnownHeadingsIsPreferredWhereverItIs() throws Exception {
        StagingResponse result = csv("Date,DR,CR\n"
                + "13-01-2026,1000.00,250.00\n"
                + "\n"
                + "Date,Narration,Withdrawal,Deposit,Balance\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,,9000.00\n"
                + "14-01-2026,SYNTHETIC REFUND,,250.00,9250.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.rows()).extracting(StagedRow::description)
                .containsExactly("SYNTHETIC RENT", "SYNTHETIC REFUND");
    }

    // -------------------------------------------------------- a comma nobody quoted in a narration

    private static final String HEADINGS = "Tran Date,CHQNO,PARTICULARS,DR,CR,BAL,SOL\n";
    private static final String RENT = "13-01-2026,-,SYNTHETIC RENT,1000.00, ,9000.00,001\n";
    private static final String REFUND = "14-01-2026,-,SYNTHETIC REFUND, ,250.00,9250.00,001\n";

    /** The comma pushes the row's other cells one column on, so a payment's amount lands under CR. On the
     *  last row no later balance contradicts that, and it was confirmed as money in. */
    @ParameterizedTest
    @ValueSource(strings = {"SHOP, CITY", "SHOP, ROAD, CITY", "SHOP,,CITY", "SHOP NO,12", "PAID, DR"})
    void aCommaInANarrationDoesNotMoveTheAmountToTheOtherSide(String narration) throws Exception {
        String debit = "15-01-2026,-," + narration + ",75.00, ,9175.00,001\n";
        String credit = "15-01-2026,-," + narration + ", ,75.00,9325.00,001\n";

        StagingResponse paid = csv(HEADINGS + RENT + REFUND + debit);
        assertThat(paid.rows().get(2).type()).isEqualTo("EXPENSE");
        assertThat(paid.rows().get(2).amount()).isEqualByComparingTo("75.00");
        assertThat(paid.rows().get(2).balanceAfter()).isEqualByComparingTo("9175.00");
        assertThat(paid.rows().get(2).description()).isEqualTo(narration);
        assertThat(hold(paid.verification()).hold()).isFalse();

        if (narration.equals("SHOP NO,12")) return; // may be read two ways: the next test
        StagingResponse received = csv(HEADINGS + RENT + REFUND + credit);
        assertThat(received.rows().get(2).type()).isEqualTo("INCOME");
        assertThat(received.rows().get(2).amount()).isEqualByComparingTo("75.00");
        assertThat(received.rows().get(2).description()).isEqualTo(narration);
        assertThat(hold(received.verification()).hold()).isFalse();
    }

    /** 12 paid leaving 75.00, or 75.00 received: the row does not say, so it is reported and the file held. */
    @ParameterizedTest
    @ValueSource(strings = {
            "15-01-2026,-,SHOP NO,12, ,75.00,9325.00,001\n",       // two readings
            "15-01-2026,-,SHOP NO,12,,75,9325,001\n",              // the same, in whole rupees
            "15-01-2026,-,SYNTHETIC FEE,75.00, ,9175.00,001,002\n", // an extra cell at the end instead
            "15-01-2026,-,SHOP, CITY,75.00, ,9I75.00,001\n",       // moved, with a damaged balance
            "15-01-2026,-,SHOP, CITY,7S.00, ,9175.00,001\n",       // moved, and damaged as well
            "15-01-2026,-,SHOP, CITY, , ,9175.00,001\n"})          // moved, with no amount on either side
    void aRowThatCannotBePutBackIsReportedAndTheFileIsHeld(String row) throws Exception {
        for (String file : List.of(HEADINGS + RENT + REFUND + row, HEADINGS + row + RENT + REFUND)) {
            StagingResponse result = csv(file);

            assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
            assertThat(result.unparseableRows()).hasSize(1);
            assertThat(hold(result.verification()).hold()).isTrue();
        }
    }

    /** 0.00 is what a bank prints on the side that did not move, never the payment itself. */
    @Test
    void zeroIsNotTakenForThePaymentWhenARowIsPutBack() throws Exception {
        StagingResponse result = csv(HEADINGS + RENT + REFUND + "15-01-2026,-,SHOP, ,0.00,75.00,9325.00,001\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows().get(2).type()).isEqualTo("INCOME");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** The same shift in a row whose last cell is missing leaves no extra cell to notice it by. */
    @Test
    void wordsUnderOneHeadingAndAnAmountUnderTheOtherAreNotReadAsAPayment() throws Exception {
        StagingResponse result = csv(HEADINGS + RENT + REFUND + "15-01-2026,-,SHOP, CITY,75.00, ,9175.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(result.unparseableRows()).hasSize(1);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    /** Commas in most narrations say nothing against the columns holding amounts. */
    @Test
    void aFileWithACommaInEveryNarrationIsRead() throws Exception {
        StagingResponse result = csv(HEADINGS
                + "13-01-2026,-,SHOP, CITY, ,1000.00,11000.00,001\n"
                + "14-01-2026,-,SHOP, CITY, ,250.00,11250.00,001\n"
                + "15-01-2026,-,SHOP, CITY,75.00, ,11175.00,001\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("INCOME", "INCOME", "EXPENSE");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** A comma that ends every row is not a moved row, with or without one on the heading. */
    @ParameterizedTest
    @ValueSource(strings = {"BAL,SOL\n", "BAL,SOL,\n"})
    void aCommaAtTheEndOfARowMovesNothing(String lastHeadings) throws Exception {
        StagingResponse result = csv("Tran Date,CHQNO,PARTICULARS,DR,CR," + lastHeadings
                + "12-01-2026,-,OPENING BALANCE, , ,10000.00,001,\n"
                + "13-01-2026,-,SYNTHETIC RENT,1000.00, ,9000.00,001,\n"
                + "14-01-2026,-,SYNTHETIC REFUND, ,250.00,9250.00,001,\n"
                + "15-01-2026,-,SHOP, CITY,75.00, ,9175.00,001,\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME", "EXPENSE");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    // --------------------------------------------------------------------- what counts as evidence

    /** "-" in the column that was not used is no more than an empty cell. */
    @Test
    void aDashInTheUnusedColumnIsNotEvidenceAgainstAmounts() throws Exception {
        StagingResponse result = csv("Tran Date,PARTICULARS,DR,CR,BAL\n"
                + "12-01-2026,OPENING BALANCE,-,-,10000.00\n"
                + "13-01-2026,SYNTHETIC RENT,1000.00,-,9000.00\n"
                + "14-01-2026,SYNTHETIC REFUND,-,250.00,9250.00\n"
                + "15-01-2026,SYNTHETIC UNREADABLE,7S.00,-,9175.00\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00"));
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    /** The day a row is dated by may stand in a second date column. */
    @Test
    void markersAreSeenOnRowsDatedInASecondDateColumn() throws Exception {
        StagingResponse result = csv("Date,Value Date,PARTICULARS,DR,CR,BAL\n"
                + ",13-01-2026,SYNTHETIC RENT,DR,,9000.00\n"
                + ",14-01-2026,SYNTHETIC GROCERIES,DR,,8925.00\n");

        assertThat(result.rows()).isEmpty();
        assertThat(result.unparseableRows()).allSatisfy(r ->
                assertThat(r.reason()).isEqualTo(UnparseableReasons.NO_HEADER_ROW));
    }

    /** A note whose words happen to be headings has no dated rows under it, so it heads no table. */
    @Test
    void aNoteUnderTheTableIsNotTakenForItsHeadings() throws Exception {
        StagingResponse result = csv(AXIS_EXPORT + "Check the entry, date, amount, and balance\n");

        assertThat(amounts(result)).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(hold(result.verification()).hold()).isFalse();
    }
}
