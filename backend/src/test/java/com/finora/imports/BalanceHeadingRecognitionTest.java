package com.finora.imports;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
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
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Which column headings are read as the running balance ({@link BalanceColumns}), from the uploaded
 * file through to whether the statement is held. All data is synthetic.
 */
class BalanceHeadingRecognitionTest {

    private static StagingResponse csv(String text) throws Exception {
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
        return generator.generate(UUID.randomUUID(), "statement.csv",
                new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)));
    }

    private static StagedAccountSection pdf(byte[] bytes) throws Exception {
        List<StagedAccountSection> sections = PdfGeneratorTestSupport.generator()
                .generateSections(UUID.randomUUID(), "statement.pdf", bytes);
        assertThat(sections).hasSize(1);
        return sections.get(0);
    }

    private static HoldDecision hold(VerificationReport report) {
        return TrustPredicate.evaluate(List.of(report), List.of(), LocalDate.of(2026, 12, 25));
    }

    private static List<BigDecimal> amounts(List<StagedRow> rows) {
        return rows.stream().map(StagedRow::amount).toList();
    }

    private static List<BigDecimal> balances(List<StagedRow> rows) {
        return rows.stream().map(StagedRow::balanceAfter).toList();
    }

    private static BigDecimal[] money(String... values) {
        return java.util.Arrays.stream(values).map(BigDecimal::new).toArray(BigDecimal[]::new);
    }

    // ------------------------------------------------------------------ headings that are read

    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "BAL", "Bal.", "Bal (INR)",
            "Closing Bal", "CLOSING BAL.", "Closing Bal (INR)"})
    void aCsvWithThisBalanceHeadingIsConfirmedByItsBalances(String heading) throws Exception {
        StagingResponse result = csv("Date,Narration,Withdrawal,Deposit," + heading + "\n"
                + "13/01/2026,SYNTHETIC RENT,1000.00,,9000.00\n"
                + "14/01/2026,SYNTHETIC REFUND,,250.00,9250.00\n"
                + "15/01/2026,SYNTHETIC GROCERIES,75.00,,9175.00\n");

        assertThat(amounts(result.rows())).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME", "EXPENSE");
        assertThat(balances(result.rows())).containsExactly(money("9000.00", "9250.00", "9175.00"));
        assertThat(result.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
        assertThat(result.detectedAccount().closingBalance()).isEqualByComparingTo("9175.00");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** Axis Bank's account export: the amount, its Dr/Cr marker, then "BAL" and the branch's "SOL" code. */
    @Test
    void theAxisAccountExportWithAnAmountAndADirectionColumnIsConfirmed() throws Exception {
        StagingResponse result = csv("Tran Date,CHQNO,PARTICULARS,AMOUNT,DR/CR,BAL,SOL\n"
                + "13-01-2026,,SYNTHETIC RENT,1000.00,DR,9000.00,001\n"
                + "14-01-2026,,SYNTHETIC REFUND,250.00,CR,9250.00,001\n"
                + "15-01-2026,,SYNTHETIC GROCERIES,75.00,DR,9175.00,001\n");

        assertThat(amounts(result.rows())).containsExactly(money("1000.00", "250.00", "75.00"));
        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "INCOME", "EXPENSE");
        assertThat(result.detectedAccount().closingBalance()).isEqualByComparingTo("9175.00");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance", "Bal", "Closing Bal", "Closing Bal."})
    void aPdfWithThisBalanceHeadingIsConfirmedByItsBalances(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildLedgerWithBalanceHeadingSample(heading));

        assertThat(amounts(section.rows())).containsExactly(money("1000.00", "250.00", "75.00", "400.00"));
        assertThat(section.rows()).extracting(StagedRow::type)
                .containsExactly("EXPENSE", "INCOME", "EXPENSE", "EXPENSE");
        assertThat(balances(section.rows())).containsExactly(money("9000.00", "9250.00", "9175.00", "8775.00"));
        assertThat(section.rows().get(1).description()).isEqualTo("SYNTHETIC REFUND FROM A SHOP");
        assertThat(section.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
        assertThat(section.detectedAccount().closingBalance()).isEqualByComparingTo("8775.00");
        assertThat(section.unparseableRows()).isEmpty();
        assertThat(hold(section.verification()).hold()).isFalse();
    }

    /** One AMOUNT column whose minus sign is the direction: only the balance can show which way each
     *  unsigned amount went, so it has to be found under every heading. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "Closing Bal"})
    void aSignedAmountColumnIsReadWithThisBalanceHeading(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildSignedAmountLedgerWithBalanceHeadingSample(heading));

        assertThat(section.rows()).extracting(StagedRow::type)
                .containsExactly("INCOME", "INCOME", "EXPENSE", "EXPENSE");
        assertThat(balances(section.rows())).containsExactly(money("6018.20", "6019.07", "4065.07", "3942.77"));
        assertThat(hold(section.verification()).hold()).isFalse();
    }

    /** A day's second and later payments print no date of their own, only their own balance, which is
     *  what tells them apart. Merged into one row, two of them would be lost while the balances that
     *  were left still agreed. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "CLOSING BALANCE (INR)", "Bal", "Closing Bal"})
    void paymentsSharingOnePrintedDateStaySeparateWithThisBalanceHeading(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildAmountOnLastLineSampleEveryAmountRead(heading));

        assertThat(amounts(section.rows())).containsExactly(money("50000.00", "1000.00", "500.00", "500.00", "2000.00"));
        assertThat(section.rows()).extracting(r -> r.date().toString()).containsExactly("2026-08-31", "2026-09-01",
                "2026-09-01", "2026-09-01", "2026-09-05");
        assertThat(balances(section.rows()))
                .containsExactly(money("58000.00", "57000.00", "56500.00", "56000.00", "54000.00"));
        assertThat(section.unparseableRows()).isEmpty();
        assertThat(hold(section.verification()).hold()).isFalse();
    }

    /** The same when each payment is one line. Merged, a payment could also take the next day's date. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "Closing Bal"})
    void oneLinePaymentsUnderOneDateKeepTheirAmountsAndTheirDay(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildOneLinePaymentsUnderOneDateSample(heading));

        assertThat(section.rows()).extracting(r -> r.date() + " " + r.type() + " " + r.amount() + " " + r.balanceAfter()
                + " " + r.description()).containsExactly(
                "2026-03-03 EXPENSE 1000.00 9000.00 SYNTHETIC RENT",
                "2026-03-04 EXPENSE 75.00 8925.00 SYNTHETIC GROCERIES",
                "2026-03-04 INCOME 250.00 9175.00 SYNTHETIC REFUND",
                "2026-03-04 EXPENSE 175.00 9000.00 SYNTHETIC FUEL",
                "2026-03-04 EXPENSE 300.00 8700.00 SYNTHETIC BOOKS",
                "2026-03-06 EXPENSE 400.00 8300.00 SYNTHETIC ELECTRICITY");
        assertThat(section.unparseableRows()).isEmpty();
        assertThat(hold(section.verification()).hold()).isFalse();
    }

    /** A summary box under the last payment prints its closing figure in the balance column. It is not
     *  one more payment of that day, so nothing read from it carries the payment's date. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "Closing Bal"})
    void aSummaryBoxUnderTheLedgerIsNotAnotherPaymentOfTheLastDay(String heading) throws Exception {
        for (boolean inTheLedgersColumns : new boolean[] {false, true}) {
            StagedAccountSection section =
                    pdf(PdfFixtureBuilder.buildLedgerWithSummaryBoxUnderItSample(heading, inTheLedgersColumns));

            assertThat(section.rows()).extracting(r -> r.date() + " " + r.type() + " " + r.amount() + " " + r.balanceAfter())
                    .containsExactly("2026-01-13 INCOME 9000.00 9000.00", "2026-01-14 EXPENSE 1000.00 8000.00",
                            "2026-01-14 EXPENSE 75.00 7925.00");
            assertThat(section.unparseableRows()).noneMatch(row -> row.raw().containsValue("14/01/2026"));
            assertThat(hold(section.verification()).hold()).isFalse();
        }
    }

    /** The same summary on one line, each label beside its figure, is not a payment either, and none of
     *  it goes into the last payment's description. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "Closing Bal"})
    void aOneLineSummaryUnderTheLedgerIsNotAnotherPaymentOfTheLastDay(String heading) throws Exception {
        for (boolean withTotals : new boolean[] {false, true}) {
            StagedAccountSection section =
                    pdf(PdfFixtureBuilder.buildLedgerWithOneLineSummaryUnderItSample(heading, withTotals));

            assertThat(section.rows()).extracting(r -> r.date() + " " + r.type() + " " + r.amount() + " "
                    + r.balanceAfter() + " " + r.description()).containsExactly(
                    "2026-01-13 EXPENSE 1000.00 9000.00 SYNTHETIC RENT",
                    "2026-01-14 EXPENSE 75.00 8925.00 SYNTHETIC GROCERIES");
            assertThat(section.unparseableRows()).isEmpty();
            assertThat(section.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
            assertThat(section.detectedAccount().closingBalance()).isEqualByComparingTo("8925.00");
            assertThat(hold(section.verification()).hold()).isFalse();
        }
    }

    /** A payment whose narration names both balances is a payment, and must not be set aside as a summary. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance"})
    void aPaymentThatMentionsBothBalancesIsStillRead(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildPaymentThatMentionsBothBalancesSample(heading));

        assertThat(section.rows()).extracting(r -> r.date() + " " + r.amount() + " " + r.balanceAfter())
                .containsExactly("2026-01-13 1000.00 9000.00", "2026-01-14 75.00 8925.00", "2026-01-14 50.00 8875.00");
    }

    /** A ledger that prints whole rupees gives a balance no decimal point to know it by. The payments are
     *  told apart by the balances themselves: each is the one beside it, moved by one amount. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Bal", "Closing Bal"})
    void wholeRupeePaymentsUnderOneDateStaySeparate(String heading) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            StagedAccountSection section =
                    pdf(PdfFixtureBuilder.buildWholeRupeePaymentsUnderOneDateSample(heading, newestFirst));

            assertThat(section.rows()).extracting(r -> r.date() + " " + r.type() + " " + r.amount() + " "
                    + r.balanceAfter() + " " + r.description()).containsExactlyInAnyOrder(
                    "2026-03-03 EXPENSE 1000 9000 SYNTHETIC RENT",
                    "2026-03-04 EXPENSE 75 8925 SYNTHETIC GROCERIES",
                    "2026-03-04 INCOME 250 9175 SYNTHETIC REFUND",
                    "2026-03-04 EXPENSE 175 9000 SYNTHETIC FUEL",
                    "2026-03-04 EXPENSE 300 8700 SYNTHETIC BOOKS",
                    "2026-03-06 EXPENSE 400 8300 SYNTHETIC ELECTRICITY");
            assertThat(section.unparseableRows()).isEmpty();
            assertThat(hold(section.verification()).hold()).isFalse();
        }
    }

    /** Loose digits under a whole-rupee ledger are not a payment: they do not follow from the balance. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance"})
    void looseDigitsUnderAWholeRupeeLedgerAreNotAPayment(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildWholeRupeeLedgerWithDigitsUnderItSample(heading));

        assertThat(section.rows()).extracting(r -> r.amount() + " " + r.balanceAfter())
                .containsExactly("1000 9000", "75 8925");
    }

    /** A ledger can have an opening balance column of its own. Its header then names both balances, as a
     *  summary box does, and the payment under it must still be read. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Running Balance", "Closing Balance", "Closing Bal"})
    void aPaymentUnderAHeaderThatNamesBothBalancesIsStillRead(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildLedgerWithAnOpeningBalanceColumnSample(heading));

        assertThat(section.rows()).extracting(r -> r.date() + " " + r.amount() + " " + r.balanceAfter())
                .containsExactly("2026-01-13 1000.00 9000.00", "2026-01-14 75.00 8925.00",
                        "2026-01-14 300.00 8625.00", "2026-01-15 250.00 8875.00");
        assertThat(section.unparseableRows()).isEmpty();
    }

    /** A figure with no balance beside it, on a ledger that prints one for every payment, is not a
     *  payment of its own. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance", "Bal", "Closing Bal"})
    void aFigureUnderAnAmountIsNotAnotherPaymentWithThisBalanceHeading(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildLedgerWithAFigureUnderAnAmountSample(heading));

        assertThat(amounts(section.rows())).containsExactly(money("1000.00", "75.00"));
        assertThat(balances(section.rows())).containsExactly(money("9000.00", "8925.00"));
    }

    /** The amount's and the balance's Dr/Cr columns share one heading; the second is the balance's. */
    @Test
    void theDirectionColumnAfterABalAbbreviationIsTheBalancesOwn() throws Exception {
        StagingResponse result = csv("Date,Narration,Amount,Dr / Cr,Bal,Dr / Cr\n"
                + "13/01/2026,SYNTHETIC RENT,1000.00,DR,9000.00,CR\n"
                + "14/01/2026,SYNTHETIC GROCERIES,75.00,DR,8925.00,CR\n");

        assertThat(result.rows()).extracting(StagedRow::type).containsExactly("EXPENSE", "EXPENSE");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    // ------------------------------------------------------- a balance is never a transaction amount

    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Bal", "Closing Bal"})
    void aBalanceIsNeverStagedAsTheAmountOfARowWhoseAmountCannotBeRead(String heading) throws Exception {
        StagingResponse result = csv("Date,Narration,Withdrawal,Deposit," + heading + "\n"
                + "13/01/2026,SYNTHETIC RENT,1000.00,,9000.00\n"
                + "14/01/2026,SYNTHETIC UNREADABLE,Rs 75 only,,8925.00\n"
                + "15/01/2026,SYNTHETIC GROCERIES,25.00,,8900.00\n");

        assertThat(amounts(result.rows())).containsExactly(money("1000.00", "25.00"));
        assertThat(result.unparseableRows()).hasSize(1);
        assertThat(hold(result.verification()).hold()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Bal", "Closing Bal"})
    void aRowThatPrintsOnlyABalanceIsNotATransaction(String heading) throws Exception {
        StagingResponse result = csv("Date,Narration,Withdrawal,Deposit," + heading + "\n"
                + "13/01/2026,OPENING BALANCE,,,10000.00\n"
                + "14/01/2026,SYNTHETIC RENT,1000.00,,9000.00\n");

        assertThat(amounts(result.rows())).containsExactly(money("1000.00"));
        assertThat(result.detectedAccount().openingBalance()).isEqualByComparingTo("10000.00");
    }

    /** Debit and credit columns under names the parser does not know must not leave the balance as the
     *  only figure it knows, and so the amount of every row. */
    @Test
    void aBalanceIsNotTakenAsTheAmountWhenTheAmountColumnsAreNotRecognised() throws Exception {
        StagingResponse result = csv("Date,Narration,Amount,Money Out,Bal\n"
                + "13/01/2026,SYNTHETIC RENT,,1000.00,9000.00\n"
                + "14/01/2026,SYNTHETIC GROCERIES,,75.00,8925.00\n");

        assertThat(result.rows()).isEmpty();
        assertThat(result.unparseableRows()).hasSize(2);
    }

    // ------------------------------------- a direction the statement did not settle, beside a balance

    /** One amount column, money out printed with a minus and money in unsigned. An unsigned amount is
     *  read as money out, and the balances contradict that on every row except the oldest: nothing
     *  comes before it to compare. A wrong direction there must not import as confirmed. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance", "Bal", "Closing Bal"})
    void anUnsignedFirstAmountBesideSignedOnesIsHeld(String heading) throws Exception {
        String header = "Date,Narration,Amount," + heading + "\n";
        List<String> rows = List.of("02/03/2026,SYNTHETIC RECEIPT,390.00,15390.00\n",
                "13/03/2026,SYNTHETIC RENT,-800.00,14590.00\n",
                "14/03/2026,SYNTHETIC GROCERIES,-90.00,14500.00\n",
                "15/03/2026,SYNTHETIC FUEL,-500.00,14000.00\n");

        for (List<String> order : List.of(rows, rows.reversed())) {
            HoldDecision decision = hold(csv(header + String.join("", order)).verification());

            assertThat(decision.categories()).containsExactly(TrustPredicate.Category.COLUMN_AMBIGUITY);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance", "Bal", "Closing Bal"})
    void anUnsignedFirstAmountIsHeldInAPdfOfUnknownProduct(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildSignedAmountLedgerOfUnknownProductSample(heading));

        assertThat(amounts(section.rows())).containsExactly(money("390.00", "800.00", "90.00", "500.00", "100.00"));
        // Read correctly, or held: never a wrong direction that imports.
        assertThat(section.rows().get(0).type().equals("INCOME") || hold(section.verification()).hold()).isTrue();
        assertThat(section.rows().subList(1, 5)).extracting(StagedRow::type).containsOnly("EXPENSE");
    }

    /** Three rows whose product the parser does not settle: the salary on the first one is read as
     *  money out, and every other amount check passes. */
    @Test
    void anUnsignedSalaryOnTheFirstRowOfAShortLedgerIsHeld() throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildFuturePeriodLedgerSample());

        assertThat(section.rows()).extracting(StagedRow::type).containsOnly("EXPENSE");
        assertThat(hold(section.verification()).categories())
                .containsExactly(TrustPredicate.Category.COLUMN_AMBIGUITY);
    }

    /** A savings ledger whose credits the balances proved is settled, so it is not held. */
    @ParameterizedTest
    @ValueSource(strings = {"Balance", "Closing Balance", "Bal", "Closing Bal"})
    void aSignedLedgerWhoseCreditsTheBalancesProveIsConfirmed(String heading) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildSignedAmountLedgerWithBalanceHeadingSample(heading));

        assertThat(section.rows()).extracting(StagedRow::type).containsExactly("INCOME", "INCOME", "EXPENSE", "EXPENSE");
        assertThat(hold(section.verification()).hold()).isFalse();
    }

    /** Nothing here is unsettled: every amount signed, every unsigned one shown to be money out by the
     *  balance above it, or a column of unsigned payments with no sign to read a meaning from. */
    @ParameterizedTest
    @ValueSource(strings = {
            "13/03/2026,A,-100.00,900.00\n14/03/2026,B,-50.00,850.00\n15/03/2026,C,-50.00,800.00\n",
            "13/03/2026,A,-100.00,900.00\n14/03/2026,B,50.00,850.00\n15/03/2026,C,-50.00,800.00\n",
            "13/03/2026,A,100.00,900.00\n14/03/2026,B,50.00,850.00\n15/03/2026,C,50.00,800.00\n",
            "13/03/2026,A,+100.00,900.00\n14/03/2026,B,-50.00,850.00\n15/03/2026,C,-50.00,800.00\n",
            "13/03/2026,A,100.00 Dr,900.00\n14/03/2026,B,-50.00,850.00\n15/03/2026,C,-50.00,800.00\n"})
    void aSettledDirectionBesideTheBalanceIsNotHeld(String rows) throws Exception {
        StagingResponse result = csv("Date,Narration,Amount,Bal\n" + rows);

        assertThat(hold(result.verification()).hold()).isFalse();
    }

    // ------------------------------------------------------------- headings that are not the balance

    /** An available balance can count a credit limit or leave out uncleared money, so beside a closing
     *  balance the closing one is read, whichever is printed first. */
    @ParameterizedTest
    @ValueSource(strings = {"Closing Balance,Available Balance", "Available Balance,Closing Balance",
            "Bal,Available Balance", "Available Balance,Closing Bal"})
    void theClosingBalanceWinsOverAnAvailableBalance(String headings) throws Exception {
        boolean availableFirst = headings.startsWith("Available");
        StringBuilder text = new StringBuilder("Date,Narration,Withdrawal,Deposit," + headings + "\n");
        String[][] rows = {{"13/01/2026,SYNTHETIC RENT,1000.00,", "9000.00", "59000.00"},
                {"14/01/2026,SYNTHETIC GROCERIES,75.00,", "8925.00", "58925.00"}};
        for (String[] r : rows) {
            text.append(r[0]).append(',').append(availableFirst ? r[2] + "," + r[1] : r[1] + "," + r[2]).append('\n');
        }

        StagingResponse result = csv(text.toString());

        assertThat(balances(result.rows())).containsExactly(money("9000.00", "8925.00"));
        assertThat(result.detectedAccount().closingBalance()).isEqualByComparingTo("8925.00");
        assertThat(hold(result.verification()).hold()).isFalse();
    }

    /** On its own it is not read at all. The movements would agree, since a limit is the same on every
     *  row, but the account would be given a closing balance that includes money it does not hold. */
    @ParameterizedTest
    @ValueSource(strings = {"Available Balance", "Avl Bal", "Balance Amt", "Balance Amount"})
    void aHeadingThatMayNotBeTheRunningBalanceIsNotReadAsOne(String heading) throws Exception {
        StagingResponse result = csv("Date,Narration,Withdrawal,Deposit," + heading + "\n"
                + "13/01/2026,SYNTHETIC RENT,1000.00,,59000.00\n"
                + "14/01/2026,SYNTHETIC GROCERIES,75.00,,58925.00\n");

        assertThat(amounts(result.rows())).containsExactly(money("1000.00", "75.00"));
        assertThat(result.rows()).allSatisfy(r -> assertThat(r.balanceAfter()).isNull());
        assertThat(result.detectedAccount().closingBalance()).isNull();
        assertThat(hold(result.verification()).categories())
                .containsExactly(TrustPredicate.Category.AMOUNTS_NOT_CONFIRMED);
    }
}
