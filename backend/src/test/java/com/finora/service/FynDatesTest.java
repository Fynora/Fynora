package com.finora.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.YearMonth;

import static org.assertj.core.api.Assertions.assertThat;

class FynDatesTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 1, 9);

    @Test
    void aMonthAlwaysCarriesItsYear() {
        assertThat(FynDates.months(YearMonth.of(2025, 10), YearMonth.of(2025, 10))).isEqualTo("October 2025");
        assertThat(FynDates.months(YearMonth.of(2025, 8), YearMonth.of(2025, 10))).isEqualTo("August to October 2025");
        assertThat(FynDates.months(YearMonth.of(2025, 11), YearMonth.of(2026, 1))).isEqualTo("November 2025 to January 2026");
    }

    @Test
    void aDayNamesItsYearOnlyWhenThatIsNotThisYear() {
        assertThat(FynDates.day(LocalDate.of(2026, 1, 3), TODAY)).isEqualTo("3 January");
        assertThat(FynDates.day(LocalDate.of(2025, 12, 8), TODAY)).isEqualTo("8 December 2025");
    }

    @Test
    void aRunOfDays() {
        assertThat(FynDates.days(LocalDate.of(2026, 1, 3), LocalDate.of(2026, 1, 3), TODAY)).isEqualTo("3 January");
        assertThat(FynDates.days(LocalDate.of(2026, 1, 3), LocalDate.of(2026, 1, 7), TODAY)).isEqualTo("3 to 7 January");
        assertThat(FynDates.days(LocalDate.of(2025, 10, 28), LocalDate.of(2025, 11, 3), TODAY))
                .isEqualTo("28 October to 3 November 2025");
        assertThat(FynDates.days(LocalDate.of(2025, 12, 28), LocalDate.of(2026, 1, 3), TODAY))
                .isEqualTo("28 December 2025 to 3 January 2026");
    }
}
