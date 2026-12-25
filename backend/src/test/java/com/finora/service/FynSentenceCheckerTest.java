package com.finora.service;

import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import com.finora.service.FynCoverage.CoverageStatus;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class FynSentenceCheckerTest {

    private static Row row(String label, String amount, Integer payments) {
        return Row.of(label, new BigDecimal(amount), payments);
    }

    private static Row month(String label, String amount, boolean partial) {
        return new Row(label, amount == null ? null : new BigDecimal(amount), null, null, null, partial);
    }

    private static FynLookupResult result(List<Row> rows, List<Row> months, Row total, List<String> notes) {
        return new FynLookupResult(true, "The server's own sentence.", new FynCard("SPENDING", "t", "October 2026", Shape.BARS,
                rows, months, total, notes, new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false), LocalDate.of(2026, 12, 25)));
    }

    /** All of October: three categories. */
    private static FynFacts all() {
        return FynFacts.of(result(List.of(row("Groceries", "5000", 9), row("Priya Rent", "3000", 1), row("Transport", "1200", 4)),
                List.of(), row("Total", "9200", null), List.of()), List.of(), s -> s.replace("Priya", "[name-1]")).orElseThrow();
    }

    /** Transport in October: two shops, and September to set it against. */
    private static FynFacts transport() {
        return FynFacts.of(result(List.of(row("QZX CABS", "900", 3), row("QZX METRO", "300", 1)),
                List.of(month("September 2026", "1000", false), month("October 2026", "1200", false)),
                row("Total", "1200", 4), List.of()), List.of("Transport"), s -> s).orElseThrow();
    }

    private static String rendered(String text, FynFacts facts) {
        return FynSentenceChecker.render(text, facts).orElse(null);
    }

    // ------------------------------------------------------------------ the facts

    @Test
    void theAiIsToldNoShopAndNoPersonsName() {
        assertThat(transport().told().toString()).doesNotContain("QZX").contains("₹900").contains("Transport");
        assertThat(all().told().toString()).doesNotContain("Priya").contains("[name-1] Rent").contains("Groceries");
    }

    @Test
    void notesMeanTheRowsDoNotAddUp_soOnlyTheTotalIsAFact() {
        FynFacts facts = FynFacts.of(result(List.of(row("Groceries", "5000", 9)), List.of(), row("Total", "4000", null),
                List.of("₹1,000 that came back is taken off the total.")), List.of(), s -> s).orElseThrow();
        assertThat(facts.told()).containsOnlyKeys("period", "total");
        assertThat(facts.worthWording()).isFalse();
    }

    @Test
    void aChangeNeedsTwoWholeMonths() {
        for (List<Row> months : List.of(
                List.of(month("September 2026", "1000", true), month("October 2026", "1200", false)),
                List.of(month("September 2026", "1000", false), month("October 2026", "1200", true)),
                List.of(month("September 2026", null, false), month("October 2026", "1200", false)),
                List.of(month("October 2026", "1200", false)))) {
            FynFacts facts = FynFacts.of(result(List.of(), months, row("Total", "1200", 4), List.of()), List.of("Transport"), s -> s).orElseThrow();
            assertThat(facts.told()).doesNotContainKey("change");
        }
    }

    @Test
    void aChangeIsMoreLessOrTheSame() {
        assertThat(changeFrom("1000")).isEqualTo("₹200 more than September 2026");
        assertThat(changeFrom("1500")).isEqualTo("₹300 less than September 2026");
        assertThat(changeFrom("1200")).isEqualTo("the same as September 2026");
        assertThat(changeFrom("1200.40")).as("less than a rupee apart reads as the same").isEqualTo("the same as September 2026");
    }

    private static String changeFrom(String before) {
        return FynFacts.of(result(List.of(), List.of(month("September 2026", before, false), month("October 2026", "1200", false)),
                row("Total", "1200", 4), List.of()), List.of("Transport"), s -> s).orElseThrow().told().get("change");
    }

    @Test
    void nothingToSayWithoutATotal() {
        assertThat(FynFacts.of(result(List.of(), List.of(), null, List.of()), List.of(), s -> s)).isEmpty();
        assertThat(FynFacts.of(new FynLookupResult(true, "None yet.", null), List.of(), s -> s)).isEmpty();
        assertThat(FynFacts.of(result(List.of(), List.of(), row("Total", "-50", 1), List.of()), List.of("Transport"), s -> s)).isEmpty();
    }

    @Test
    void chosenCategoriesAreOrderedByAmount() {
        FynFacts facts = FynFacts.of(result(List.of(row("Transport", "100", 1), row("Rent", "0", 0), row("Groceries", "900", 3)),
                List.of(), row("Total", "1000", 4), List.of()), List.of("Transport", "Rent", "Groceries"), s -> s).orElseThrow();
        assertThat(facts.told()).containsEntry("name1", "Groceries").containsEntry("name2", "Transport").doesNotContainKey("name3");
    }

    // ------------------------------------------------------------------ what is let through

    @Test
    void fillsInWhatTheServerWorkedOut() {
        assertThat(rendered("You spent {total} in {period}. The largest was {name1} at {amount1}, followed by {name2} at {amount2}.", all()))
                .isEqualTo("You spent ₹9,200 in October 2026. The largest was Groceries at ₹5,000, followed by Priya Rent at ₹3,000.");
        assertThat(rendered("{total} went to {subject} in {period}, in {payments}. That is {change}.", transport()))
                .isEqualTo("₹1,200 went to Transport in October 2026, in 4 payments. That is ₹200 more than September 2026.");
        assertThat(rendered("{total} went to {subject} in {period}. The largest was {name1}, at {amount1}.", transport()))
                .isEqualTo("₹1,200 went to Transport in October 2026. The largest was QZX CABS, at ₹900.");
        assertThat(rendered("  {total} went to {subject} in {period}, and that is {change}.\n", transport())).isNotNull();
    }

    @Test
    void theLargestCanBeSaidAfterItsOnlyRow() {
        assertThat(rendered("You spent {total} in {period}. {name1} was the largest, at {amount1}.", all())).isNotNull();
        assertThat(rendered("You spent {total} in {period}. {name1} at {amount1} was the largest.", all())).isNotNull();
        assertThat(rendered("You spent {total} in {period}. {name1} was the largest at {amount1}, then {name2} at {amount2}.", all())).isNotNull();
        assertThat(rendered("You spent {total} in {period}. {name1} at {amount1} and {name2} at {amount2} were the largest.", all())).isNull();
    }

    @Test
    void aNameWithBracesOrADollarSignIsOnlyText() {
        FynFacts facts = FynFacts.of(result(List.of(row("{total} $1", "900", 3)), List.of(), row("Total", "900", 3), List.of()),
                List.of(), s -> s).orElseThrow();
        assertThat(rendered("You spent {total} in {period}. The largest was {name1} at {amount1}.", facts))
                .isEqualTo("You spent ₹900 in October 2026. The largest was {total} $1 at ₹900.");
    }

    // ------------------------------------------------------------------ what is not

    @ParameterizedTest
    @ValueSource(strings = {
            "", "   ", "You spent {total} in {period}", // no full stop
            "You spent {total} in {period}. The largest was {name1} at {amount1}. That was in {period}.", // three sentences
            "You spent {total} in {month}.", "You spent {total in {period}.", "You spent {total} in {{period}}.", // placeholders
            "You spent ₹9,200 in {period}.", "You spent {total} in October.", "You spent {total} in {period}, in 14 payments.", // own figures
            "You did not spend {total} in {period}.", "You spent only {total} in {period}.", "You should spend {total} in {period}.",
            "You spent {total} each week in {period}.", "You will spend {total} in {period}.", "You spent {total} twice in {period}.",
            "**You spent {total} in {period}.**", "You spent {total} in {period}!", "You spent {total} in {period}?", "You spent {total} in {period};.",
            "You spent {total}.", "You spent it in {period}.", // the total and its month have to be there
            "You spent {total} {period}.", // two with nothing between them
            "You spent {total} in {period} and {total}.", // twice
            "You spent {total} in {period}. It was you.", // a sentence with no fact in it
            "You spent {total} in {period} and {name1} was {amount1}.", // a row beside the total
            "{total} in {period} went to {name1}.",
            "You spent {total} in {period}. The largest was {name1}.", // no amount
            "You spent {total} in {period}. The largest was {name1} at {amount2}.", // wrong pair
            "You spent {total} in {period}. {name1} and {name2} took {amount1} and {amount2}.",
            "You spent {total} in {period}. {name1} took {amount1}, and {amount2} went to {name2}.", // turned round half way
            "You spent {total} in {period}. {name2} took {amount2} and {name1} took {amount1}.", // out of order
            "You spent {total} in {period}. The largest was {name2} at {amount2}.",
            "You spent {total} in {period}. {name1} took {amount1} and the largest was {name2} at {amount2}.",
            "The largest was {name1} at {amount1}. You spent {total} in {period}.",
    })
    void aSentenceThatCannotBeProvedIsRefused(String text) {
        assertThat(FynSentenceChecker.render(text, all())).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "You spent {total} on {subject} in {period}.", // a category can hold investments
            "Your spending on {subject} was {total} in {period}.",
            "{total} went to {subject}.", "{total} was spent in {period}.", "{total} went in {period}.", // the subject has to be there
            "{total} went to {subject} in {period}. The largest category was {name1} at {amount1}.", // these are shops
            "{total} went to {subject} in {period}. {name1} took {amount1}, and that is {change}.", // whose change?
            "{total} went to {subject} in {period}. {name1} took {amount1} in {payments}.",
            "{total} went to {subject} in {period}. {amount1} went to {name1} for {subject}.",
    })
    void norIsOneAboutACategoryThatSaysTooMuch(String text) {
        assertThat(FynSentenceChecker.render(text, transport())).isEmpty();
    }

    @Test
    void nullIsRefused() {
        assertThat(FynSentenceChecker.render(null, all())).isEmpty();
    }

    @Test
    void theLargestIsNotNamedWhenTwoAreEqual() {
        FynFacts facts = FynFacts.of(result(List.of(row("Groceries", "500", 1), row("Transport", "500", 1)), List.of(),
                row("Total", "1000", null), List.of()), List.of(), s -> s).orElseThrow();
        assertThat(rendered("You spent {total} in {period}. The largest was {name1} at {amount1}.", facts)).isNull();
        assertThat(rendered("You spent {total} in {period}. {name1} took {amount1} and {name2} took {amount2}.", facts)).isNotNull();
    }

    @Test
    void aVeryLongTextIsRefused() {
        assertThat(rendered("You spent {total} in {period}" + ", and that was it".repeat(40) + ".", all())).isNull();
    }
}
