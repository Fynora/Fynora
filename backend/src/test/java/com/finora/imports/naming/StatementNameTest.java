package com.finora.imports.naming;

import com.finora.entity.Account;
import com.finora.util.BankRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Instant;
import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

/** Golden cases from docs/superpowers/specs/2026-12-21-statement-names-and-summary-pdf-design.md. */
class StatementNameTest {

    private static final Instant UPLOADED = Instant.parse("2026-12-21T06:00:00Z");

    private static StatementName card(String start, String end) {
        return StatementName.of("Axis", Account.Type.CREDIT_CARD, null, "XXXXXXXXXXXX1234",
                start == null ? null : LocalDate.parse(start), end == null ? null : LocalDate.parse(end),
                UPLOADED, "PDF");
    }

    @ParameterizedTest(name = "{0} to {1}")
    @CsvSource(delimiter = '|', nullValues = "null", value = {
            "2026-10-24|2026-11-22|Nov 2026 statement|Fynora_Axis_CC_1234_Nov2026.pdf",
            "2026-12-01|2026-12-10|1\u201310 Dec 2026|Fynora_Axis_CC_1234_1-10Dec2026.pdf",
            "2026-12-11|2026-12-20|11\u201320 Dec 2026|Fynora_Axis_CC_1234_11-20Dec2026.pdf",
            "2026-12-21|2026-12-31|21\u201331 Dec 2026|Fynora_Axis_CC_1234_21-31Dec2026.pdf",
            "2026-11-01|2026-11-27|1\u201327 Nov 2026|Fynora_Axis_CC_1234_1-27Nov2026.pdf",
            "2026-11-01|2026-11-28|Nov 2026 statement|Fynora_Axis_CC_1234_Nov2026.pdf",
            "2026-12-01|2027-01-04|Jan 2027 statement|Fynora_Axis_CC_1234_Jan2027.pdf",
            "2026-12-01|2027-01-05|Dec 2026 \u2013 Jan 2027|Fynora_Axis_CC_1234_Dec2026-Jan2027.pdf",
            "2026-11-25|2026-12-05|25 Nov \u2013 5 Dec 2026|Fynora_Axis_CC_1234_25Nov-5Dec2026.pdf",
            "2026-12-30|2027-01-03|30 Dec 2026 \u2013 3 Jan 2027|Fynora_Axis_CC_1234_30Dec2026-3Jan2027.pdf",
            "2028-02-01|2028-02-29|Feb 2028 statement|Fynora_Axis_CC_1234_Feb2028.pdf",
            "2027-02-01|2027-02-28|Feb 2027 statement|Fynora_Axis_CC_1234_Feb2027.pdf",
            "2026-12-05|2026-12-05|5 Dec 2026|Fynora_Axis_CC_1234_5Dec2026.pdf",
            "2026-10-01|2026-12-29|Oct \u2013 Dec 2026|Fynora_Axis_CC_1234_Oct-Dec2026.pdf",
            "2026-09-01|2026-09-30|Sep 2026 statement|Fynora_Axis_CC_1234_Sep2026.pdf",
            "null|null|Uploaded Dec 2026|Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf",
            "2026-12-01|null|Uploaded Dec 2026|Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf",
            "2026-12-20|2026-12-10|Uploaded Dec 2026|Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf",
            "2024-01-01|2026-12-31|Uploaded Dec 2026|Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf",
    })
    void periodRules(String start, String end, String subtitle, String file) {
        StatementName n = card(start, end);
        assertThat(n.title()).isEqualTo("Axis Credit Card \u2022\u20221234");
        assertThat(n.subtitle()).isEqualTo(subtitle);
        assertThat(n.originalFileName()).isEqualTo(file);
        assertThat(n.summaryFileName()).isEqualTo(file.replace(".pdf", "_Summary.pdf"));
    }

    @Test
    void monthRuleEdges_countBothEndDays() {
        // 27, 28, 35 and 36 days counted with both end days.
        assertThat(card("2026-11-01", "2026-11-27").subtitle()).isEqualTo("1\u201327 Nov 2026");
        assertThat(card("2026-11-01", "2026-11-28").subtitle()).isEqualTo("Nov 2026 statement");
        assertThat(card("2026-11-01", "2026-12-05").subtitle()).isEqualTo("Dec 2026 statement");
        assertThat(card("2026-11-01", "2026-12-06").subtitle()).isEqualTo("Nov \u2013 Dec 2026");
    }

