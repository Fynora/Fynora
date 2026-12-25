package com.finora.service;

import com.finora.dto.InsightsPageDto.InsightsPaymentRow;
import com.finora.dto.LookAtRowDto;
import com.finora.entity.Account;
import com.finora.entity.Transaction;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Design section 8: each "must hold" line broken one at a time. Every name and amount is invented. */
class InsightFindingsTest {

    private final UUID bank = UUID.randomUUID();
    private final UUID card = UUID.randomUUID();
    private final UUID gym = UUID.randomUUID();
    private final UUID statement = UUID.randomUUID();
    private final Map<UUID, String> shops = new HashMap<>(Map.of(gym, "Fit Sample Gym"));
    private final Map<String, String> given = new HashMap<>();
    private final List<Transaction> rows = new ArrayList<>();

    private Transaction row(UUID account, String amount, String date, String line, Transaction.Type type) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setAccountId(account);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(LocalDate.parse(date));
        t.setTxnType(type);
        t.setDescription(line);
        t.setStatementImportId(statement);
        rows.add(t);
        return t;
    }

    private Transaction pay(String amount, String date) {
        Transaction t = row(bank, amount, date, "POS SAMPLE", Transaction.Type.EXPENSE);
        t.setMerchantId(gym);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        return t;
    }

    private Transaction charge(String line, String amount, String date) {
        return row(bank, amount, date, line, Transaction.Type.EXPENSE);
    }

    private Transaction credit(String line, String amount, String date) {
        return row(bank, amount, date, line, Transaction.Type.INCOME);
    }

    private InsightFindings.Input input() {
        List<Transaction> spend = rows.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE).toList();
        Account a = new Account(); ReflectionTestUtils.setField(a, "id", bank); a.setName("Sample Savings"); a.setAccountType(Account.Type.SAVINGS);
        Account c = new Account(); ReflectionTestUtils.setField(c, "id", card); c.setName("Sample Card"); c.setAccountType(Account.Type.CREDIT_CARD);
        return new InsightFindings.Input(YearMonth.of(2026, 11), spend, rows, RefundNetting.from(rows),
                Map.of(bank, a, card, c), shops, given);
    }

    private List<LookAtRowDto> equal() { return InsightFindings.equalPayments(input()); }
    private List<LookAtRowDto> charges() { return InsightFindings.bankCharges(input()); }
    private List<LookAtRowDto> prices() { return InsightFindings.priceChanges(input()); }

    // ---- two equal payments

    private Transaction[] pair() {
        rows.clear();
        Transaction a = pay("1299", "2026-11-09"), b = pay("1299", "2026-11-09");
        a.setReferenceNumber("REF1");
        b.setReferenceNumber("REF2");
        return new Transaction[] {a, b};
    }

    @Test
    void twoEqualPayments() {
        pair();
        assertThat(equal()).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo("equal-payments");
            assertThat(r.title()).isEqualTo("Two payments of ₹1,299 to Fit Sample Gym.");
            assertThat(r.detail()).isEqualTo("Both went out on 9 November, with different reference numbers.");
            assertThat(r.key()).isEqualTo("EQUAL_PAYMENTS|" + bank + "|fit sample gym|2026-11-09|1299");
            assertThat(r.key()).isEqualTo(r.ackKind() + "|" + r.ackItemKey());
        });
    }

    @Test
    void equalPayments_theBankMustHavePrintedTwoRows() {
        Transaction[] p = pair();
        p[1].setReferenceNumber(null);
        assertThat(equal().get(0).detail()).isEqualTo("Both went out on 9 November.");
        p[1].setStatementImportId(UUID.randomUUID());
        assertThat(equal()).isEmpty();
        // Different statements, but different references: two payments.
        p[1].setReferenceNumber("REF2");
        assertThat(equal()).hasSize(1);
        p[1].setReferenceNumber("REF1");
        p[1].setStatementImportId(statement);
        assertThat(equal()).as("one reference printed twice is one payment").isEmpty();
        p[0].setReferenceNumber(null);
        p[1].setReferenceNumber(null);
        p[0].setStatementImportId(null);
        p[1].setStatementImportId(null);
        assertThat(equal()).as("typed in by hand").isEmpty();
    }

    @Test
    void equalPayments_eachConditionBroken() {
        pair()[1].setAccountId(card);
        assertThat(equal()).isEmpty();
        pair()[1].setTxnDate(LocalDate.of(2026, 11, 10));
        assertThat(equal()).isEmpty();
        pair()[1].setAmount(new BigDecimal("1299.50"));
        assertThat(equal()).isEmpty();
        pair()[1].setMerchantId(UUID.randomUUID());
        assertThat(equal()).isEmpty();
        for (CounterpartyType type : List.of(CounterpartyType.PERSON, CounterpartyType.UNKNOWN)) {
            for (Transaction t : pair()) t.setCounterpartyType(type);
            assertThat(equal()).as(type.name()).isEmpty();
        }
        for (Transaction t : pair()) t.setCounterpartyKey("vpa:known");
        given.put("vpa:known", "Asha");
        assertThat(equal()).isEmpty();
        given.clear();
        pair()[0].setNotDuplicateConfirmedAt(Instant.now());
        assertThat(equal()).as("already answered at import").isEmpty();
        Transaction[] p = pair();
        Transaction back = credit("REFUND SAMPLE", "1299", "2026-11-12");
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        back.setRefundOfTransactionId(p[0].getId());
        assertThat(equal()).as("one was refunded").isEmpty();
        pair();
        pay("1299", "2026-11-09").setReferenceNumber("REF3");
        assertThat(equal()).as("three are a habit").isEmpty();
    }

    @Test
    void equalPayments_fromFiveHundredRupees_inThePagesMonth() {
        for (Transaction t : pair()) t.setAmount(new BigDecimal("500"));
        assertThat(equal()).hasSize(1);
        for (Transaction t : pair()) t.setAmount(new BigDecimal("499.99"));
        assertThat(equal()).isEmpty();
        for (Transaction t : pair()) t.setTxnDate(LocalDate.of(2026, 10, 9));
        assertThat(equal()).isEmpty();
    }

    /** "See payments" shows the rows behind the sentence, so they have to add up to it. */
    private static void rowsAddUp(LookAtRowDto r) {
        assertThat(r.payments().stream().map(InsightsPaymentRow::amount).reduce(BigDecimal.ZERO, BigDecimal::add))
                .isEqualByComparingTo(r.total());
    }

    @Test
    void equalPayments_carryBothRows() {
        Transaction[] p = pair();
        assertThat(equal().get(0).payments()).extracting(InsightsPaymentRow::id, InsightsPaymentRow::name)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(p[0].getId(), "Fit Sample Gym"),
                        org.assertj.core.groups.Tuple.tuple(p[1].getId(), "Fit Sample Gym"));
    }

    @Test
    void aPriceThatWentUp_carriesItsLastThreePayments_newestFirst() {
        price("499", "499", "649");
        assertThat(prices().get(0).payments()).extracting(r -> r.amount().toPlainString()).containsExactly("649", "499", "499");
        assertThat(prices().get(0).payments().get(0).date()).isEqualTo(LocalDate.of(2026, 11, 5));
    }

    @Test
    void chargesCarryTheFeeTheTaxAndWhatCameBack() {
        charge("SMS CHARGES", "15", "2026-11-10");
        charge("MIN BAL CHG", "500", "2026-11-18");
        charge("GST", "90", "2026-11-19");
        credit("MIN BAL CHG REVERSAL", "200", "2026-12-02");
        credit("GST REVERSAL", "36", "2026-12-02");
        LookAtRowDto row = charges().get(0);
        assertThat(row.payments()).extracting(InsightsPaymentRow::name)
                .containsExactly("SMS alert fee", "Low balance fee", "GST", "Given back", "Given back");
        assertThat(row.payments()).extracting(r -> r.amount().toPlainString()).containsExactly("15", "500", "90", "-200", "-36");
        rowsAddUp(row);
    }

    @Test
    void aCreditLargerThanTheFeeShowsOnlyWhatItTookOff() {
        charge("SMS CHARGES", "15", "2026-11-10");
        charge("MIN BAL CHG", "500", "2026-11-18");
        credit("SMS CHARGES REVERSAL", "40", "2026-11-25");
        assertThat(charges().get(0).total()).isEqualByComparingTo("500");
        rowsAddUp(charges().get(0));
        assertThat(charges().get(0).payments()).as("a fee fully given back is not in the sentence").hasSize(1);
    }

    // ---- bank charges

    @Test
    void aFeeAndItsGstAreOneRow() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        charge("GST", "90", "2026-11-18");
        assertThat(charges()).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo("bank-charge");
            assertThat(r.title()).isEqualTo("Your bank took ₹590 in charges.");
            assertThat(r.detail()).isEqualTo("A low balance fee of ₹500, plus ₹90 GST, on 18 November.");
            assertThat(r.accountName()).isEqualTo("Sample Savings");
            assertThat(r.key()).isEqualTo("BANK_CHARGE|" + bank + "|2026-11|590");
        });
    }

    @Test
    void gstJoinsAFeeWithinThreeDays_andUpToEighteenPercent() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        Transaction gst = charge("CGST", "45", "2026-11-21");
        charge("SGST", "45", "2026-11-21");
        assertThat(charges().get(0).title()).contains("₹590");
        gst.setTxnDate(LocalDate.of(2026, 11, 22));
        assertThat(charges().get(0).title()).contains("₹545");
        gst.setTxnDate(LocalDate.of(2026, 11, 18));
        gst.setAmount(new BigDecimal("300"));
        assertThat(charges().get(0).title()).as("tax on something else, such as an instalment").contains("₹545");
        rows.clear();
        charge("IGST", "90", "2026-11-18");
        assertThat(charges()).as("tax with no fee").isEmpty();
    }

    @Test
    void severalChargesInAMonthAreOneRowPerAccount() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        charge("SMS CHARGES", "15", "2026-11-20");
        charge("NEFT CHGS", "5", "2026-10-31");
        row(card, "499", "2026-11-02", "ANNUAL FEE", Transaction.Type.EXPENSE);
        assertThat(charges()).extracting(LookAtRowDto::title).containsExactlyInAnyOrder(
                "Your bank took ₹515 in charges.", "Your card took ₹499 in charges.");
        assertThat(charges()).extracting(LookAtRowDto::detail).contains(
                "A low balance fee of ₹500 on 18 November and an SMS alert fee of ₹15 on 20 November.");
    }

    @Test
    void aChargeGivenBackIsTakenOff() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        charge("GST", "90", "2026-11-18");
        credit("MIN BAL CHG REVERSAL", "500", "2026-12-02");
        credit("GST REVERSAL", "90", "2026-12-02");
        assertThat(charges()).isEmpty();
        rows.get(2).setAmount(new BigDecimal("200"));
        assertThat(charges().get(0).title()).isEqualTo("Your bank took ₹300 in charges.");
        rows.clear();
        Transaction fee = charge("SMS CHARGES", "15", "2026-11-20");
        Transaction back = credit("SAMPLE REFUND", "15", "2026-11-25");
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REVERSAL);
        back.setRefundOfTransactionId(fee.getId());
        assertThat(charges()).isEmpty();
    }

    @Test
    void aCreditBeforeTheChargeOrForAnotherOneChangesNothing() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        credit("MIN BAL CHG REVERSAL", "500", "2026-11-02");
        credit("SMS CHARGES REVERSAL", "500", "2026-11-25");
        assertThat(charges().get(0).title()).contains("₹500");
    }

    @Test
    void aChargePaidToAShopOrAPersonIsNotTheBanks() {
        for (CounterpartyType type : List.of(CounterpartyType.BUSINESS, CounterpartyType.PERSON)) {
            rows.clear();
            charge("CASH HANDLING CHARGES", "500", "2026-11-18").setCounterpartyType(type);
            assertThat(charges()).isEmpty();
        }
    }

    // ---- price change

    private Transaction[] price(String a, String b, String c) {
        rows.clear();
        return new Transaction[] {pay(a, "2026-09-05"), pay(b, "2026-10-05"), pay(c, "2026-11-05")};
    }

    @Test
    void aPriceThatWentUp() {
        price("499", "499", "649");
        assertThat(prices()).singleElement().satisfies(r -> {
            assertThat(r.kind()).isEqualTo("price-change");
            assertThat(r.title()).isEqualTo("Fit Sample Gym went from ₹499 to ₹649.");
            assertThat(r.detail()).isEqualTo("It was ₹499 in September and October, and ₹649 in November.");
            assertThat(r.key()).isEqualTo("PRICE_CHANGE|fit sample gym|2026-11-05|649");
        });
        // A year at the old price: the repeat detection's own amount limit would drop this payee.
        for (int m = 1; m <= 8; m++) pay("499", "2026-0" + m + "-05");
        assertThat(prices()).hasSize(1);
    }

    @Test
    void aRiseNeedsTenRupeesAndFivePercent() {
        price("200", "200", "210");
        assertThat(prices()).hasSize(1);
        price("150", "150", "159");
        assertThat(prices()).isEmpty();
        price("1000", "1000", "1049");
        assertThat(prices()).isEmpty();
        price("1000", "1000", "1050");
        assertThat(prices()).hasSize(1);
        price("649", "649", "499");
        assertThat(prices()).isEmpty();
        price("498", "499", "649");
        assertThat(prices()).as("the price before was not steady").isEmpty();
    }

    @Test
    void priceChange_eachConditionBroken() {
        price("499", "499", "649")[2].setTxnDate(LocalDate.of(2026, 12, 5));
        assertThat(prices()).as("not in this month, and not monthly").isEmpty();
        price("499", "499", "649")[1].setTxnDate(LocalDate.of(2026, 9, 12));
        assertThat(prices()).as("not monthly").isEmpty();
        for (Transaction t : price("499", "499", "649")) t.setCounterpartyType(CounterpartyType.PERSON);
        assertThat(prices()).isEmpty();
        price("499", "499", "649")[2].setInternational(true);
        assertThat(prices()).as("an exchange rate, not a price").isEmpty();
        price("499", "499", "649");
        pay("649", "2026-12-05");
        assertThat(prices()).as("still the month the price changed").hasSize(1);
        price("499", "499", "649")[0].setTxnDate(LocalDate.of(2026, 9, 25));
        assertThat(prices()).as("ten days apart").isEmpty();
    }

    // ---- the cases the first set of tests let through

    @Test
    void aPlainCreditWithTheFeesWordsIsNotTheFeeGivenBack() {
        charge("SMS CHARGES", "15", "2026-11-20");
        credit("SMS CHARGES", "15", "2026-11-25");
        assertThat(charges()).hasSize(1);
    }

    @Test
    void aGivenBackChargeIsMatchedByAmountFirst_thenTheLatest() {
        charge("MIN BAL CHG", "300", "2026-10-18");
        charge("MIN BAL CHG", "500", "2026-11-18");
        credit("MIN BAL CHG REVERSAL", "300", "2026-12-02");
        assertThat(charges().get(0).title()).as("October's").contains("₹500");
        rows.get(2).setAmount(new BigDecimal("200"));
        assertThat(charges().get(0).title()).as("part of the latest").contains("₹300");
    }

    @Test
    void anotherAccountsGstOrReversalChangesNothing() {
        charge("MIN BAL CHG", "500", "2026-11-18");
        row(card, "90", "2026-11-18", "GST", Transaction.Type.EXPENSE);
        row(card, "500", "2026-11-25", "MIN BAL CHG REVERSAL", Transaction.Type.INCOME);
        assertThat(charges()).extracting(LookAtRowDto::title).containsExactly("Your bank took ₹500 in charges.");
    }

    @Test
    void aLinkedReversalIsTakenOffOnce() {
        Transaction fee = charge("MIN BAL CHG", "500", "2026-11-18");
        Transaction back = credit("MIN BAL CHG REVERSAL", "200", "2026-11-25");
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REVERSAL);
        back.setRefundOfTransactionId(fee.getId());
        assertThat(charges().get(0).title()).contains("₹300");
    }

    @Test
    void aFourthChargeIsCounted_notNamed() {
        for (int d = 1; d <= 5; d++) charge("ATM TXN CHG", "20", "2026-11-0" + d);
        assertThat(charges().get(0).title()).contains("₹100");
        assertThat(charges().get(0).detail()).isEqualTo(
                "An ATM fee of ₹20 on 1 November, an ATM fee of ₹20 on 2 November, an ATM fee of ₹20 on 3 November and 2 more.");
    }

    @Test
    void aPriceThatRoseLastMonthIsLastMonthsNews() {
        for (Transaction t : price("499", "499", "649")) t.setTxnDate(t.getTxnDate().minusMonths(1));
        assertThat(prices()).isEmpty();
    }

    @Test
    void aRefundedPaymentIsNotAPrice() {
        Transaction latest = price("499", "499", "649")[2];
        Transaction back = credit("REFUND SAMPLE", "150", "2026-11-12");
        back.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        back.setRefundOfTransactionId(latest.getId());
        assertThat(prices()).isEmpty();
    }

    @Test
    void twoPaymentsInOneMonthNameItOnce() {
        Transaction[] p = price("499", "499", "649");
        p[0].setTxnDate(LocalDate.of(2026, 10, 1));
        p[1].setTxnDate(LocalDate.of(2026, 10, 30));
        p[2].setTxnDate(LocalDate.of(2026, 11, 29));
        assertThat(prices().get(0).detail()).isEqualTo("It was ₹499 in October, and ₹649 in November.");
    }

    @Test
    void aPayeeWithNoStoredName_orARowThePeopleListMade_isNoFinding() {
        for (Transaction t : pair()) ReflectionTestUtils.setField(t, "madeByLedger", true);
        assertThat(equal()).isEmpty();
        pair();
        shops.clear();
        assertThat(equal()).isEmpty();
        price("499", "499", "649");
        assertThat(prices()).isEmpty();
    }

    /** The classifier must not read the bank's own lines as a shop, or the finding would never show. */
    @Test
    void theClassifierLeavesTheBanksOwnLinesToThisRule() {
        for (String line : List.of("MIN BAL CHG FOR OCT", "CHQ RET CHGS-000111", "ACH DEBIT RETURN CHARGES", "SMS CHARGES JUL-SEP",
                "DEBIT CARD ANNUAL FEE", "ATM TXN CHG", "FCY MARKUP FEE", "NEFT CHGS", "CONSOLIDATED CHARGES FOR A/C", "ANNUAL FEE", "GST")) {
            assertThat(com.finora.util.CounterpartyClassifier.classify(line)).as(line)
                    .isNotIn(CounterpartyType.BUSINESS, CounterpartyType.PERSON);
        }
    }

    /** Two instalments of one amount to a fund house on one day, month after month: an arrangement, not a slip. */
    @Test
    void aPairThatComesAgainOnAnotherDayIsAHabit() {
        pair();
        pay("1299", "2026-10-09");
        assertThat(equal()).as("one payment last month is only a regular payment").hasSize(1);
        pay("1299", "2026-10-09");
        assertThat(equal()).isEmpty();
        pair();
        pay("1299", "2026-12-09");
        pay("1299", "2026-12-09");
        assertThat(equal()).as("a later pair says the same").isEmpty();
    }

    @Test
    void aPayeeTheStatementDoesNotNameIsNoFinding() {
        shops.put(gym, "UPI payment");
        for (Transaction t : pair()) t.setDescription("UPI/RRN 000111/UPI");
        assertThat(equal()).isEmpty();
        for (Transaction t : price("499", "499", "649")) t.setDescription("UPI/RRN 000111/UPI");
        assertThat(prices()).isEmpty();
    }
}
