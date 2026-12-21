package com.finora.imports.pdf.trace;

import com.finora.imports.pdf.PositionedText;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Redactor version 7: distinct long numbers in one document stay distinct in its blanked copy, and
 * nothing of any number is shown. Up to version 6 every masked digit became 9, so two different
 * account numbers of one length became one number, and the copy read a two-account statement as one
 * account.
 *
 * <p>Every number here is invented.
 */
class DistinctNumberPlaceholderTest {

    private static final String FIRST = "1000000000000001";   // synthetic-ok: invented account number
    private static final String SECOND = "2000000000000002";  // synthetic-ok: invented account number

    // ---- The placeholder shape.

    @Test
    void theFirstNumberOfALengthIsAllNines_andLaterOnesEndInTheirOrdinalInBaseNine() {
        assertThat(NumberGroups.placeholder(16, 0)).isEqualTo("9999999999999999");
        assertThat(NumberGroups.placeholder(16, 1)).isEqualTo("9999999999999991");
        assertThat(NumberGroups.placeholder(16, 8)).isEqualTo("9999999999999998");
        assertThat(NumberGroups.placeholder(16, 9)).isEqualTo("9999999999999910");
        assertThat(NumberGroups.placeholder(16, 10)).isEqualTo("9999999999999911");
    }