    @Test
    void longestPlausiblePeriodIsKept_oneDayMoreIsTreatedAsBroken() {
        LocalDate start = LocalDate.parse("2026-01-01");
        assertThat(StatementName.of("Axis", Account.Type.SAVINGS, null, null, start, start.plusDays(399), UPLOADED, "PDF")
                .subtitle()).isEqualTo("Jan 2026 \u2013 Feb 2027");
        assertThat(StatementName.of("Axis", Account.Type.SAVINGS, null, null, start, start.plusDays(400), UPLOADED, "PDF")
                .subtitle()).isEqualTo("Uploaded Dec 2026");
    }

    @Test
    void uploadMonthUsesIndiaTime() {
        // 31 Dec 18:45 UTC is 1 Jan 00:15 in India.
        StatementName n = StatementName.of("Axis", Account.Type.SAVINGS, null, null, null, null,
                Instant.parse("2026-12-31T18:45:00Z"), "PDF");
        assertThat(n.subtitle()).isEqualTo("Uploaded Jan 2027");
        // 31 Dec 18:00 UTC is still 31 Dec 23:30 in India.
        StatementName m = StatementName.of("Axis", Account.Type.SAVINGS, null, null, null, null,
                Instant.parse("2026-12-31T18:00:00Z"), "PDF");
        assertThat(m.subtitle()).isEqualTo("Uploaded Dec 2026");
    }

