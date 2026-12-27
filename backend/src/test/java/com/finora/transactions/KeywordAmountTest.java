package com.finora.transactions;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;

class KeywordAmountTest {

    private static KeywordAmount between(String from, String to) {
        return new KeywordAmount(new BigDecimal(from), new BigDecimal(to));
    }

    @Test
    void wholeRupeesMatchEveryAmountInThatRupee() {
        assertThat(KeywordAmount.of("450")).contains(between("450.00", "450.99"));
        assertThat(KeywordAmount.of(" 450 ")).contains(between("450.00", "450.99"));
        assertThat(KeywordAmount.of("₹1,250")).contains(between("1250.00", "1250.99"));
        assertThat(KeywordAmount.of("₹ 1,25,000")).contains(between("125000.00", "125000.99"));
    }

    @Test
    void anAmountWithPaiseMatchesExactly() {
        assertThat(KeywordAmount.of("450.50")).contains(between("450.50", "450.50"));
        assertThat(KeywordAmount.of("450.5")).contains(between("450.50", "450.50"));
        assertThat(KeywordAmount.of("450.00")).contains(between("450.00", "450.00"));
    }

    @Test
    void theLargestAmountAPaymentCanHaveIsStillAnAmount_andAnythingAboveIsAReference() {
        assertThat(KeywordAmount.of("999999999")).contains(between("999999999.00", "999999999.99"));
        assertThat(KeywordAmount.of("1000000000")).isEmpty();
        assertThat(KeywordAmount.of("100000000000")).isEmpty();
    }

    @Test
    void wordsAndOddNumbersAreNotAmounts() {
        for (String none : new String[]{null, "", " ", "₹", ",", "swiggy", "24x7", "-450", "1e9", "450.505", "450.", ".50", "4.5.0", "٤٥٠"}) {
            assertThat(KeywordAmount.of(none)).as(String.valueOf(none)).isEmpty();
        }
    }
}
