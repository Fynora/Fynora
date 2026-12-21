package com.finora.util;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

class RupeesTest {

    @Test
    void groupsInLakhsAndCroresAsTheAppsShowThem() {
        assertThat(Rupees.format(new BigDecimal("0"))).isEqualTo("₹0");
        assertThat(Rupees.format(new BigDecimal("999"))).isEqualTo("₹999");
        assertThat(Rupees.format(new BigDecimal("1000"))).isEqualTo("₹1,000");
        assertThat(Rupees.format(new BigDecimal("120000"))).isEqualTo("₹1,20,000");
        assertThat(Rupees.format(new BigDecimal("12345678"))).isEqualTo("₹1,23,45,678");
    }

    @Test
    void showsWholeRupeesRoundedHalfUpAndNeverPaise() {
        assertThat(Rupees.format(new BigDecimal("1234.50"))).isEqualTo("₹1,235");
        assertThat(Rupees.format(new BigDecimal("1234.49"))).isEqualTo("₹1,234");
    }

    @Test
    void aNegativeAmountReadsAsItsSize() {
        assertThat(Rupees.format(new BigDecimal("-74200"))).isEqualTo("₹74,200");
    }

    @Test
    void withPaise_groupsTheIndianWay_keepsPaise_andTheSign() {
        assertThat(Rupees.withPaise(new BigDecimal("0"))).isEqualTo("₹0.00");
        assertThat(Rupees.withPaise(new BigDecimal("0.5"))).isEqualTo("₹0.50");
        assertThat(Rupees.withPaise(new BigDecimal("999.99"))).isEqualTo("₹999.99");
        assertThat(Rupees.withPaise(new BigDecimal("1000"))).isEqualTo("₹1,000.00");
        assertThat(Rupees.withPaise(new BigDecimal("123456.78"))).isEqualTo("₹1,23,456.78");
        assertThat(Rupees.withPaise(new BigDecimal("12345678.9"))).isEqualTo("₹1,23,45,678.90");
        assertThat(Rupees.withPaise(new BigDecimal("-1500.25"))).isEqualTo("-₹1,500.25");
        // Rounded half up to paise; a value that rounds to zero carries no minus.
        assertThat(Rupees.withPaise(new BigDecimal("10.005"))).isEqualTo("₹10.01");
        assertThat(Rupees.withPaise(new BigDecimal("-0.001"))).isEqualTo("₹0.00");
        // Rounding that carries into the rupees, across a group boundary.
        assertThat(Rupees.withPaise(new BigDecimal("99999.999"))).isEqualTo("₹1,00,000.00");
    }
}
