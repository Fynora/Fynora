package com.finora.imports;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class BalanceColumnsTest {

    private static Map<String, String> row(String... kv) {
        Map<String, String> row = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) row.put(kv[i], kv[i + 1]);
        return row;
    }

    @Test
    void theWholeHeadingHasToMatch() {
        assertThat(List.of("Balance", "RUNNING BALANCE", "Closing Balance (INR)", "Closing Bal.", " Bal "))
                .allMatch(BalanceColumns::isBalanceHeading);
        assertThat(List.of("Available Balance", "Avl Bal", "Balance Amount", "Opening Balance", "Opening Bal",
                "Min Bal", "Minimum Balance", "Previous Balance", "Total Bal", "Global", ""))
                .noneMatch(BalanceColumns::isBalanceHeading);
        assertThat(BalanceColumns.isBalanceHeading(null)).isFalse();
    }

    @Test
    void theFullNameIsPreferredOverAnAbbreviationWhicheverIsPrintedFirst() {
        assertThat(BalanceColumns.columnIn(List.of("Date", "Bal", "Closing Balance"))).isEqualTo("Closing Balance");
        assertThat(BalanceColumns.columnIn(List.of("Closing Balance", "Bal"))).isEqualTo("Closing Balance");
        assertThat(BalanceColumns.columnIn(List.of("Date", "Available Balance"))).isNull();
        assertThat(BalanceColumns.columnIn(List.of())).isNull();
    }

    @Test
    void aRowsBalanceIsReadFromTheColumnThatHasAValue() {
        assertThat(BalanceColumns.valueOf(row("Date", "13/01/2026", "Bal", "1,250.50"))).isEqualByComparingTo("1250.50");
        assertThat(BalanceColumns.valueOf(row("Bal", "  "))).isNull();
        assertThat(BalanceColumns.valueOf(row("Bal", "see overleaf"))).isNull();
        assertThat(BalanceColumns.valueOf(row("Amount", "10.00"))).isNull();
        assertThat(BalanceColumns.columnWithAValue(row("Closing Balance", "", "Bal", "5.00"))).isEqualTo("Bal");
    }
}
