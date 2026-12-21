package com.finora.imports.pdf.trace;

import com.finora.imports.pdf.PositionedText;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Redactor version 7: distinct long digit groups in one document stay distinct in its blanked copy,
 * and nothing of any number is shown. Up to version 6 every masked digit became 9, so two different
 * account numbers of one length became one number, and the copy read a two-account statement as
 * one account.
 *
 * <p>Every number here is invented.
 */
class DistinctNumberPlaceholderTest {

    private static final String FIRST = "1000000000000001";   // synthetic-ok: invented account number
    private static final String SECOND = "2000000000000002";  // synthetic-ok: invented account number

    // ---- The placeholder shape.

    @Test
    void theFirstGroupOfALengthIsAllNines_andLaterOnesEndInTheirOrdinalInBaseNine() {
        assertThat(NumberGroups.placeholder(16, 0)).isEqualTo("9999999999999999");
        assertThat(NumberGroups.placeholder(16, 1)).isEqualTo("9999999999999991");
        assertThat(NumberGroups.placeholder(16, 8)).isEqualTo("9999999999999998");
        assertThat(NumberGroups.placeholder(16, 9)).isEqualTo("9999999999999910");
        assertThat(NumberGroups.placeholder(16, 10)).isEqualTo("9999999999999911");
    }

