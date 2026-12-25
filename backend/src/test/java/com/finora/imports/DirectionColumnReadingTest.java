package com.finora.imports;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.StagedRow;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder;
import com.finora.imports.pdf.fixtures.PdfFixtureBuilder.Figures;
import com.finora.imports.trust.HoldDecision;
import com.finora.imports.trust.TrustPredicate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A ledger that states each payment's direction in a Dr/Cr column of its own: the marker is read from
 * that column whichever way the figures are printed, and a payment whose marker was not read is never
 * imported on an assumed direction. All data is synthetic.
 */
class DirectionColumnReadingTest {

    private static final String[] PAYMENTS = {
            "2026-03-03 INCOME 908 10908 SYNTHETIC RECEIPT",
            "2026-03-04 EXPENSE 1000 9908 SYNTHETIC RENT",
            "2026-03-04 INCOME 250 10158 SYNTHETIC REFUND",
            "2026-03-04 EXPENSE 75 10083 SYNTHETIC FUEL",
            "2026-03-06 EXPENSE 300 9783 SYNTHETIC BOOKS"};

    private static StagedAccountSection pdf(byte[] bytes) throws Exception {
        List<StagedAccountSection> sections = PdfGeneratorTestSupport.generator()
                .generateSections(UUID.randomUUID(), "statement.pdf", bytes);
        assertThat(sections).hasSize(1);
        return sections.get(0);
    }

    private static HoldDecision hold(StagedAccountSection section) {
        return TrustPredicate.evaluate(List.of(section.verification()), List.of(), LocalDate.of(2026, 12, 25));
    }

    private static List<String> read(StagedAccountSection section) {
        return section.rows().stream().map(DirectionColumnReadingTest::read).toList();
    }

    private static String read(StagedRow r) {
        return r.date() + " " + r.type() + " " + r.amount().stripTrailingZeros().toPlainString() + " "
                + r.balanceAfter().stripTrailingZeros().toPlainString() + " " + r.description();
    }

    // ------------------------------------------------------------- the marker stays in its column

