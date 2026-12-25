package com.finora.service;

import com.finora.service.FynMonths.Range;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.YearMonth;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class FynMonthsTest {

    private static final YearMonth NOW = YearMonth.of(2027, 1);
    private static final YearMonth DASHBOARD = YearMonth.of(2026, 12);

    private static Range of(Object from, Object to, YearMonth... withRecords) {
        return FynMonths.resolve(from, to, DASHBOARD, NOW, Set.of(withRecords)::contains);
    }

    private static Range range(int fromYear, int fromMonth, int toYear, int toMonth) {
        return new Range(YearMonth.of(fromYear, fromMonth), YearMonth.of(toYear, toMonth));
    }

    @Test
    void noMonthIsTheDashboardsMonth() {
        assertThat(of(null, null)).isEqualTo(new Range(DASHBOARD, DASHBOARD));
        assertThat(of("", " ")).isEqualTo(new Range(DASHBOARD, DASHBOARD));
    }

    @Test
    void aMonthWithItsYearIsTakenAsItIs() {
        assertThat(of("2025-10", null)).isEqualTo(range(2025, 10, 2025, 10));
        assertThat(of(null, "2025-10")).isEqualTo(range(2025, 10, 2025, 10));
        assertThat(of("2025-08", "2025-10")).isEqualTo(range(2025, 8, 2025, 10));
    }

    @Test
    void octoberAskedInJanuaryIsLastOctober() {
        assertThat(of("10", "10", YearMonth.of(2026, 10), YearMonth.of(2025, 10))).isEqualTo(range(2026, 10, 2026, 10));
    }

    @Test
    void aMonthNameIsTheNewestSuchMonthWithRecords() {
        assertThat(of("10", "10", YearMonth.of(2024, 10), YearMonth.of(2023, 10))).isEqualTo(range(2024, 10, 2024, 10));
    }

    @Test
    void withNoRecordsAtAllItIsTheNewestSuchMonthThatHasBegun() {
        assertThat(of("10", null)).isEqualTo(range(2026, 10, 2026, 10));
        assertThat(of("01", null)).isEqualTo(range(2027, 1, 2027, 1));
        assertThat(of("02", null)).isEqualTo(range(2026, 2, 2026, 2));
    }

    @Test
    void aRangeOverNewYearRunsForwards() {
        assertThat(of("11", "01", NOW)).isEqualTo(range(2026, 11, 2027, 1));
        assertThat(of("08", "10", YearMonth.of(2025, 10), YearMonth.of(2026, 8))).isEqualTo(range(2025, 8, 2025, 10));
    }

    @Test
    void aNumberAndASingleDigitAreRead() {
        assertThat(of(10, 10)).isEqualTo(range(2026, 10, 2026, 10));
        assertThat(of("9", null)).isEqualTo(range(2026, 9, 2026, 9));
    }

    @ParameterizedTest
    @ValueSource(strings = {"13", "00", "2026-13", "October", "2026", "2026-10-05", "-1", "0000-01x"})
    void whatIsNotAMonthIsRefused(String value) {
        assertThat(of(value, null)).isNull();
        assertThat(of("2026-10", value)).isNull();
    }
}