    @Test
    void everyOrdinalGivesDifferentDigits_upToTheCapacityOfTheLength() {
        // Ten digits leave room for two ordinal digits after eight 9s: ordinals 1 to 80.
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int k = 0; k <= 80; k++) assertThat(seen.add(NumberGroups.placeholder(10, k))).as("ordinal " + k).isTrue();
        assertThat(seen).allMatch(p -> p.length() == 10 && p.startsWith("99999999"));
        // Past the capacity the group is written as all 9s, as before version 7.
        assertThat(NumberGroups.placeholder(10, 81)).isEqualTo("9999999999");
        // Nine digits: ordinals 1 to 8. Eight digits or fewer: no room at all.
        assertThat(NumberGroups.placeholder(9, 8)).isEqualTo("999999998");
        assertThat(NumberGroups.placeholder(9, 9)).isEqualTo("999999999");
        assertThat(NumberGroups.placeholder(8, 1)).isEqualTo("99999999");
        assertThat(NumberGroups.placeholder(6, 1)).isEqualTo("999999");
        // At most six ordinal digits, however long the group.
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

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Account Number 9999999999999999",
                "Account Number 9999999999999991",
                "Account Number 9999999999999999");
    }

    /** The reader tells accounts apart by the digit runs an "Account Number" line prints, so the
     *  same run gets the same placeholder whatever is printed beside it. (Found in review: keyed by
     *  the whole chain of linked groups, the third line below came out all 9s.) */
    @Test
    void theSameGroupGetsTheSamePlaceholder_whateverDigitsArePrintedBesideIt() {
        List<PositionedText> runs = List.of(
                run("Account Number " + FIRST, 40, 100),
                run("Account Number " + SECOND, 40, 200),
                run("Account Number " + SECOND + " 12", 40, 300),
                run("Account Number " + SECOND + "-01", 40, 400));

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Account Number 9999999999999999",
                "Account Number 9999999999999991",
                "Account Number 9999999999999991 99",
                "Account Number 9999999999999991-99");
    }

    @Test
    void groupsOfDifferentLengthsAreNumberedSeparately() {
        List<PositionedText> runs = List.of(
                run("Ref 123456789012", 40, 100),       // synthetic-ok: invented reference
                run("Account Number " + FIRST, 40, 200),
                run("Ref 210987654321", 40, 300));      // synthetic-ok: invented reference

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Ref 999999999999",
                "Account Number 9999999999999999",
                "Ref 999999999991");
    }

    /** Not covered: a number printed in groups of eight digits or fewer has no room for an ordinal
     *  in any group, so it is all 9s, as before version 7. */
    @Test
    void aNumberPrintedInShortGroupsStaysAllNines() {
        List<PositionedText> runs = List.of(
                run("Account No " + FIRST, 40, 100),
                run("Account No 2000 0000 0000 0002", 40, 200),               // synthetic-ok: SECOND in groups
                new PositionedText("20000000", 40, 300, 0, 40),              // synthetic-ok: SECOND, first half
                new PositionedText("00000002", 85, 300, 0, 40));             // synthetic-ok: SECOND, second half

        assertThat(texts(PdfTraceRedactor.redact(runs))).containsExactly(
                "Account No 9999999999999999", "Account No 9999 9999 9999 9999", "99999999", "99999999");
    }

    /**
     * A number split across runs: its long group carries the ordinal, its short piece stays 9s. The
     * copy rounds a changed run's x and width, so the copy-only check can join fewer runs into a
     * line than the redactor did; here the piece is its own run 16.5pt after the group (the
     * redactor joins up to 18pt, the check reading the rounded copy up to 15pt). A group is never
     * split across runs, so the check reads the placeholder whole either way.
     */
    @Test
    void aNumberSplitAcrossRuns_carriesItsOrdinalInItsLongGroup_andTheCopyIsNotRefused() {
        List<PositionedText> runs = List.of(
                run("UPI/100000000001/PAID", 40, 100),                       // synthetic-ok: invented
                new PositionedText("UPI/200000000002", 40, 200, 0, 80),     // synthetic-ok: invented
                new PositionedText("34/PAID", 136.5f, 200, 0, 35));          // synthetic-ok: invented

        List<PositionedText> copy = PdfTraceRedactor.redact(runs);

        assertThat(texts(copy)).containsExactly("XXX/999999999999/XXXX", "XXX/999999999991", "99/PAID");
        assertThat(TraceValidator.privacyKinds(copy)).isEmpty();
        assertThat(TraceValidator.copyLeaks(runs, copy)).isEmpty();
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
        String sentence = "Call 180018002222 for help";   // synthetic-ok: invented helpline
        List<PositionedText> runs = List.of(
                run("Ref 300000000003", 40, 100),       // synthetic-ok: invented, numbered first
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
        // Eight 9s and then a digit that is not the ordinal's: a 9 after the tail began.
        assertThat(TraceValidator.privacyKinds(List.of(run("9999999919", 40, 100))))   // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // Fewer than eight 9s before the tail.
        assertThat(TraceValidator.privacyKinds(List.of(run("9999999123", 40, 100))))   // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        assertThat(TraceValidator.privacyKinds(List.of(run("999123", 40, 100))))       // synthetic-ok
                .containsExactly(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // A tail of seven digits.
        assertThat(TraceValidator.privacyKinds(List.of(run("999999991234567", 40, 100))))  // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // A tail starting with 0.
        assertThat(TraceValidator.privacyKinds(List.of(run("99999999012", 40, 100))))  // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // A real number beside a placeholder is still a number.
        assertThat(TraceValidator.privacyKinds(List.of(run("999999999991 123456", 40, 100))))  // synthetic-ok
                .contains(TraceValidator.NUMBER_SPLIT_INTO_GROUPS);
        // In the placeholder shape: read as the mask.
        assertThat(TraceValidator.privacyKinds(List.of(run("A/C 999999999918", 40, 100)))).isEmpty();
        assertThat(TraceValidator.privacyKinds(List.of(run("A/C 999999999918 99-99", 40, 100)))).isEmpty();
    }

    // ---- Reading a copy line as a line masked on its own.

    @Test
    void placeholdersReadBackAsNines_andNothingElseChanges() {
        assertThat(PdfTraceRedactor.withoutPlaceholders("UPI/999999999918/PAID 1,234.50 01-11-2026"))
                .isEqualTo("UPI/999999999999/PAID 1,234.50 01-11-2026");
        // Not the placeholder shape: kept as it is.
        assertThat(PdfTraceRedactor.withoutPlaceholders("A/C 9999 9999 9999 9991")).isEqualTo("A/C 9999 9999 9999 9991");
        assertThat(PdfTraceRedactor.withoutPlaceholders("Ref 9999999123")).isEqualTo("Ref 9999999123");
        assertThat(PdfTraceRedactor.withoutPlaceholders("99,999,991.50")).isEqualTo("99,999,991.50");
        assertThat(PdfTraceRedactor.withoutPlaceholders(null)).isNull();
    }

    /** A reading glues a run to its neighbour with nothing between them (a statement's description
     *  is built that way), so a placeholder can stand inside a longer run of digits, beside the 9s of
     *  a short masked number from the next run. (Found over the real corpus: copies of two
     *  statements reported rows whose description read the same as differing.) */
    @Test
    void aPlaceholderGluedToTheNextRunsDigits_stillReadsBackAsNines() {
        assertThat(PdfTraceRedactor.withoutPlaceholders("XXX-9999999991" + "9@xxxx")).isEqualTo("XXX-99999999999@xxxx");
        assertThat(PdfTraceRedactor.withoutPlaceholders("99" + "999999999918")).isEqualTo("99999999999999");
        assertThat(PdfTraceRedactor.withoutPlaceholders("999999999918" + "99")).isEqualTo("99999999999999");
        // Not a placeholder's ordinal: fewer than eight 9s before it, more than six digits 0 to 8, or
        // starting with 0.
        assertThat(PdfTraceRedactor.withoutPlaceholders("99999991" + "9")).isEqualTo("999999919");
        assertThat(PdfTraceRedactor.withoutPlaceholders("999999991234567")).isEqualTo("999999991234567");  // synthetic-ok: invented
        assertThat(PdfTraceRedactor.withoutPlaceholders("99999999012")).isEqualTo("99999999012");
    }

    /** End to end over the redactor and a reading that glues runs: the copy's description, read
     *  back, is what the joined line masked on its own writes. */
    @Test
    void aDescriptionGluedFromTwoRuns_readsTheSameAsTheJoinedLineMasked() {
        List<PositionedText> runs = List.of(
                run("UPI-1000000001-PAID", 40, 100),                         // synthetic-ok: invented, numbered first
                new PositionedText("UPI-2000000002", 40, 200, 0, 70),       // synthetic-ok: invented
                new PositionedText("3@okbank-PAID", 112, 200, 0, 65));       // synthetic-ok: invented, after a gap
        List<PositionedText> copy = PdfTraceRedactor.redact(runs);
        String realGlued = runs.get(1).text() + runs.get(2).text();
        String copyGlued = copy.get(1).text() + copy.get(2).text();

        assertThat(copy.get(1).text()).isEqualTo("XXX-9999999991");
        assertThat(PdfTraceRedactor.withoutPlaceholders(copyGlued)).isEqualTo(PdfTraceRedactor.redactLine(realGlued));
    }

    private static PositionedText run(String text, float x, float y) {
        return new PositionedText(text, x, y, 0, 5f * text.length());
    }

    private static List<String> texts(List<PositionedText> runs) {
        return runs.stream().map(PositionedText::text).toList();
    }
}
