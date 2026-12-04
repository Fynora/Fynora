package com.finora.people;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** The dividing rule (people spec Part 7). The same cases are asserted in the apps' splitMath tests, so
 *  the screen's preview and what the server saves never differ. */
class BillSplitServiceTest {

    private static List<String> divide(String total, List<Integer> each, int yours) {
        return BillSplitService.divide(new BigDecimal(total), each, yours).stream().map(BigDecimal::toPlainString).toList();
    }

    @Test
    void dividesDownToThePaisaAndLeavesTheRestToTheUser() {
        assertThat(divide("1000", List.of(1, 1), 1)).containsExactly("333.33", "333.33");
        assertThat(divide("3000", List.of(1, 1), 2)).containsExactly("750.00", "750.00");
        assertThat(divide("100", List.of(1, 1, 1, 1, 1, 1), 1)).containsOnly("14.28").hasSize(6);
        assertThat(divide("0.05", List.of(1, 1), 1)).containsExactly("0.01", "0.01");
        assertThat(divide("999.99", List.of(2, 1), 0)).containsExactly("666.66", "333.33");
        assertThat(divide("1200", List.of(3), 1)).containsExactly("900.00");
    }

    @Test
    void saysRupeesAsTheAppsDo() {
        assertThat(BillSplitService.rupees(new BigDecimal("1000"))).isEqualTo("₹1,000");
        assertThat(BillSplitService.rupees(new BigDecimal("100000.00"))).isEqualTo("₹1,00,000");
        assertThat(BillSplitService.rupees(new BigDecimal("1000.5"))).isEqualTo("₹1,000.50");
    }
}