    @Test
    void csvOriginalKeepsCsvExtension_summaryIsAlwaysPdf() {
        StatementName n = StatementName.of("Axis", Account.Type.SAVINGS, null, "XXXX1234",
                LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), UPLOADED, "CSV");
        assertThat(n.originalFileName()).isEqualTo("Fynora_Axis_S_1234_Nov2026.csv");
        assertThat(n.summaryFileName()).isEqualTo("Fynora_Axis_S_1234_Nov2026_Summary.pdf");
    }

    @Test
    void accountKinds_productTypeDecidesForCurrentAndOverdraft() {
        LocalDate s = LocalDate.parse("2026-11-01");
        LocalDate e = LocalDate.parse("2026-11-30");
        assertThat(StatementName.of("PNB", Account.Type.SAVINGS, null, "1234", s, e, UPLOADED, "PDF").title())
                .isEqualTo("PNB Savings \u2022\u20221234");
        assertThat(StatementName.of("PNB", Account.Type.SAVINGS, "SAVINGS", "1234", s, e, UPLOADED, "PDF").title())
                .isEqualTo("PNB Savings \u2022\u20221234");
        StatementName current = StatementName.of("PNB", Account.Type.SAVINGS, "CURRENT", "1234", s, e, UPLOADED, "PDF");
        assertThat(current.title()).isEqualTo("PNB Current \u2022\u20221234");
        assertThat(current.originalFileName()).isEqualTo("Fynora_PNB_C_1234_Nov2026.pdf");
        StatementName od = StatementName.of("PNB", Account.Type.SAVINGS, "OVERDRAFT", "1234", s, e, UPLOADED, "PDF");
        assertThat(od.title()).isEqualTo("PNB Overdraft \u2022\u20221234");
        assertThat(od.originalFileName()).isEqualTo("Fynora_PNB_OD_1234_Nov2026.pdf");
        assertThat(StatementName.of("Paytm", Account.Type.WALLET, null, null, s, e, UPLOADED, "CSV").originalFileName())
                .isEqualTo("Fynora_Paytm_W_Nov2026.csv");
        assertThat(StatementName.of("HDFC", Account.Type.INVESTMENT, "FIXED_DEPOSIT", "1234", s, e, UPLOADED, "PDF").originalFileName())
                .isEqualTo("Fynora_HDFC_INV_1234_Nov2026.pdf");
    }

    @Test
    void savingsAndCardOfOneBankWithTheSameLastFour_getDifferentFileNames() {
        LocalDate s = LocalDate.parse("2026-11-01");
        LocalDate e = LocalDate.parse("2026-11-30");
        String savings = StatementName.of("Axis", Account.Type.SAVINGS, null, "1234", s, e, UPLOADED, "PDF").originalFileName();
        String card = StatementName.of("Axis", Account.Type.CREDIT_CARD, null, "1234", s, e, UPLOADED, "PDF").originalFileName();
        assertThat(savings).isNotEqualTo(card);
    }

    @ParameterizedTest(name = "masked \"{0}\"")
    @CsvSource(delimiter = '|', nullValues = "null", value = {
            "XXXXXX0123|0123",
            "**** **** **** 4321|4321",
            "1234|1234",
            "XXXXXX12A4|null",
            "123|null",
            "'   '|null",
            "null|null",
            "XXXX1234 |1234",
    })
    void lastFourOnlyWhenFourDigits(String masked, String expected) {
        assertThat(StatementName.lastFour(masked)).isEqualTo(expected);
    }

    @Test
    void leadingZeroKept_noLastFourLeavesItOut() {
        LocalDate s = LocalDate.parse("2026-11-01");
        LocalDate e = LocalDate.parse("2026-11-30");
        assertThat(StatementName.of("Axis", Account.Type.CREDIT_CARD, null, "XXXX0123", s, e, UPLOADED, "PDF").title())
                .isEqualTo("Axis Credit Card \u2022\u20220123");
        StatementName none = StatementName.of("Axis", Account.Type.CREDIT_CARD, null, null, s, e, UPLOADED, "PDF");
        assertThat(none.title()).isEqualTo("Axis Credit Card");
        assertThat(none.originalFileName()).isEqualTo("Fynora_Axis_CC_Nov2026.pdf");
    }

    @Test
    void unknownBank_isLeftOut() {
        LocalDate s = LocalDate.parse("2026-11-01");
        LocalDate e = LocalDate.parse("2026-11-30");
        StatementName n = StatementName.of(null, Account.Type.SAVINGS, null, "1234", s, e, UPLOADED, "PDF");
        assertThat(n.title()).isEqualTo("Savings \u2022\u20221234");
        assertThat(n.originalFileName()).isEqualTo("Fynora_S_1234_Nov2026.pdf");
    }

    @Test
    void hostileBankNames_becomeSafeFileNames_andPlainTitles() {
        LocalDate s = LocalDate.parse("2026-11-01");
        LocalDate e = LocalDate.parse("2026-11-30");
        StatementName n = StatementName.of("../../Axis\r\nContent-Type: text/html", Account.Type.SAVINGS, null, "1234",
                s, e, UPLOADED, "PDF");
        assertThat(n.originalFileName()).isEqualTo("Fynora_Axis-Content-Type-text-html_S_1234_Nov2026.pdf");
        assertThat(n.originalFileName()).matches("[A-Za-z0-9_.-]+");
        // The title is text the clients render as plain text; it is passed through, not interpreted.
        assertThat(n.title()).startsWith("../../Axis");

        StatementName onlySymbols = StatementName.of("\u092C\u0948\u0902\u0915 \uD83D\uDCB0", Account.Type.SAVINGS, null, "1234",
                s, e, UPLOADED, "PDF");
        assertThat(onlySymbols.originalFileName()).isEqualTo("Fynora_Bank_S_1234_Nov2026.pdf");
    }

    @Test
    void veryLongBankName_isShortenedToFitTheLimit_keepingTheRest() {
        String longName = "A".repeat(200) + " Bank";
        StatementName n = StatementName.of(longName, Account.Type.CREDIT_CARD, null, "1234",
                LocalDate.parse("2026-11-25"), LocalDate.parse("2026-12-05"), UPLOADED, "PDF");
        assertThat(n.summaryFileName().length()).isLessThanOrEqualTo(StatementName.MAX_FILE_NAME_LENGTH);
        assertThat(n.originalFileName().length()).isLessThanOrEqualTo(StatementName.MAX_FILE_NAME_LENGTH);
        assertThat(n.originalFileName()).startsWith("Fynora_A").endsWith("_CC_1234_25Nov-5Dec2026.pdf");
        assertThat(n.summaryFileName()).endsWith("_CC_1234_25Nov-5Dec2026_Summary.pdf");
    }

    @Test
    void sameStatementAlwaysGetsTheSameName() {
        assertThat(card("2026-12-01", "2026-12-10")).isEqualTo(card("2026-12-01", "2026-12-10"));
    }

    @Test
    void bankLabels_dropBankOnlyWhereClear() {
        assertThat(BankRegistry.statementLabel("AXIS", "Axis Bank")).isEqualTo("Axis");
        assertThat(BankRegistry.statementLabel("HDFC", "HDFC Bank")).isEqualTo("HDFC");
        assertThat(BankRegistry.statementLabel("ICICI", "ICICI Bank")).isEqualTo("ICICI");
        assertThat(BankRegistry.statementLabel("CANARA", "Canara Bank")).isEqualTo("Canara");
        assertThat(BankRegistry.statementLabel("UCO", "UCO Bank")).isEqualTo("UCO");
        assertThat(BankRegistry.statementLabel("RBL", "RBL Bank")).isEqualTo("RBL");
        assertThat(BankRegistry.statementLabel("DCB", "DCB Bank")).isEqualTo("DCB");
        assertThat(BankRegistry.statementLabel("IDBI", "IDBI Bank")).isEqualTo("IDBI");
        assertThat(BankRegistry.statementLabel("BANDHAN", "Bandhan Bank")).isEqualTo("Bandhan");

        assertThat(BankRegistry.statementLabel("INDIAN", "Indian Bank")).isEqualTo("Indian Bank");
        assertThat(BankRegistry.statementLabel("YES", "Yes Bank")).isEqualTo("Yes Bank");
        assertThat(BankRegistry.statementLabel("FEDERAL", "Federal Bank")).isEqualTo("Federal Bank");
        assertThat(BankRegistry.statementLabel("UNION", "Union Bank")).isEqualTo("Union Bank");
        assertThat(BankRegistry.statementLabel("CENTRAL", "Central Bank")).isEqualTo("Central Bank");

        assertThat(BankRegistry.statementLabel("SBI", "SBI")).isEqualTo("SBI");
        assertThat(BankRegistry.statementLabel("PNB", "PNB")).isEqualTo("PNB");
        assertThat(BankRegistry.statementLabel("BOB", "Bank of Baroda")).isEqualTo("Bank of Baroda");
        assertThat(BankRegistry.statementLabel("KOTAK", "Kotak Mahindra")).isEqualTo("Kotak Mahindra");

        assertThat(BankRegistry.statementLabel("OTHER", "Other")).isNull();
        assertThat(BankRegistry.statementLabel(null, null)).isNull();
        // An admin-added custom bank is not in the registry: its own short name is used.
        assertThat(BankRegistry.statementLabel("CUSTOM_X", "Shree Ganesh Bank")).isEqualTo("Shree Ganesh Bank");
    }

    @Test
    void bankOfBaroda_fileNameUsesHyphens() {
        StatementName n = StatementName.of("Bank of Baroda", Account.Type.SAVINGS, null, "1234",
                LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), UPLOADED, "PDF");
        assertThat(n.title()).isEqualTo("Bank of Baroda Savings \u2022\u20221234");
        assertThat(n.originalFileName()).isEqualTo("Fynora_Bank-of-Baroda_S_1234_Nov2026.pdf");
    }

    @Test
    void everyRegisteredBank_producesAFileSafeName() {
        for (BankRegistry.BankInfo bank : BankRegistry.all()) {
            String label = BankRegistry.statementLabel(bank.id(), bank.shortName());
            StatementName n = StatementName.of(label, Account.Type.SAVINGS, null, "1234",
                    LocalDate.parse("2026-11-01"), LocalDate.parse("2026-11-30"), UPLOADED, "PDF");
            assertThat(n.originalFileName()).as(bank.id()).matches("Fynora_[A-Za-z0-9-]+_S_1234_Nov2026\\.pdf");
            assertThat(n.summaryFileName().length()).as(bank.id()).isLessThanOrEqualTo(StatementName.MAX_FILE_NAME_LENGTH);
        }
    }

    @Test
    void aReplacedStatement_isToldApartFromItsReplacement() {
        StatementName current = card("2026-10-24", "2026-11-22");
        StatementName replaced = StatementName.of("Axis", Account.Type.CREDIT_CARD, null, "XXXXXXXXXXXX1234",
                LocalDate.parse("2026-10-24"), LocalDate.parse("2026-11-22"), UPLOADED, "PDF", true);
        assertThat(replaced.title()).isEqualTo(current.title());
        assertThat(replaced.subtitle()).isEqualTo("Nov 2026 statement \u00B7 Replaced");
        assertThat(replaced.originalFileName()).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Replaced.pdf");
        assertThat(replaced.summaryFileName()).isEqualTo("Fynora_Axis_CC_1234_Nov2026_Replaced_Summary.pdf");
        assertThat(current.originalFileName()).isEqualTo("Fynora_Axis_CC_1234_Nov2026.pdf");
    }

    @Test
    void aReplacedStatementWithTheLongestBankName_staysWithinTheLimit() {
        StatementName n = StatementName.of("A Very Long Synthetic Cooperative Bank Name That Goes On And On",
                Account.Type.SAVINGS, null, "XXXX1234", LocalDate.parse("2026-12-30"), LocalDate.parse("2027-01-03"),
                UPLOADED, "PDF", true);
        assertThat(n.summaryFileName().length()).isLessThanOrEqualTo(StatementName.MAX_FILE_NAME_LENGTH);
        assertThat(n.summaryFileName()).endsWith("_30Dec2026-3Jan2027_Replaced_Summary.pdf");
    }
}