    @Test
    void everyOrdinalGivesDifferentDigits_upToTheCapacityOfTheLength() {
        // Six digits leave room for two ordinal digits after four 9s: ordinals 1 to 80.
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int k = 0; k <= 80; k++) assertThat(seen.add(NumberGroups.placeholder(6, k))).as("ordinal " + k).isTrue();
        assertThat(seen).allMatch(p -> p.length() == 6 && p.startsWith("9999"));
        // Past the capacity the number is written as all 9s, as before version 7.
        assertThat(NumberGroups.placeholder(6, 81)).isEqualTo("999999");
        // At most six ordinal digits, however long the number.
        assertThat(NumberGroups.placeholder(18, 531_440)).isEqualTo("999999999999888888");
        assertThat(NumberGroups.placeholder(18, 531_441)).isEqualTo("999999999999999999");
    }

    // ---- The redactor.

    @Test
    void twoDifferentAccountNumbersStayDifferent_andTheSameNumberGetsTheSamePlaceholderEveryTime() {
        List<PositionedText> runs = List.of(
                run("Account Number " + FIRST, 40, 100),
                run("Account Number " + SECOND, 40, 200),
                run("Account Number " + FIRST, 40, 300));

        List<String> copy = texts(PdfTraceRedactor.redact(runs));

        assertThat(copy).containsExactly(
                "Account Number 9999999999999999",
                "Account Number 9999999999999991",
                "Account Number 9999999999999999");
    }

    @Test
    void theSameNumberPrintedInGroupsGetsTheSameDigits_inItsOwnLayout() {
        List<PositionedText> runs = List.of(
                run("Account No " + FIRST, 40, 100),
                run("Account No " + SECOND, 40, 200),
                run("Account No 2000 0000 0000 0002", 40, 300));  // synthetic-ok: SECOND printed in groups

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Account No 9999999999999999",
                "Account No 9999999999999991",
                "Account No 9999 9999 9999 9991");
    }

    @Test
    void numbersOfDifferentLengthsAreNumberedSeparately() {
        List<PositionedText> runs = List.of(
                run("Ref 123456789012", 40, 100),       // synthetic-ok: invented reference
                run("Account Number " + FIRST, 40, 200),
                run("Ref 210987654321", 40, 300));      // synthetic-ok: invented reference

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Ref 999999999999",
                "Account Number 9999999999999999",
                "Ref 999999999991");
    }

    @Test
    void aNumberSplitAcrossRunsOnOnePrintedLineIsOneNumber() {
        // FIRST, then SECOND printed as two touching runs (5pt per character).
        List<PositionedText> runs = List.of(
                new PositionedText(FIRST, 40, 100, 0, 80),
                new PositionedText("20000000", 40, 200, 0, 40),   // synthetic-ok: SECOND, first half
                new PositionedText("00000002", 85, 200, 0, 40));  // synthetic-ok: SECOND, second half

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "9999999999999999", "99999999", "99999991");
    }

    /**
     * The copy rounds a changed run's x and width, so the copy-only check can join fewer runs into
     * a line than the redactor did. Here the second number's last two digits are their own run,
     * 16.5pt after the first (the redactor joins up to 18pt, the check reading the rounded copy up
     * to 15pt). An ordinal digit in that piece would read as "91/" in clear, glued to a slash, and
     * the copy would be refused; the piece has no room for the ordinal, so the number stays 9s.
     */
    @Test
    void aShortLastPieceInItsOwnRunTakesNoOrdinal_soTheCopyIsNotRefused() {
        List<PositionedText> runs = List.of(
                run("UPI/100000000001/PAID", 40, 100),                       // synthetic-ok: invented
                new PositionedText("UPI/1000000000", 40, 200, 0, 70),       // synthetic-ok: invented
                new PositionedText("02/PAID", 126.5f, 200, 0, 35));          // synthetic-ok: invented

        List<PositionedText> copy = PdfTraceRedactor.redact(runs);

        assertThat(texts(copy)).containsExactly("XXX/999999999999/XXXX", "XXX/9999999999", "99/PAID");
        assertThat(TraceValidator.privacyKinds(copy)).isEmpty();
        assertThat(TraceValidator.copyLeaks(runs, copy)).isEmpty();
    }

    /** A number that can take its ordinal in one place but not in another takes it nowhere: one
     *  number never gets two placeholders. */
    @Test
    void aNumberThatCannotTakeItsOrdinalEverywhere_isAllNinesEverywhere() {
        List<PositionedText> runs = List.of(
                run("Account Number " + FIRST, 40, 100),
                run("Account Number " + SECOND, 40, 200),
                // SECOND again, as four runs of four digits (5pt per character, one space apart).
                new PositionedText("2000", 40, 300, 0, 20), new PositionedText("0000", 65, 300, 0, 20),
                new PositionedText("0000", 90, 300, 0, 20), new PositionedText("0002", 115, 300, 0, 20));

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Account Number 9999999999999999", "Account Number 9999999999999999",
                "9999", "9999", "9999", "9999");
    }

    @Test
    void shortNumbersAndValuesAreMaskedOrKeptAsBefore() {
        List<PositionedText> runs = List.of(
                run("Page 1 of 3", 40, 100),
                run("Page 2 of 3", 40, 200),
                run("01-11-2026 1,500.00", 40, 300));

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Page 9 of 9", "Page 9 of 9", "01-11-2026 1,500.00");
    }

    @Test
    void aListedBankSentenceKeepsItsOwnDigits() {
        String sentence = "Call 1800 1800 2222 for help";   // synthetic-ok: invented helpline
        List<PositionedText> runs = List.of(
                run("Ref 180018002222", 40, 100),            // synthetic-ok: the same digits, elsewhere
                run(sentence, 40, 200));

        List<String> copy = texts(PdfTraceRedactor.redact(runs, java.util.Set.of(BankSentences.normalise(sentence))));

        assertThat(copy).containsExactly("Ref 999999999999", sentence);
    }

    // ---- The backstops accept the placeholders and nothing more.

    @Test
    void theCopyPassesBothPrivacyChecks() {
        List<PositionedText> runs = new ArrayList<>();
        for (int k = 0; k < 20; k++) {
            runs.add(run("UPI/" + (100000000000L + k * 7919L) + "/PAID", 40, 100 + 12 * k));  // synthetic-ok: invented
        }
        runs.add(run("Account Number " + FIRST, 40, 400));
        runs.add(run("Account Number " + SECOND, 40, 420));
        List<PositionedText> copy = PdfTraceRedactor.redact(runs);

        assertThat(texts(copy)).doesNotHaveDuplicates();
        assertThat(TraceValidator.privacyKinds(copy)).isEmpty();
        assertThat(TraceValidator.copyLeaks(runs, copy)).isEmpty();
    }

    @Test
    void aPlaceholderDigitAnywhereElse_isRefused() {
        List<PositionedText> runs = List.of(run("Account Number " + FIRST, 40, 100), run("Account Number " + SECOND, 40, 200));
        // The second number's ordinal digit written into the first number.
        List<PositionedText> copy = List.of(run("Account Number 9999999999999991", 40, 100),
                run("Account Number 9999999999999991", 40, 200));

        assertThat(TraceValidator.copyLeaks(runs, copy)).containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
    }

    @Test
    void aRealNumberIsStillRefused_whereverItsDigitsDoNotHaveThePlaceholderShape() {
        assertThat(TraceValidator.privacyKinds(List.of(run("Account Number " + SECOND, 40, 100))))
                .containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // Four 9s and then a digit that is not the ordinal's: a 9 after the tail began.
        assertThat(TraceValidator.privacyKinds(List.of(run("99999919", 40, 100))))     // synthetic-ok
                .containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // Fewer than four 9s before the tail.
        assertThat(TraceValidator.privacyKinds(List.of(run("999123", 40, 100))))       // synthetic-ok
                .containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // A tail of seven digits.
        assertThat(TraceValidator.privacyKinds(List.of(run("99991234567", 40, 100))))  // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // A tail starting with 0.
        assertThat(TraceValidator.privacyKinds(List.of(run("9999012", 40, 100))))      // synthetic-ok
                .containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // In the placeholder shape: read as the mask.
        assertThat(TraceValidator.privacyKinds(List.of(run("A/C 9999 9999 9999 9918", 40, 100)))).isEmpty();
    }

    // ---- Reading a copy line as a line masked on its own.

    @Test
    void placeholdersReadBackAsNines_andNothingElseChanges() {
        assertThat(PdfTraceRedactor.withoutPlaceholders("UPI/999999999918/PAID 1,234.50 01-11-2026"))
                .isEqualTo("UPI/999999999999/PAID 1,234.50 01-11-2026");
        assertThat(PdfTraceRedactor.withoutPlaceholders("A/C 9999 9999 9999 9991"))
                .isEqualTo("A/C 9999 9999 9999 9999");
        // A kept amount in the same shape stands alone, with no digit group: not a placeholder.
        assertThat(PdfTraceRedactor.withoutPlaceholders("99,991.50")).isEqualTo("99,991.50");
        assertThat(PdfTraceRedactor.withoutPlaceholders(null)).isNull();
    }

    private static PositionedText run(String text, float x, float y) {
        return new PositionedText(text, x, y, 0, 5f * text.length());
    }

    private static List<String> texts(List<PositionedText> runs) {
        return runs.stream().map(PositionedText::text).toList();
    }
}