    /** Printed in whole rupees, the figures and the marker were all measured as narration. Every marker
     *  went into its payment's description, and the oldest receipt was imported as a payment. */
    @ParameterizedTest
    @EnumSource(Figures.class)
    void theMarkerIsReadHoweverTheFiguresArePrinted(Figures figures) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            for (boolean onePrintedDate : new boolean[] {false, true}) {
                for (boolean wrapped : new boolean[] {false, true}) {
                    StagedAccountSection section = pdf(PdfFixtureBuilder.buildDirectionColumnLedgerSample(
                            figures, newestFirst, onePrintedDate, wrapped));

                    String layout = "newestFirst=" + newestFirst + " onePrintedDate=" + onePrintedDate + " wrapped=" + wrapped;
                    String[] expected = java.util.Arrays.stream(PAYMENTS)
                            .map(p -> wrapped ? p + " NEAR MARKET" : p).toArray(String[]::new);
                    assertThat(read(section)).as(layout).containsExactlyInAnyOrder(expected);
                    assertThat(section.detectedAccount().openingBalance()).as(layout).isEqualByComparingTo("10000");
                    assertThat(section.detectedAccount().closingBalance()).as(layout).isEqualByComparingTo("9783");
                    assertThat(section.unparseableRows()).as(layout).isEmpty();
                    assertThat(hold(section).hold()).as(layout).isFalse();
                }
            }
        }
    }

    /** The first text column is blank here, so it was the one measured across the page: it took the
     *  marker and the narration printed after the figures. */
    @Test
    void theMarkerAndTheNarrationAfterTheFiguresStayInTheirColumns() throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildWholeRupeeLedgerWithNarrationLastSample());

        assertThat(read(section)).containsExactlyInAnyOrder(
                "2026-03-03 INCOME 250 11158 SYNTHETIC RECEIPT",
                "2026-03-04 EXPENSE 1000 10158 SYNTHETIC RENT",
                "2026-03-05 EXPENSE 75 10083 SYNTHETIC FUEL",
                "2026-03-06 EXPENSE 300 9783 SYNTHETIC BOOKS");
        assertThat(hold(section).hold()).isFalse();
    }

    /** A reference is digits with no decimal point too. It is still the reference, not the amount. */
    @Test
    void aReferenceOfDigitsBesideWholeRupeesIsStillTheReference() throws Exception {
        StagedAccountSection section = pdf(PdfFixtureBuilder.buildWholeRupeeLedgerWithReferencesSample());

        assertThat(read(section)).containsExactly(
                "2026-03-03 INCOME 908 10908 SYNTHETIC RECEIPT",
                "2026-03-04 EXPENSE 1000 9908 SYNTHETIC RENT",
                "2026-03-05 EXPENSE 75 9833 SYNTHETIC FUEL",
                "2026-03-06 EXPENSE 300 9533 SYNTHETIC BOOKS");
        assertThat(section.rows()).extracting(StagedRow::referenceNumber)
                .containsExactly("900000001", "900000002", "900000003", null);
        assertThat(hold(section).hold()).isFalse();
    }

    // ------------------------------------------------------------- a marker that was not read

    /** Whatever loses a marker, the oldest payment's direction is then unknown: no balance comes before
     *  it. It is read as money out, every amount check agrees with that, and the file must be held. */
    @ParameterizedTest
    @CsvSource({"Dr/Cr,true", "Dr/Cr,false", "Dr / Cr,true", "Dr / Cr,false", "Cr/Dr,false", "Type,true", "Type,false",
            "Type (DR/CR),true", "Type (DR/CR),false"})
    void aPaymentWhoseMarkerWasNotReadIsHeld(String heading, boolean onlyTheOldest) throws Exception {
        for (boolean newestFirst : new boolean[] {false, true}) {
            StagedAccountSection section = pdf(PdfFixtureBuilder.buildDirectionColumnWithUnreadMarkersSample(
                    heading, onlyTheOldest, newestFirst));

            assertThat(section.rows()).hasSize(4);
            assertThat(hold(section).categories()).as("newestFirst=" + newestFirst)
                    .containsExactly(TrustPredicate.Category.COLUMN_AMBIGUITY);
        }
    }

    private static VerificationFinding check(String directionHeading, String... directionAmountBalance) {
        List<Map<String, String>> rows = new ArrayList<>();
        int day = 10;
        for (String r : directionAmountBalance) {
            String[] cell = r.split("\\|", -1);
            Map<String, String> row = new LinkedHashMap<>();
            row.put("Date", day++ + "/03/2026");
            if (!cell[0].isEmpty()) row.put(directionHeading, cell[0]);
            row.put("Amount", cell[1]);
            row.put("Balance", cell[2]);
            rows.add(row);
        }
        return new ColumnAmbiguityValidator().check(rows, List.of(), null, null,
                List.of("Date", directionHeading, "Amount", "Balance"));
    }

    /** Only the payment in doubt is named: the balance settles a later one that lost its marker. */
    @Test
    void namesOnlyThePaymentTheBalanceDoesNotSettle() {
        VerificationFinding finding = check("Dr/Cr", "|908|10908", "|1000|9908", "CR|250|10158", "DR|75|10083");

        assertThat(finding.outcome()).isEqualTo("WARNING");
        assertThat(finding.details().get("ambiguities")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST)
                .singleElement().asString().contains("rowIndex=0", "DIRECTION_NOT_STATED", "908");
    }

    /** Printed newest first, the balance before a payment is on the line under it. */
    @Test
    void namesOnlyThePaymentTheBalanceDoesNotSettleWhenPrintedNewestFirst() {
        VerificationFinding finding = check("Dr/Cr", "DR|300|9533", "|75|9833", "|1000|9908", "|908|10908");

        assertThat(finding.details().get("ambiguities")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST)
                .singleElement().asString().contains("rowIndex=3", "908");
    }

    /** An opening balance line above it is a balance to compare with. */
    @Test
    void anOpeningBalanceLineSettlesTheOldestPayment() {
        VerificationFinding finding = check("Dr/Cr", "||10908", "|1000|9908", "DR|75|9833");

        assertThat(finding.outcome()).isEqualTo("VERIFIED");
    }

    /** "Type" can also head the kind of payment. Such a table says nothing about direction, so its oldest
     *  payment is in doubt for that reason and not for a marker that went unread. */
    @ParameterizedTest
    @ValueSource(strings = {"UPI", "NEFT"})
    void aTypeColumnThatNamesTheKindOfPaymentIsNotADirectionColumn(String kind) {
        VerificationFinding finding = check("Type", kind + "|1000|9000", kind + "|75|8925", "|50|8875");

        assertThat(finding.details().get("ambiguities")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST)
                .singleElement().asString().contains("rowIndex=0", ColumnAmbiguityValidator.DIRECTION_NOT_PROVEN);
    }

    @Test
    void aTableWhereEveryPaymentHasItsMarkerIsSettled() {
        assertThat(check("Dr/Cr", "CR|908|10908", "DR|1000|9908", "DR|75|9833").outcome()).isEqualTo("VERIFIED");
    }
}
