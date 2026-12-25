package com.finora.util;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;

/** Every line is invented, in the shapes banks print. */
class BankChargeWordsTest {

    @ParameterizedTest
    @CsvSource({
            "MIN BAL CHG FOR OCT, LOW_BALANCE", "NON MAINTENANCE OF MINIMUM BALANCE CHARGES, LOW_BALANCE",
            "AMB CHRG INCL GST NOV26, LOW_BALANCE", "CHQ RET CHGS-000111, CHEQUE_RETURN", "CHEQUE RETURN CHARGES, CHEQUE_RETURN",
            "ACH DEBIT RETURN CHARGES, FAILED_AUTO_DEBIT", "ECS RTN CHG 0111, FAILED_AUTO_DEBIT",
            "SMS CHARGES JUL-SEP, SMS_ALERTS", "SMS CHRG FOR:01-07-2026, SMS_ALERTS",
            "DEBIT CARD ANNUAL FEE, CARD_ANNUAL", "CARD AMC CHARGES, CARD_ANNUAL", "ATM TXN CHG, ATM",
            "FCY MARKUP FEE, FOREIGN_CURRENCY", "NEFT CHGS, OTHER", "CASH HANDLING CHARGES, OTHER", "CONSOLIDATED CHARGES FOR A/C, OTHER",
            "GST, GST", "CGST 9%, GST", "IGST-DB@18.00%, GST"})
    void aBanksOwnCharge(String line, BankChargeWords.Kind kind) {
        assertThat(BankChargeWords.of(line, false)).isEqualTo(kind);
    }

    @ParameterizedTest
    @CsvSource({"ANNUAL FEE, CARD_ANNUAL", "MEMBERSHIP FEE, CARD_ANNUAL", "LATE PAYMENT FEE, LATE_PAYMENT", "OVERLIMIT CHARGES, OTHER"})
    void onlyACardsOwnLineCanLeaveOutWhatTheFeeIsFor(String line, BankChargeWords.Kind kind) {
        assertThat(BankChargeWords.of(line, true)).isEqualTo(kind);
        assertThat(BankChargeWords.of(line, false)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"SAMPLE SCHOOL ANNUAL FEE", "ATM WDL SAMPLE ROAD", "ACH D-SAMPLE INSURANCE", "CHQ RETURN 000111",
            "EMI INTEREST 2 OF 6", "INTEREST ON EMI CHARGES", "LOAN PROCESSING CHARGES", "FP EMI 03/06", "FINANCE CHARGES",
            "UPI/SAMPLE STORE/SERVICE CHARGES", "SMS CHARGES@SAMPLEBANK", "POS SAMPLE CAFE", "POS SAMPLE ATM CHARGES",
            "GST ON EMI INTEREST", "RD INSTALLMENT", "MINIMUM BALANCE SAMPLE", ""})
    void notABanksCharge(String line) {
        assertThat(BankChargeWords.of(line, false)).isNull();
        assertThat(BankChargeWords.of(line, true)).isNull();
    }

    @Test
    void noLineIsNoCharge() {
        assertThat(BankChargeWords.of(null, true)).isNull();
    }
}
