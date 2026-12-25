package com.finora.imports;

import com.finora.dto.ImportDto.StagedAccountSection;
import com.finora.dto.ImportDto.VerificationFinding;
import com.finora.imports.pdf.PositionedText;
import com.finora.imports.pdf.acquisition.AcquiredDocument;
import com.finora.imports.trust.TrustPredicate;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * A ledger that ends one page with "Balance Carried Forward" and opens the next with "Balance
 * Brought Forward". Both lines restate a balance part way through the statement; neither is its
 * opening or closing balance. All values synthetic.
 */
class CarriedBalanceStatementTest {

    private static final float[] X = {36f, 110f, 330f, 410f, 490f};
    private static final String[] HEADER = {"Date", "Narration", "Withdrawals", "Deposits", "Balance"};

    /** Lays a ledger out line by line, as the text extractor would return it. */
    private static final class Ledger {
        private final List<PositionedText> runs = new ArrayList<>();
        private int page = 0;
        private float y = 80f;

        Ledger() {
            line("Statement of Account");
            line(HEADER);
        }

        Ledger line(String... cells) {
            for (int i = 0; i < cells.length; i++) {
                if (!cells[i].isEmpty()) runs.add(new PositionedText(cells[i], X[i], y, page, cells[i].length() * 4.4f));
            }
            y += 14f;
            return this;
        }

        Ledger balanceLine(String label, String figure) {
            return line("", label, "", "", figure);
        }

        Ledger carriedOver(String figure) {
            balanceLine("Balance Carried Forward", figure);
            page++;
            y = 80f;
            return line(HEADER).balanceLine("Balance Brought Forward", figure);
        }

        StagedAccountSection read() {
            List<StagedAccountSection> sections = PdfGeneratorTestSupport.generator()
                    .generateSectionsFromAcquired(UUID.randomUUID(), "statement.pdf", AcquiredDocument.of(runs)).sections();
            assertThat(sections).hasSize(1);
            return sections.get(0);
        }
    }

    private static void assertReads(StagedAccountSection section, int payments, String opening, String closing) {
        assertThat(section.rows()).hasSize(payments);
        assertThat(section.detectedAccount().openingBalance()).as("opening").isEqualByComparingTo(opening);
        assertThat(section.detectedAccount().closingBalance()).as("closing").isEqualByComparingTo(closing);
        assertThat(totals(section)).isEqualTo("VERIFIED");
        assertThat(held(section)).as("held").isFalse();
    }

    private static String totals(StagedAccountSection section) {
        return section.verification().findings().stream().filter(f -> f.rule().equals("STATEMENT_TOTALS"))
                .map(VerificationFinding::outcome).findFirst().orElseThrow();
    }

    private static boolean held(StagedAccountSection section) {
        return TrustPredicate.evaluate(List.of(section.verification()), List.of(), LocalDate.of(2026, 12, 25)).hold();
    }

    @Test
    void aPageBreakPartWayThroughTheStatement_leavesTheOpeningAndClosingBalanceAlone() {
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10150.00")
                .carriedOver("10150.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9750.00")
                .read();

        assertReads(section, 3, "10000.00", "9750.00");
    }

    @Test
    void aPageBreakInsideTheFirstDay_doesNotMakeTheCarriedBalanceTheOpeningOne() {
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .carriedOver("9900.00")
                .line("", "BRAVO STORES", "", "250.00", "10150.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9750.00")
                .read();

        assertReads(section, 3, "10000.00", "9750.00");
    }

    @Test
    void aPrintedOpeningBalance_isNotPairedWithTheCarriedOneAsTheClosing() {
        StagedAccountSection section = new Ledger()
                .balanceLine("OPENING BALANCE", "10000.00")
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10150.00")
                .carriedOver("10150.00")
                .line("", "CHARLIE STORES", "400.00", "", "9750.00")
                .read();

        assertReads(section, 3, "10000.00", "9750.00");
    }

    @Test
    void aNewestFirstLedger_readsTheSameBalancesAroundThePageBreak() {
        StagedAccountSection section = new Ledger()
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9750.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10150.00")
                .carriedOver("10150.00")
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .read();

        assertReads(section, 3, "10000.00", "9750.00");
    }

