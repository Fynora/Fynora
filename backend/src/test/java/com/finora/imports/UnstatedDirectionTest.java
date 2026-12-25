package com.finora.imports;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.StagingResponse;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.dto.ImportDto.VerificationReport;
import com.finora.imports.pdf.PrintedBalanceExtractor;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder.DirectionProof;
import com.finora.imports.product.ProductDiscovery;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import com.finora.repository.TransactionRepository;
import com.finora.service.CategorizationService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * A ledger with one Amount column, no minus and no Dr/Cr says nothing about which way each payment
 * went. Every amount is read as money out, and the statement is held unless something it prints proves
 * that (Sid, 2026-12-25). All data is synthetic.
 */
class UnstatedDirectionTest {

    private static final String HEADER = "Date,Narration,Amount,Balance\n";
    private static final String LATER = "2026-03-14,B,50.00,850.00\n2026-03-15,C,50.00,800.00\n";
    private static final String LEDGER = HEADER + "2026-03-13,A,100.00,900.00\n" + LATER;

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

    private static HoldDecision hold(VerificationReport report) {
        return TrustPredicate.evaluate(List.of(report), List.of(), LocalDate.of(2026, 12, 25));
    }

    private static void assertHeldForDirection(VerificationReport report) {
        assertThat(hold(report).categories()).contains(TrustPredicate.Category.COLUMN_AMBIGUITY);
    }

    private static StagedAccountSection pdf(byte[] bytes) throws Exception {
        List<StagedAccountSection> sections = PdfGeneratorTestSupport.generator()
                .generateSections(UUID.randomUUID(), "statement.pdf", bytes);
        assertThat(sections).hasSize(1);
        assertThat(sections.get(0).rows()).hasSize(4).extracting(StagedRow::type).containsOnly("EXPENSE");
        return sections.get(0);
    }

    // ----------------------------------------------------------------------------------------- PDF

    /** The oldest receipt is read as a payment, whatever else is printed: always held. */
    @ParameterizedTest
    @EnumSource(DirectionProof.class)
    void anOldestReceiptIsNeverImportedAsAPayment(DirectionProof proof) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            StagedAccountSection section = pdf(PdfFixtureBuilder.buildUnstatedDirectionLedgerSample(true, newestFirst, proof));

