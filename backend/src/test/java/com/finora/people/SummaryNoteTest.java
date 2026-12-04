package com.finora.people;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** How a payment's note reads in the summary to share (people spec Part 10). */
class SummaryNoteTest {

    @Test
    void nothingToSayIsNull() {
        assertThat(PeopleService.summaryNote(null)).isNull();
        assertThat(PeopleService.summaryNote("")).isNull();
        assertThat(PeopleService.summaryNote("   \n  \t ")).isNull();
    }

    @Test
    void onlyTheFirstLineWithSpacesCollapsed() {
        assertThat(PeopleService.summaryNote("  dinner \t at   home\r\nsecond line")).isEqualTo("dinner at home");
        assertThat(PeopleService.summaryNote("\n\nafter blank lines")).isEqualTo("after blank lines");
    }

    @Test
    void cutAtFortyCharactersWithAnEllipsis() {
        String exactly40 = "a".repeat(40);
        assertThat(PeopleService.summaryNote(exactly40)).isEqualTo(exactly40);
        assertThat(PeopleService.summaryNote("a".repeat(41))).isEqualTo("a".repeat(39) + "…");
        // A cut that lands on a space leaves no space before the ellipsis.
        assertThat(PeopleService.summaryNote("a".repeat(38) + " bcd")).isEqualTo("a".repeat(38) + "…");
    }
}