    @Test
    void aBroughtForwardLineAboveTheFirstPayment_isStillTheOpeningBalance() {
        StagedAccountSection section = new Ledger()
                .balanceLine("Balance Brought Forward", "10000.00")
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10150.00")
                .carriedOver("10150.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9750.00")
                .balanceLine("Balance Carried Forward", "9750.00")
                .read();

        assertReads(section, 3, "10000.00", "9750.00");
    }

    @Test
    void whenTheDaysOwnOrderCannotBeSettled_theCarriedBalanceIsNotUsedInstead() {
        // 05/03 goes down and up by the same amount twice, so its order cannot be worked out and the
        // running balances give no opening or closing balance. The carried one is still not either.
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .line("05/03/2026", "BRAVO STORES", "50.00", "", "9850.00")
                .line("05/03/2026", "BRAVO STORES", "", "50.00", "9900.00")
                .carriedOver("9900.00")
                .line("05/03/2026", "BRAVO STORES", "50.00", "", "9850.00")
                .line("05/03/2026", "BRAVO STORES", "", "50.00", "9900.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9500.00")
                .read();

        assertThat(section.rows()).hasSize(6);
        assertThat(section.detectedAccount().openingBalance()).isNull();
        assertThat(section.detectedAccount().closingBalance()).isNull();
        assertThat(totals(section)).isEqualTo("NOT_APPLICABLE");
    }

    @Test
    void aStatementWhosePaymentsDoNotAddUp_isStillHeld() {
        // 05/03's balance moved by 350, not the 250 printed beside it.
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "100.00", "", "9900.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10250.00")
                .carriedOver("10250.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9850.00")
                .read();

        assertThat(totals(section)).isEqualTo("FAILED");
        assertThat(held(section)).isTrue();
    }

    @Test
    void anUnreadPaymentAboveTheBroughtForwardLine_keepsThatLineFromBeingTheOpeningBalance() {
        // The first payment's amount cannot be read. Were the carried balance taken as the opening
        // one, the rest would add up and the statement would pass with a payment missing.
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "1x0.00", "", "9900.00")
                .carriedOver("9900.00")
                .line("05/03/2026", "BRAVO STORES", "", "250.00", "10150.00")
                .line("06/03/2026", "CHARLIE STORES", "400.00", "", "9750.00")
                .read();

        assertThat(section.rows()).hasSize(2);
        assertThat(section.detectedAccount().openingBalance()).isNull();
        assertThat(held(section)).isTrue();
    }

    private static List<String> asRead(StagedAccountSection section) {
        return section.rows().stream().map(r -> r.date() + " " + r.type() + " " + r.amount().toPlainString() + " "
                + r.balanceAfter().toPlainString() + " " + r.description()).toList();
    }

    @Test
    void inWholeRupees_theLinesStayApartFromThePaymentsAroundThem() {
        // No decimal point says the carried figure is a balance; the line's own words do.
        StagedAccountSection section = new Ledger()
                .line("02/03/2026", "ALPHA STORES", "100", "", "9900")
                .line("05/03/2026", "BRAVO STORES", "", "250", "10150")
                .carriedOver("10150")
                .line("", "CHARLIE STORES", "400", "", "9750")
                .line("06/03/2026", "DELTA STORES", "50", "", "9700")
                .read();

        assertThat(asRead(section)).containsExactly(
                "2026-03-02 EXPENSE 100 9900 ALPHA STORES",
                "2026-03-05 INCOME 250 10150 BRAVO STORES",
                "2026-03-05 EXPENSE 400 9750 CHARLIE STORES",
                "2026-03-06 EXPENSE 50 9700 DELTA STORES");
        assertReads(section, 4, "10000", "9700");
    }

    @Test
    void inWholeRupees_aNewestFirstLedgerKeepsThemApartToo() {
        StagedAccountSection section = new Ledger()
                .line("06/03/2026", "DELTA STORES", "50", "", "9700")
                .line("05/03/2026", "CHARLIE STORES", "400", "", "9750")
                .carriedOver("9750")
                .line("", "BRAVO STORES", "", "250", "10150")
                .line("02/03/2026", "ALPHA STORES", "100", "", "9900")
                .read();

        assertThat(asRead(section)).containsExactly(
                "2026-03-02 EXPENSE 100 9900 ALPHA STORES",
                "2026-03-05 INCOME 250 10150 BRAVO STORES",
                "2026-03-05 EXPENSE 400 9750 CHARLIE STORES",
                "2026-03-06 EXPENSE 50 9700 DELTA STORES");
        assertReads(section, 4, "10000", "9700");
    }
}