            assertThat(hold(section.verification()).categories()).as("newestFirst=" + newestFirst)
                    .contains(TrustPredicate.Category.COLUMN_AMBIGUITY);
        }
    }

    /** The same ledger with an oldest payment that did go out imports once anything printed proves it. */
    @ParameterizedTest
    @EnumSource(DirectionProof.class)
    void anOldestPaymentIsImportedWhenSomethingPrintedProvesIt(DirectionProof proof) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            StagedAccountSection section = pdf(PdfFixtureBuilder.buildUnstatedDirectionLedgerSample(false, newestFirst, proof));

            assertThat(hold(section.verification()).hold()).as("newestFirst=" + newestFirst)
                    .isEqualTo(proof == DirectionProof.NONE);
        }
    }

    /** Only the payment in doubt is named, by its place in the list the customer sees. */
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void theFindingNamesTheOldestPaymentOnly(boolean newestFirst) throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildUnstatedDirectionLedgerSample(true, newestFirst, DirectionProof.NONE));

        var finding = section.verification().findings().stream()
                .filter(f -> f.rule().equals(ColumnAmbiguityValidator.RULE)).findFirst().orElseThrow();
        assertThat(finding.details().get("ambiguities")).asList().singleElement().satisfies(a -> {
            var named = (Map<?, ?>) a;
            assertThat(named.get("kind")).isEqualTo(ColumnAmbiguityValidator.DIRECTION_NOT_PROVEN);
            assertThat(section.rows().get((Integer) named.get("rowIndex")).description()).isEqualTo("SYNTHETIC RECEIPT");
        });
    }

    // ----------------------------------------------------------------------------------------- CSV

    @ParameterizedTest
    @ValueSource(strings = {
            LEDGER,
            // One payment, with no other to compare it with.
            HEADER + "2026-03-13,A,100.00,900.00\n",
            // Newest first: the oldest payment is the last line.
            HEADER + "2026-03-15,C,50.00,800.00\n2026-03-14,B,50.00,850.00\n2026-03-13,A,100.00,900.00\n",
            // A payment after the last printed balance is as unproven as the oldest.
            HEADER + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,100.00,900.00\n2026-03-14,B,50.00,\n",
            // A total marked "Cr" is not a payment, so the table still marks none of its credits.
            HEADER + "2026-03-13,A,100.00,900.00\n2026-03-14,B,50.00,850.00\n,Page Total,150.00 Cr,850.00\n",
            HEADER + "2026-03-12,OPENING BALANCE,1000.00 Cr,1000.00\n2026-03-13,A,100.00,\n2026-03-14,B,50.00,870.00\n",
            // Marked payments say the plain amounts may be the receipts.
            HEADER + "2026-03-13,A,100.00,900.00\n2026-03-14,B,50.00 Dr,850.00\n2026-03-15,C,50.00 Dr,800.00\n"})
    void aPaymentNothingProvesHoldsTheFile(String text) throws Exception {
        assertHeldForDirection(csv(text).verification());
    }

    @ParameterizedTest
    @ValueSource(strings = {
            // The balance before the oldest payment, inside the table.
            HEADER + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,100.00,900.00\n" + LATER,
            HEADER + ",BALANCE BROUGHT FORWARD,,1000.00\n2026-03-13,A,100.00,900.00\n" + LATER,
            // One balance printed for a day's payments: together they are exactly the fall.
            HEADER + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,60.00,\n2026-03-13,B,40.00,900.00\n" + LATER,
            // Newest first, with the last balance repeated at a page break.
            HEADER + "2026-03-15,C,50.00,800.00\n2026-03-14,B,50.00,850.00\n,CARRIED FORWARD,,850.00\n"
                    + "2026-03-13,A,100.00,900.00\n2026-03-12,OPENING BALANCE,,1000.00\n",
            // A page total is not a payment of the next page.
            HEADER + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,100.00,900.00\n,PAGE TOTAL,100.00,\n" + LATER,
            // A day with a marked credit in it: 1000 - 100 + 30 - 50.
            HEADER + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,100.00,\n2026-03-13,B,30.00 Cr,\n2026-03-13,C,50.00,880.00\n",
            // Only the credits are marked, so the plain amounts are the debits.
            HEADER + "2026-03-13,A,100.00,900.00\n2026-03-14,B,50.00 Cr,950.00\n2026-03-15,C,50.00,900.00\n"})
    void aPaymentTheTableProvesIsNotHeld(String text) throws Exception {
        assertThat(hold(csv(text).verification()).categories()).isEmpty();
    }

    /** A receipt among a day's payments makes the fall smaller than their sum. */
    @Test
    void aReceiptAmongADaysPaymentsIsNotProven() throws Exception {
        StagingResponse result = csv(HEADER
                + "2026-03-12,OPENING BALANCE,,1000.00\n2026-03-13,A,60.00,\n2026-03-13,RECEIPT,40.00,980.00\n");

        assertThat(hold(result.verification()).categories()).contains(TrustPredicate.Category.COLUMN_AMBIGUITY);
    }

    /** An opening balance above the table counts only when the oldest payment really follows from it. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "Opening Balance,1000.00      | false",
            "Opening Balance:,,1000       | false",
            "Opening Balance: Rs. 1000.00 | false",
            "Opening Balance:1000.00      | false",
            "Opening Balance -1000.00     | true",
            "Balance B/F,1000.00 Cr       | false",
            "Opening Balance,800.00       | true",
            "Opening Balance,1000.00 Dr   | true",
            "Opening Balance,01/03/2026   | true",
            "Opening Date,1000.00         | true"})
    void anOpeningBalanceAboveTheTableSettlesOnlyWhatItAgreesWith(String line, boolean held) throws Exception {
        assertThat(hold(csv(line + "\n" + LEDGER).verification()).hold()).isEqualTo(held);
    }

    /** Newest first, a closing balance line printed under the oldest payment does not hide the opening one. */
    @ParameterizedTest
    @CsvSource({"1000.00, false", "800.00, true"})
    void aClosingBalanceLineUnderTheOldestPaymentDoesNotHideTheOpeningBalance(String opening, boolean held) throws Exception {
        StagingResponse result = csv("Opening Balance," + opening + "\n" + HEADER
                + "2026-03-15,C,50.00,800.00\n2026-03-14,B,50.00,850.00\n2026-03-13,A,100.00,900.00\n,CLOSING BALANCE,,800.00\n");

        assertThat(hold(result.verification()).hold()).isEqualTo(held);
    }

    @Test
    void twoOpeningBalancesThatDisagreeProveNothing() {
        List<String[]> lines = new ArrayList<>();
        lines.add(new String[] {"Opening Balance", "1000.00"});
        assertThat(PrintedBalanceExtractor.openingAbove(lines)).isEqualByComparingTo("1000.00");
        lines.add(new String[] {"Opening Balance", "1000"});
        assertThat(PrintedBalanceExtractor.openingAbove(lines)).isEqualByComparingTo("1000.00");
        lines.add(new String[] {"Opening Balance", "2000.00"});
        assertThat(PrintedBalanceExtractor.openingAbove(lines)).isNull();
    }

    // ------------------------------------------------------------------ evidence against evidence

    private static VerificationFinding finding(String opening) {
        List<Map<String, String>> rows = List.of(
                Map.of("Date", "13/03/2026", "Amount", "100.00", "Balance", "900.00"),
                Map.of("Date", "14/03/2026", "Amount", "50.00", "Balance", "850.00"));
        return new ColumnAmbiguityValidator().check(rows, List.of(), new int[] {0, 1}, null, null,
                opening == null ? null : new BigDecimal(opening));
    }

    /** Totals that agree settle a payment nothing else speaks to, but not one the printed opening balance
     *  contradicts. Totals that disagree settle nothing, and do not unsettle a payment that balance proves. */
    @ParameterizedTest
    @CsvSource(nullValues = "-", value = {
            "-, NOT_APPLICABLE, DIRECTION_NOT_PROVEN", "-, FAILED, DIRECTION_NOT_PROVEN", "-, VERIFIED, -",
            "800, NOT_APPLICABLE, DIRECTION_CONTRADICTED", "800, FAILED, DIRECTION_CONTRADICTED",
            "800, VERIFIED, DIRECTION_CONTRADICTED",
            "1000, NOT_APPLICABLE, -", "1000, FAILED, -", "1000, VERIFIED, -"})
    void whatThePrintedFiguresSettle(String opening, String totals, String left) {
        VerificationFinding settled = ColumnAmbiguityValidator.settledByPrintedTotals(finding(opening),
                new VerificationFinding(SummaryTotalsValidator.RULE, totals, Map.of()));

        assertThat(settled.outcome()).isEqualTo(left == null ? "VERIFIED" : "WARNING");
        assertThat(settled.details().get("ambiguousRows")).isEqualTo(left == null ? 0 : 1);
        if (left == null) assertThat(settled.details()).doesNotContainKeys("ambiguities", "explanation");
        else assertThat(settled.details().get("ambiguities")).asString().contains(left, "rowIndex=0");
    }

    /** The totals settle the direction only: another ambiguity on the statement still holds it. */
    @Test
    void theTotalsLeaveEveryOtherAmbiguity() {
        Map<String, Object> other = Map.of("rowIndex", 1, "kind", ColumnAmbiguityValidator.DATE_ORDER_NOT_SETTLED,
                "column", "Date", "value", "03/04/2026");
        List<Object> both = new ArrayList<>((List<?>) finding(null).details().get("ambiguities"));
        both.add(other);
        Map<String, Object> details = new LinkedHashMap<>(finding(null).details());
        details.put("ambiguities", both);

        VerificationFinding left = ColumnAmbiguityValidator.settledByPrintedTotals(
                new VerificationFinding(ColumnAmbiguityValidator.RULE, "WARNING", details),
                new VerificationFinding(SummaryTotalsValidator.RULE, "VERIFIED", Map.of()));

        assertThat(left.outcome()).isEqualTo("WARNING");
        assertThat(left.details()).containsEntry("ambiguities", List.of(other)).containsEntry("ambiguousRows", 1)
                .containsEntry(ColumnAmbiguityValidator.ROW_INDEX_BASIS, ColumnAmbiguityValidator.ROWS_SHOWN);
    }
}
