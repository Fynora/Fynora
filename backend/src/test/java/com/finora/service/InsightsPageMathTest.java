package com.finora.service;

import com.finora.dto.InsightsPageDto;
import com.finora.dto.InsightsPageDto.InsightsAmountRow;
import com.finora.dto.InsightsPageDto.InsightsStep;
import com.finora.dto.InsightsPageDto.State;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.imports.StatementCoverageAnalyzer;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The new Insights page's rules, each at its limit and one step below it. Every name and amount is invented. */
class InsightsPageMathTest {

    private static final YearMonth NOV = YearMonth.of(2026, 11);

    private final UUID bank = UUID.randomUUID();
    private final UUID card = UUID.randomUUID();
    private final Map<UUID, Category> categories = new HashMap<>();
    private final Map<UUID, String> shops = new HashMap<>();
    private final Map<String, String> given = new HashMap<>();
    private final List<Transaction> rows = new ArrayList<>();
    private final Set<YearMonth> whole = new HashSet<>();
    private YearMonth month = NOV;
    private LocalDate today = LocalDate.of(2026, 12, 20);
    private StatementReachService.CoveredDays covered =
            new StatementReachService.CoveredDays(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30));

    private final UUID food = category("Food");
    private final UUID fuel = category("Fuel");
    private final UUID gifts = category("Gifts");

    // ---- helpers

    private UUID category(String name) {
        Category c = new Category();
        UUID id = UUID.randomUUID();
        ReflectionTestUtils.setField(c, "id", id);
        c.setName(name);
        categories.put(id, c);
        return id;
    }

    private UUID shop(String name) {
        UUID id = UUID.randomUUID();
        shops.put(id, name);
        return id;
    }

    private Transaction pay(UUID category, String amount, String date) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setAccountId(bank);
        t.setCategoryId(category);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(LocalDate.parse(date));
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setDescription("POS SAMPLE STORE");
        rows.add(t);
        return t;
    }

    private Transaction payShop(UUID category, UUID shop, String amount, String date) {
        Transaction t = pay(category, amount, date);
        t.setMerchantId(shop);
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        return t;
    }

    private Transaction upi(String amount, UUID shop, CounterpartyType type) {
        Transaction t = pay(food, amount, "2026-11-10");
        t.setDescription("UPI/SAMPLE");
        t.setMerchantId(shop);
        t.setCounterpartyType(type);
        return t;
    }

    private Transaction refund(Transaction purchase, String amount, String date) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setAccountId(bank);
        t.setAmount(new BigDecimal(amount));
        t.setTxnDate(LocalDate.parse(date));
        t.setTxnType(Transaction.Type.INCOME);
        t.setReconciliationStatus(Transaction.ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(purchase.getId());
        rows.add(t);
        return t;
    }

    private void wholeMonths(String... months) {
        for (String m : months) whole.add(YearMonth.parse(m));
    }

    private InsightsPageDto page() {
        return InsightsPageMath.page(input());
    }

    private InsightAnswerFacts.Answer answer(InsightsQuestion id) {
        return InsightsPageMath.answers(input()).stream().filter(a -> a.id() == id).findFirst().orElseThrow();
    }

    private static Map<String, String> shown(InsightAnswerFacts.Answer a) {
        Map<String, String> out = new java.util.LinkedHashMap<>();
        // A customer's own category is numbered by its random id: named here by what the customer sees.
        a.facts().facts().forEach(f -> out.put((f.subjectId().startsWith("category_")
                ? a.facts().subject(f.subjectId()).displayName() : f.subjectId()) + "." + f.metric(), f.display()));
        return out;
    }

    private InsightsPageMath.Input input() {
        RefundNetting netting = RefundNetting.from(rows);
        List<Transaction> spend = rows.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE).toList();
        return new InsightsPageMath.Input(month, today, whole::contains, spend, rows, netting,
                categories, Map.of(bank, Account.Type.SAVINGS, card, Account.Type.CREDIT_CARD), shops, given, covered);
    }

    /** One October and one November, both whole. */
    private void twoMonths(String october, String november) {
        wholeMonths("2026-10", "2026-11");
        pay(food, october, "2026-10-05");
        pay(food, november, "2026-11-05");
    }

    private static BigDecimal rs(String v) { return new BigDecimal(v); }

    private static void addsUp(InsightsPageDto page) {
        var c = page.comparison();
        BigDecimal sum = c.steps().stream().map(InsightsStep::change).reduce(c.everythingElse(), BigDecimal::add);
        assertThat(sum).isEqualByComparingTo(c.difference());
        assertThat(c.current().subtract(c.average())).isEqualByComparingTo(c.difference());
        for (InsightsStep s : c.steps()) {
            if (s.payees().isEmpty()) continue;
            assertThat(s.payees().stream().map(InsightsAmountRow::amount).reduce(BigDecimal.ZERO, BigDecimal::add))
                    .isEqualByComparingTo(s.change());
        }
    }

    // ---- states

    @Test
    void noSpendingInTheMonth_isEmpty() {
        wholeMonths("2026-10", "2026-11");
        pay(food, "4000", "2026-10-05");
        InsightsPageDto p = page();
        assertThat(p.state()).isEqualTo(State.EMPTY);
        assertThat(p.headline()).isEqualTo("No spending in November.");
        assertThat(p.total()).isEqualByComparingTo("0");
        assertThat(p.comparison()).isNull();
    }

    @Test
    void theComparisonIsTheNewestThreeWholeMonths_steppingOverPartlyCoveredOnes() {
        wholeMonths("2026-05", "2026-06", "2026-07", "2026-09", "2026-11");
        for (String m : List.of("2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10")) pay(food, "3000", m + "-05");
        pay(food, "3000", "2026-11-05");
        InsightsPageDto p = page();
        assertThat(p.state()).isEqualTo(State.COMPARE);
        assertThat(p.comparison().months()).containsExactly("2026-06", "2026-07", "2026-09");
        assertThat(p.comparison().averageLabel()).isEqualTo("3-month average");
    }

    @Test
    void oneWholeMonthIsNamed_twoAreAnAverage() {
        twoMonths("3000", "9000");
        InsightsPageDto one = page();
        assertThat(one.state()).isEqualTo(State.COMPARE_ONE);
        assertThat(one.headline()).isEqualTo("You spent ₹6,000 more in November than in October.");

        wholeMonths("2026-09");
        pay(food, "3000", "2026-09-05");
        InsightsPageDto two = page();
        assertThat(two.state()).isEqualTo(State.COMPARE);
        assertThat(two.headline()).isEqualTo("You spent ₹6,000 more in November than your 2-month average.");
    }

    @Test
    void aMonthItsStatementsDoNotFinish_isNeverCompared_andPointsToTheNewestWholeMonth() {
        wholeMonths("2026-09", "2026-10");
        pay(food, "3000", "2026-09-05");
        pay(food, "3000", "2026-10-05");
        pay(food, "9000.40", "2026-11-05");
        InsightsPageDto p = page();
        assertThat(p.state()).isEqualTo(State.UNFINISHED);
        assertThat(p.headline()).isEqualTo("You spent ₹9,000 in the part of November your statements cover.");
        assertThat(p.fullMonth()).isEqualTo("2026-10");
        assertThat(p.fullMonthNote()).isEqualTo("October is your latest full month.");
        assertThat(p.comparison()).isNull();
        assertThat(p.total()).isEqualByComparingTo("9000.40");
    }

    @Test
    void theCurrentMonthIsUnfinished_evenWhenAStatementIsPrintedToItsEnd() {
        twoMonths("3000", "9000");
        today = LocalDate.of(2026, 11, 20);
        InsightsPageDto p = page();
        assertThat(p.state()).isEqualTo(State.UNFINISHED);
        assertThat(p.headline()).isEqualTo("You've spent ₹9,000 in November so far.");

        today = LocalDate.of(2026, 11, 30);
        assertThat(page().state()).isEqualTo(State.COMPARE_ONE);
    }

    @Test
    void theFirstMonth_isNeverCompared_andSaysWhichDaysItCovers() {
        wholeMonths("2026-11");
        pay(food, "700", "2026-11-05");
        assertThat(page().state()).isEqualTo(State.FIRST);
        assertThat(page().headline()).isEqualTo("You spent ₹700 in November across 1 payment.");

        whole.clear();
        covered = new StatementReachService.CoveredDays(LocalDate.of(2026, 11, 4), LocalDate.of(2026, 11, 30));
        assertThat(page().headline()).isEqualTo("You spent ₹700 between 4 and 30 November across 1 payment.");
        covered = new StatementReachService.CoveredDays(LocalDate.of(2026, 11, 5), LocalDate.of(2026, 11, 5));
        assertThat(page().headline()).isEqualTo("You spent ₹700 on 5 November across 1 payment.");
        covered = new StatementReachService.CoveredDays(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30));
        assertThat(page().headline()).isEqualTo("You spent ₹700 in the part of November your statements cover across 1 payment.");
    }

    // ---- headline

    @Test
    void aDifferenceNeedsBothTenPercentAndAThousandRupees() {
        twoMonths("10000", "11000");
        assertThat(page().headline()).isEqualTo("You spent ₹1,000 more in November than in October.");
        rows.clear();
        twoMonths("10000", "10999");
        assertThat(page().headline()).isEqualTo("November was close to October.");
        rows.clear();
        twoMonths("20000", "21999");
        assertThat(page().headline()).isEqualTo("November was close to October.");
        rows.clear();
        twoMonths("11000", "9900");
        assertThat(page().headline()).isEqualTo("You spent ₹1,100 less in November than in October.");
    }

    @Test
    void theHeadlineReasonNamesTheLargestStep_overHalfOnlyWhenItIs() {
        twoMonths("1000", "3000");
        pay(fuel, "2000", "2026-11-06");
        // 2,000 of 4,000 is exactly half.
        assertThat(page().headlineReason()).isEqualTo("The biggest rise was Food, up ₹2,000.");
        pay(food, "10", "2026-11-07");
        assertThat(page().headlineReason()).isEqualTo("Over half of the rise was Food.");
        rows.clear();
        twoMonths("9000", "3000");
        assertThat(page().headlineReason()).isEqualTo("Over half of the drop was Food.");
    }

    @Test
    void aStepLargerThanTheWholeDifferenceIsNotCalledOverHalfOfIt() {
        twoMonths("1000", "6000");
        pay(fuel, "3000", "2026-10-06");
        assertThat(page().headlineReason()).isEqualTo("The biggest rise was Food, up ₹5,000.");
    }

    // ---- what moved it

    @Test
    void stepsAddUpToTheDifference_withPaiseThreeMonthsAndRefunds() {
        wholeMonths("2026-08", "2026-09", "2026-10", "2026-11");
        pay(food, "1000.35", "2026-08-05");
        pay(food, "1333.33", "2026-10-05");
        pay(fuel, "777.77", "2026-09-05");
        pay(gifts, "100.49", "2026-09-06");
        Transaction order = pay(food, "8000.50", "2026-11-05");
        refund(order, "1000.25", "2026-12-02");
        pay(null, "650.45", "2026-11-08");
        InsightsPageDto p = page();
        addsUp(p);
        assertThat(p.comparison().steps()).extracting(InsightsStep::category).containsExactly("Food", "Uncategorized");
        assertThat(p.total()).isEqualByComparingTo("7650.70");
    }

    @Test
    void aStepNeedsFiveHundredRupees_andAtMostFiveAreShown() {
        wholeMonths("2026-10", "2026-11");
        pay(food, "1000", "2026-10-05");
        pay(food, "1500", "2026-11-05");
        pay(fuel, "499", "2026-11-05");
        InsightsPageDto p = page();
        assertThat(p.comparison().steps()).extracting(InsightsStep::category).containsExactly("Food");
        assertThat(p.comparison().everythingElse()).isEqualByComparingTo("499");
        for (int i = 0; i < 6; i++) pay(category("Extra " + i), String.valueOf(5000 - i), "2026-11-09");
        InsightsPageDto many = page();
        assertThat(many.comparison().steps()).extracting(InsightsStep::category)
                .containsExactly("Extra 0", "Extra 1", "Extra 2", "Extra 3", "Extra 4");
        addsUp(many);
    }

    @Test
    void aCategoryWithNothingInAnyComparedMonthIsNew() {
        twoMonths("1000", "1000");
        pay(gifts, "2000", "2026-11-09");
        InsightsStep s = page().comparison().steps().get(0);
        assertThat(s.newThisMonth()).isTrue();
        assertThat(s.reason()).isNull();
        assertThat(s.figures()).isNull();
    }

    @Test
    void aCategoryWhoseEarlierPaymentWasFullyRefundedIsNotNew() {
        twoMonths("3000", "3000");
        refund(pay(gifts, "800", "2026-10-20"), "800", "2026-10-25");
        pay(gifts, "2000", "2026-11-05");
        InsightsPageDto p = page();
        assertThat(p.comparison().steps()).singleElement().satisfies(s -> {
            assertThat(s.category()).isEqualTo("Gifts");
            assertThat(s.newThisMonth()).isFalse();
        });
        assertThat(p.questions()).extracting(q -> q.question()).doesNotContain("What was new?");
        addsUp(p);
    }

    @Test
    void twoCategoriesWithOneNameStayTwoSteps() {
        twoMonths("1000", "1000");
        pay(category("Trips"), "2000", "2026-11-09");
        pay(category("Trips"), "3000", "2026-11-09");
        InsightsPageDto p = page();
        assertThat(p.comparison().steps()).extracting(InsightsStep::change).containsExactly(rs("3000"), rs("2000"));
        addsUp(p);
    }

    @Test
    void aCardBillIsLeftOutOfBothSides_butStaysInTheTotal() {
        UUID bills = category("Credit Card bill");
        twoMonths("3000", "9000");
        pay(bills, "40000", "2026-11-15");
        InsightsPageDto p = page();
        assertThat(p.total()).isEqualByComparingTo("49000");
        assertThat(p.comparison().current()).isEqualByComparingTo("9000");
        assertThat(p.comparison().cardBillsNote()).isEqualTo("Card bills of ₹40,000 are not compared.");

        rows.clear();
        twoMonths("3000", "9000");
        pay(bills, "40000", "2026-10-15");
        p = page();
        assertThat(p.comparison().average()).isEqualByComparingTo("3000");
        assertThat(p.comparison().cardBillsNote()).isEqualTo("Card bills are not compared.");
    }

    // ---- why a category moved

    private InsightsStep foodStep(int octCount, String octEach, int novCount, String novEach) {
        rows.clear();
        wholeMonths("2026-10", "2026-11");
        for (int i = 0; i < octCount; i++) pay(food, octEach, "2026-10-05");
        for (int i = 0; i < novCount; i++) pay(food, novEach, "2026-11-05");
        return page().comparison().steps().get(0);
    }

    @Test
    void reasonsForARise() {
        InsightsStep more = foodStep(10, "400", 13, "400");
        assertThat(more.reason()).isEqualTo("More often, not more expensive.");
        assertThat(more.figures()).isEqualTo("13 payments, 10 in October. Each was about ₹400, the same as before.");
        InsightsStep dearer = foodStep(10, "400", 10, "460");
        assertThat(dearer.reason()).isEqualTo("More expensive, not more often.");
        assertThat(dearer.figures()).isEqualTo("10 payments, 10 in October. Each was about ₹460, up from ₹400.");
        assertThat(foodStep(10, "400", 13, "440").reason()).isEqualTo("More payments, and each was larger.");
        // Up 20% in count and 9% in price: nothing is clear enough to say.
        InsightsStep unclear = foodStep(10, "400", 12, "436");
        assertThat(unclear.reason()).isNull();
        assertThat(unclear.figures()).isNull();
    }

    @Test
    void reasonsForAFall() {
        assertThat(foodStep(10, "400", 7, "400").reason()).isEqualTo("Less often, about the same price.");
        assertThat(foodStep(10, "400", 10, "340").reason()).isEqualTo("Less expensive, about as often.");
        assertThat(foodStep(10, "400", 7, "340").reason()).isEqualTo("Fewer payments, and each was smaller.");
        // Less often but dearer each: "about the same price" would be untrue.
        assertThat(foodStep(10, "400", 5, "500").reason()).isNull();
    }

    @Test
    void oneLargePaymentIsTheReason_onlyWhenItIsLargerThanTheUsualLargest() {
        wholeMonths("2026-10", "2026-11");
        for (int i = 0; i < 5; i++) { pay(food, "300", "2026-10-05"); pay(food, "300", "2026-11-05"); }
        pay(food, "4000", "2026-11-09");
        assertThat(page().comparison().steps().get(0).reason()).isEqualTo("One large payment made the difference.");

        // The same large rent every month, and many more small payments: the rent is not the reason.
        rows.clear();
        pay(food, "20000", "2026-10-01");
        pay(food, "20000", "2026-11-01");
        for (int i = 0; i < 5; i++) pay(food, "300", "2026-10-05");
        for (int i = 0; i < 15; i++) pay(food, "300", "2026-11-05");
        assertThat(page().comparison().steps().get(0).reason()).isNotEqualTo("One large payment made the difference.");
    }

    @Test
    void aCategoryWithOnePaymentAMonthSaysThePriceChanged() {
        assertThat(foodStep(1, "1500", 1, "2500").reason()).isEqualTo("More expensive, not more often.");
        assertThat(foodStep(1, "2500", 1, "1500").reason()).isEqualTo("Less expensive, about as often.");
    }

    @Test
    void aLargePaymentThatDidNotComeBackIsTheReasonForAFall() {
        wholeMonths("2026-10", "2026-11");
        for (int i = 0; i < 5; i++) { pay(food, "300", "2026-10-05"); pay(food, "300", "2026-11-05"); }
        pay(food, "4000", "2026-10-09");
        assertThat(page().comparison().steps().get(0).reason()).isEqualTo("One large payment in October made the difference.");
    }

    // ---- the payees behind it

    @Test
    void theTwoPayeesThatMovedMost_thenEverythingElse() {
        UUID a = shop("Alpha Foods"), b = shop("Beta Foods"), c = shop("Gamma Foods");
        wholeMonths("2026-10", "2026-11");
        payShop(food, a, "1000", "2026-10-05");
        payShop(food, a, "4000", "2026-11-05");
        payShop(food, b, "2000", "2026-11-05");
        payShop(food, c, "900", "2026-11-05");
        InsightsPageDto p = page();
        addsUp(p);
        assertThat(p.comparison().steps().get(0).payees()).extracting(InsightsAmountRow::name, r -> r.amount().intValue())
                .containsExactly(org.assertj.core.groups.Tuple.tuple("Alpha Foods", 3000),
                        org.assertj.core.groups.Tuple.tuple("Beta Foods", 2000),
                        org.assertj.core.groups.Tuple.tuple("Everything else", 900));
    }

    @Test
    void theStepsPaymentsAreItsOwn_newestFirst_withoutRowsThePeopleLedgerMade() {
        twoMonths("1000", "4000");
        pay(food, "500", "2026-11-20");
        rows.add(Transaction.madeByLedger(UUID.randomUUID(), UUID.randomUUID(), LocalDate.of(2026, 11, 21), rs("700"),
                food, "name:friend", "Shared dinner"));
        InsightsPageDto p = page();
        InsightsStep s = p.comparison().steps().get(0);
        assertThat(s.current()).isEqualByComparingTo("5200");
        assertThat(s.paymentCount()).isEqualTo(2);
        assertThat(s.payments()).extracting(r -> r.date().getDayOfMonth()).containsExactly(20, 5);
    }

    // ---- small payments

    @Test
    void tenSmallUpiPaymentsAndFiveHundredRupees() {
        wholeMonths("2026-11");
        for (int i = 0; i < 9; i++) upi("50", null, CounterpartyType.UNKNOWN);
        upi("49", null, CounterpartyType.UNKNOWN);
        assertThat(page().smallPayments()).isNull();
        rows.remove(rows.size() - 1);
        upi("50", null, CounterpartyType.UNKNOWN);
        assertThat(page().smallPayments().headline()).isEqualTo("10 small payments added up to ₹500.");
        assertThat(page().smallPayments().detail()).isEqualTo("UPI payments under ₹200 each.");
        rows.remove(rows.size() - 1);
        upi("200", null, CounterpartyType.UNKNOWN);
        assertThat(page().smallPayments()).isNull();
    }

    @Test
    void smallPaymentsNameShopsOnly_neverAPerson_andAddUp() {
        UUID tea = shop("Tea Corner"), friend = shop("RAHUL SAMPLE"), once = shop("Once Store"), unsure = shop("MR UNSURE");
        for (int i = 0; i < 5; i++) upi("40.40", tea, CounterpartyType.BUSINESS);
        for (int i = 0; i < 4; i++) upi("150", friend, CounterpartyType.PERSON);
        for (int i = 0; i < 3; i++) upi("60", unsure, CounterpartyType.UNKNOWN);
        upi("90", once, CounterpartyType.BUSINESS);
        // Typed as a shop by the bank's line, but the customer gave this payee a person's name.
        for (int i = 0; i < 2; i++) upi("30", shop("SAMPLE TRADERS"), CounterpartyType.BUSINESS).setCounterpartyKey("vpa:known");
        given.put("vpa:known", "Asha");
        var small = page().smallPayments();
        assertThat(small.count()).isEqualTo(15);
        assertThat(small.rows()).extracting(InsightsAmountRow::name).containsExactly("Tea Corner", "People", "Other payments");
        assertThat(small.rows()).extracting(InsightsAmountRow::count).containsExactly(5, 6, 4);
        assertThat(small.rows().stream().map(InsightsAmountRow::amount).reduce(BigDecimal.ZERO, BigDecimal::add))
                .isEqualByComparingTo(small.total());
        assertThat(small.toString()).doesNotContain("RAHUL", "UNSURE", "Asha", "SAMPLE TRADERS");
    }

    @Test
    void aCardPaymentIsNeverASmallUpiPayment() {
        for (int i = 0; i < 12; i++) upi("100", null, CounterpartyType.BUSINESS).setAccountId(card);
        assertThat(page().smallPayments()).isNull();
    }

    // ---- first month

    @Test
    void theFirstMonthsHeadline_smallPaymentsThenOneLargePaymentThenTheTotal() {
        wholeMonths("2026-11");
        pay(gifts, "600", "2026-11-05");
        pay(gifts, "400", "2026-11-06");
        pay(gifts, "1001", "2026-11-07");
        assertThat(page().headline()).isEqualTo("One payment of ₹1,001 was most of your Gifts in November.");
        assertThat(page().stoodOut()).noneMatch(s -> s.contains("₹1,001"));
        for (int i = 0; i < 10; i++) upi("50", null, CounterpartyType.UNKNOWN);
        assertThat(page().headline()).isEqualTo("10 small payments added up to ₹500 in November.");
        assertThat(page().stoodOut().get(0)).isEqualTo("One payment of ₹1,001 was most of your Gifts.");
        assertThat(page().stoodOut()).filteredOn(s -> s.contains("₹1,001")).hasSize(1);
    }

    @Test
    void oneLargePaymentNeedsMoreThanHalf_threePaymentsAndAThousandRupees() {
        wholeMonths("2026-11");
        pay(gifts, "600", "2026-11-05");
        pay(gifts, "400", "2026-11-06");
        Transaction big = pay(gifts, "1000", "2026-11-07");
        assertThat(page().headline()).startsWith("You spent");
        big.setAmount(rs("999"));
        rows.get(0).setAmount(rs("100"));
        assertThat(page().headline()).startsWith("You spent");
        big.setAmount(rs("1000"));
        assertThat(page().headline()).startsWith("One payment of ₹1,000");
        rows.remove(0);
        assertThat(page().headline()).startsWith("You spent");
    }

    @Test
    void whatStoodOut_mostOftenCashAndTheLargest() {
        wholeMonths("2026-11");
        UUID mart = shop("Fresh Mart"), friend = shop("RAHUL SAMPLE");
        for (int i = 0; i < 5; i++) payShop(food, mart, "300", "2026-11-0" + (i + 1));
        for (int i = 0; i < 8; i++) payShop(gifts, friend, "250", "2026-11-1" + i).setCounterpartyType(CounterpartyType.PERSON);
        pay(fuel, "2000", "2026-11-12").setDescription("ATM WDL SAMPLE");
        payShop(category("Rent"), shop("Sample Homes"), "9000", "2026-11-02");
        assertThat(page().stoodOut()).containsExactly(
                "You paid Fresh Mart most often: 5 payments, ₹1,500 in all.",
                "You took out ₹2,000 in cash, in 1 withdrawal. Your statement cannot show what it paid for.",
                "Your largest payment was ₹9,000 to Sample Homes on 2 November.");
        rows.remove(0);
        assertThat(page().stoodOut()).noneMatch(s -> s.contains("most often"));
    }

    @Test
    void whatStoodOutIsOnlyForTheFirstMonth() {
        twoMonths("1000", "9000");
        assertThat(page().stoodOut()).isEmpty();
    }

    // ---- money came back

    @Test
    void refundsThatArrivedThisMonth() {
        wholeMonths("2026-10", "2026-11");
        UUID books = shop("Book Nook");
        Transaction full = payShop(gifts, books, "1150", "2026-11-04");
        refund(full, "1150", "2026-11-09");
        Transaction part = payShop(food, shop("Shoe Sample"), "500", "2026-10-20");
        refund(part, "300", "2026-11-12");
        refund(payShop(food, books, "99", "2026-11-02"), "99", "2026-11-03");
        assertThat(page().moneyBack()).extracting(InsightsPageDto.InsightsMoneyBack::headline,
                        InsightsPageDto.InsightsMoneyBack::dates, InsightsPageDto.InsightsMoneyBack::effect)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple("₹1,150 came back from Book Nook.", "Paid 4 Nov, refunded 9 Nov.",
                                "It is left out of your November spending."),
                        org.assertj.core.groups.Tuple.tuple("₹300 of ₹500 came back from Shoe Sample.", "Paid 20 Oct, refunded 12 Nov.",
                                "It is taken off your October spending."));
    }

    @Test
    void aRefundThatArrivesInAnotherMonthIsNotShown_andTwoPartsOfOneOrderAreOneRow() {
        wholeMonths("2026-11");
        Transaction order = payShop(gifts, shop("Book Nook"), "1000", "2026-11-04");
        refund(order, "400", "2026-11-09");
        refund(order, "600", "2026-11-15");
        refund(payShop(gifts, shop("Later Store"), "800", "2026-11-04"), "800", "2026-12-02");
        var back = page().moneyBack();
        assertThat(back).hasSize(1);
        assertThat(back.get(0).headline()).isEqualTo("₹1,000 came back from Book Nook.");
        assertThat(back.get(0).dates()).isEqualTo("Paid 4 Nov, refunded 15 Nov.");
    }

    // ---- questions

    @Test
    void severalMonthsQuestions_onlyWithAnAnswer() {
        twoMonths("1000", "4000");
        pay(fuel, "3000", "2026-10-06");
        pay(gifts, "800", "2026-11-06");
        assertThat(page().questions()).extracting(InsightsPageDto.InsightsAnswer::question)
                .containsExactly("Why was Food higher?", "What went down?", "What was new?");
        assertThat(page().questions().get(1).answer()).isEqualTo("Fuel was down ₹3,000 from October.");
        assertThat(page().questions().get(2).answer()).isEqualTo("Gifts, ₹800. You had no payments there in October.");
        rows.clear();
        twoMonths("1000", "1000");
        assertThat(page().questions()).isEmpty();
    }

    @Test
    void firstMonthQuestions_andTheSameForAnUnfinishedMonth() {
        wholeMonths("2026-11");
        UUID mart = shop("Fresh Mart");
        for (int i = 0; i < 5; i++) payShop(food, mart, "300", "2026-11-0" + (i + 1));
        refund(pay(gifts, "500", "2026-11-03"), "500", "2026-11-08");
        assertThat(page().questions()).extracting(InsightsPageDto.InsightsAnswer::question)
                .containsExactly("Where did the most go?", "Who did I pay most often?", "What came back?");
        assertThat(page().questions().get(0).answer()).isEqualTo("All ₹1,500 went to Food.");
        wholeMonths("2026-10");
        whole.remove(NOV);
        pay(food, "100", "2026-10-05");
        assertThat(page().state()).isEqualTo(State.UNFINISHED);
        assertThat(page().questions()).hasSize(3);
    }

    // ---- the facts AI may reword an answer from

    @Test
    void theAnswersOnThePageAreTheOnesWithFacts() {
        twoMonths("1000", "4000");
        pay(fuel, "3000", "2026-10-06");
        pay(gifts, "800", "2026-11-06");
        assertThat(page().questions()).isEqualTo(InsightsPageMath.answers(input()).stream()
                .map(a -> new InsightsPageDto.InsightsAnswer(a.id().name(), a.question(), a.answer())).toList());
        assertThat(page().questions()).extracting(InsightsPageDto.InsightsAnswer::id).containsExactly("HIGHER", "LOWER", "NEW");
        assertThat(page().aiAnswers()).isFalse();
    }

    @Test
    void whyHigher_hasTheFiguresOfItsReason_andTheTopPayeeAsAPlaceholder() {
        wholeMonths("2026-10", "2026-11");
        UUID mart = shop("Fresh Mart");
        for (int i = 1; i <= 4; i++) payShop(food, mart, "300", "2026-10-0" + i);
        for (int i = 1; i <= 9; i++) payShop(food, mart, "310", "2026-11-0" + i);
        var a = answer(InsightsQuestion.HIGHER);
        assertThat(a.answer()).isEqualTo("Food was up ₹1,590 from October. More often, not more expensive. 9 payments, 4 in October. "
                + "Each was about ₹310, up from ₹300. The biggest rise was Fresh Mart, up ₹1,590.");
        assertThat(shown(a)).containsExactlyEntriesOf(new java.util.LinkedHashMap<>(Map.of()) {{
            put("Food.change", "₹1,590");
            put("Food.payments", "9 payments");
            put("Food.payments_before", "4 payments in October");
            put("Food.each", "₹310");
            put("Food.each_before", "₹300 in October");
            put("payee_1.change", "₹1,590");
        }});
        assertThat(a.facts().subject("earlier").displayName()).isEqualTo("October");
        // Both names are the customer's own data: a category they made, and a shop.
        assertThat(a.facts().modelJson()).doesNotContain("Fresh Mart").doesNotContain("Food")
                .contains("[payee-1]").contains("[category-").contains("\"direction\":\"UP\"");
    }

    /** Over many months of payments: AI is told the reason the page gives, and what the prompt shows it passes its check. */
    @Test
    void whyHigher_aiIsToldTheSameReason_andItsExampleAlwaysPasses() {
        Map<String, InsightAnswerFacts.Rise> said = Map.of("One large payment made", InsightAnswerFacts.Rise.ONE_LARGE,
                "More often, not", InsightAnswerFacts.Rise.MORE_OFTEN, "More expensive, not", InsightAnswerFacts.Rise.LARGER,
                "More payments, and each", InsightAnswerFacts.Rise.BOTH);
        Map<InsightAnswerFacts.Rise, Integer> seen = new java.util.EnumMap<>(InsightAnswerFacts.Rise.class);
        java.util.Random random = new java.util.Random(7);
        UUID mart = shop("Fresh Mart");
        for (int run = 0; run < 600; run++) {
            rows.clear();
            whole.clear();
            int earlier = 1 + run % 3, usual = 1 + random.nextInt(12), price = 100 + random.nextInt(900);
            for (int back = earlier; back >= 0; back--) {
                String m = YearMonth.of(2026, 11).minusMonths(back).toString();
                wholeMonths(m);
                int count = back > 0 ? Math.max(1, usual + random.nextInt(3) - 1) : 1 + random.nextInt(2 * usual + 2);
                int each = back > 0 ? price : price * (60 + random.nextInt(160)) / 100;
                for (int k = 0; k < count; k++) payShop(food, mart, "" + (each + random.nextInt(9)), m + "-1" + k % 10);
                if (back == 0 && run % 5 == 0) payShop(food, mart, "" + price * 12, m + "-04");
            }
            var found = InsightsPageMath.answers(input()).stream().filter(a -> a.id() == InsightsQuestion.HIGHER).findFirst();
            if (found.isEmpty()) continue;
            AiInsightFacts.FactSheet sheet = found.get().facts();
            InsightAnswerFacts.Rise rise = InsightAnswerFacts.rise(sheet);
            InsightAnswerFacts.Rise expected = said.entrySet().stream().filter(e -> found.get().answer().contains(e.getKey()))
                    .map(Map.Entry::getValue).findFirst().orElse(InsightAnswerFacts.Rise.NOT_CLEAR);
            assertThat(rise).as(found.get().answer()).isEqualTo(expected);
            seen.merge(rise, 1, Integer::sum);

            String category = sheet.subjects().get(2).id(), prompt = AiInsightGenerator.answerPrompt(InsightsQuestion.HIGHER, sheet);
            var quoted = java.util.regex.Pattern.compile("\"([^\"]+)\"").matcher(prompt.substring(prompt.indexOf("For example: \"{food}")));
            List<AiInsightTemplate.Sentence> sentences = new ArrayList<>();
            while (quoted.find()) sentences.add(new AiInsightTemplate.Sentence("OBSERVATION", quoted.group(1).replace("{food", "{" + category)));
            AiInsightTemplate example = new AiInsightTemplate(sentences, null);
            assertThat(AiInsightAnswerChecker.check(example, sheet, InsightsQuestion.HIGHER))
                    .as(found.get().answer() + " / " + AiInsightRenderer.render(example, sheet)).isEqualTo(AiInsightReason.OK);
        }
        assertThat(seen).as("every reason came up: " + seen).hasSize(5);
    }

    @Test
    void whyHigher_againstAnAverage_saysSo_andOneLargePaymentIsAFact() {
        wholeMonths("2026-08", "2026-09", "2026-10", "2026-11");
        for (String m : List.of("2026-08", "2026-09", "2026-10")) {
            pay(food, "300", m + "-03");
            pay(food, "300", m + "-09");
        }
        pay(food, "300", "2026-10-20");
        pay(food, "300", "2026-11-02");
        pay(food, "6000", "2026-11-04");
        var a = answer(InsightsQuestion.HIGHER);
        assertThat(a.answer()).contains("One large payment made the difference. 2 payments, average 2.3.");
        assertThat(shown(a)).containsEntry("Food.largest", "₹6,000")
                .containsEntry("Food.payments_before", "an average of 2.3 payments a month")
                .containsEntry("Food.each_before", "₹300 before");
        assertThat(a.facts().subject("earlier").displayName()).isEqualTo("your 3-month average");
    }

    @Test
    void whyHigher_withoutAClearReason_hasOnlyTheChange() {
        wholeMonths("2026-10", "2026-11");
        for (int i = 1; i <= 10; i++) pay(food, "1000", "2026-10-" + (i + 10));
        for (int i = 1; i <= 11; i++) pay(food, "1050", "2026-11-" + (i + 10));
        var a = answer(InsightsQuestion.HIGHER);
        assertThat(a.answer()).isEqualTo("Food was up ₹1,550 from October.");
        assertThat(shown(a)).containsOnlyKeys("Food.change");
    }

    @Test
    void whatWentDown_andWhatWasNew_haveOneFigureForEachCategory() {
        wholeMonths("2026-09", "2026-10", "2026-11");
        for (String m : List.of("2026-09", "2026-10")) {
            pay(food, "5000", m + "-03");
            pay(fuel, "4000", m + "-03");
        }
        pay(food, "2000", "2026-11-03");
        pay(gifts, "800", "2026-11-03");
        var down = answer(InsightsQuestion.LOWER);
        assertThat(shown(down).values()).containsExactly("₹4,000", "₹3,000");
        assertThat(down.facts().facts()).allSatisfy(f -> assertThat(f.value()).isNegative());
        assertThat(down.facts().modelJson()).contains("\"direction\":\"DOWN\"");
        var fresh = answer(InsightsQuestion.NEW);
        assertThat(shown(fresh).values()).containsExactly("₹800");
        assertThat(fresh.facts().subject("earlier").displayName()).isEqualTo("September or October");
    }

    @Test
    void firstMonthAnswers_keepPayeesOutOfWhatIsSent_evenWithNoNameAtAll() {
        wholeMonths("2026-11");
        UUID mart = shop("Fresh Mart");
        for (int i = 0; i < 5; i++) payShop(food, mart, "300", "2026-11-0" + (i + 1));
        refund(payShop(gifts, shop("Book {Nook}"), "2000", "2026-11-03"), "500", "2026-11-08");
        refund(pay(gifts, "400", "2026-11-03"), "400", "2026-11-09");
        assertThat(shown(answer(InsightsQuestion.MOST_GO)))
                .containsEntry("month.total", "₹3,000").hasSize(3);
        var often = answer(InsightsQuestion.MOST_OFTEN);
        assertThat(often.answer()).isEqualTo("You paid Fresh Mart most often: 5 payments, ₹1,500 in all.");
        assertThat(shown(often).values()).containsExactly("5 payments", "₹1,500");
        var back = answer(InsightsQuestion.MONEY_BACK);
        assertThat(shown(back)).containsOnly(Map.entry("payee_1.came_back", "₹500"), Map.entry("payee_1.paid", "₹2,000"),
                Map.entry("payee_2.came_back", "₹400"));
        assertThat(back.facts().subject("payee_2").displayName()).isEqualTo("a purchase");
        for (var a : InsightsPageMath.answers(input())) {
            assertThat(a.facts().modelJson()).doesNotContain("Mart", "Nook", "Food", "Gifts");
        }
    }

    @Test
    void aBuiltInCategoryIsSentByName_andTwoWithOneNameKeepTheirOwnFigures() {
        categories.get(food).setSystem(true);
        UUID food2 = category("Food");
        categories.get(food2).setSystem(true);
        wholeMonths("2026-10", "2026-11");
        pay(fuel, "9000", "2026-10-01");
        pay(food, "3000", "2026-10-01");
        pay(food2, "2000", "2026-10-01");
        pay(gifts, "100", "2026-11-01");
        pay(null, "100", "2026-11-01");
        var down = answer(InsightsQuestion.LOWER);
        assertThat(shown(down)).containsEntry("food.change", "₹3,000").containsEntry("food_2.change", "₹2,000");
        assertThat(down.facts().modelJson()).contains("\"name\":\"Food\"");
    }

    @Test
    void aMonthALongTimeAgoIsNamedWithItsYear() {
        wholeMonths("2025-10", "2026-11");
        pay(food, "1000", "2025-10-05");
        pay(food, "9000", "2026-11-05");
        assertThat(page().headline()).isEqualTo("You spent ₹8,000 more in November than in October 2025.");
        assertThat(answer(InsightsQuestion.HIGHER).facts().subject("earlier").displayName()).isEqualTo("October 2025");
    }

    @Test
    void aFullRefundOfAnEarlierMonthsPurchaseComesOffThatMonth() {
        wholeMonths("2026-11");
        refund(payShop(gifts, shop("Book Nook"), "700", "2026-10-20"), "700", "2026-11-09");
        pay(food, "300", "2026-11-02");
        assertThat(page().moneyBack().get(0).effect()).isEqualTo("It is taken off your October spending.");
    }

    @Test
    void aWithdrawalIsNotAlsoTheLargestPayment() {
        wholeMonths("2026-11");
        pay(fuel, "9000", "2026-11-12").setDescription("ATM WDL SAMPLE");
        pay(food, "100", "2026-11-13");
        assertThat(page().stoodOut()).singleElement().asString().startsWith("You took out ₹9,000 in cash");
    }

    /** Older imports gave a row that names nobody ("UPI/RRN 000111/UPI") a merchant called after its rail. */
    @Test
    void aPayeeTheStatementDoesNotNameIsNeverCalledAShop() {
        wholeMonths("2026-11");
        UUID nobody = shop("UPI payment");
        for (int i = 0; i < 12; i++) upi("100", nobody, CounterpartyType.BUSINESS).setDescription("UPI/RRN 00011" + i + "/UPI");
        assertThat(page().smallPayments().rows()).extracting(InsightsAmountRow::name).containsExactly("Other shops");
        payShop(fuel, nobody, "9000", "2026-11-20").setDescription("UPI/RRN 000222/UPI");
        pay(gifts, "20", "2026-11-21");
        assertThat(page().stoodOut()).contains("Your largest payment was ₹9,000 on 20 November.")
                .noneMatch(s -> s.contains("UPI payment"));
        refund(pay(gifts, "800", "2026-11-03"), "800", "2026-11-09");
        assertThat(page().moneyBack().get(0).headline()).isEqualTo("₹800 came back.");

        wholeMonths("2026-10", "2026-11");
        pay(food, "10", "2026-10-02");
        assertThat(page().comparison().steps()).flatExtracting(InsightsStep::payees)
                .noneMatch(p -> p.toString().contains("UPI payment"));
    }

    // ---- missing statements

    private static StatementCoverageAnalyzer.CoverageGap gap(String from, String to) {
        return new StatementCoverageAnalyzer.CoverageGap(LocalDate.parse(from), LocalDate.parse(to), 0, null);
    }

    private static String missing(StatementCoverageAnalyzer.CoverageGap... gaps) {
        return InsightsPageMath.missingStatements(YearMonth.of(2026, 11), List.of(gaps));
    }

    @Test
    void namesTheDaysOfTheMonthWithNoStatement() {
        assertThat(missing()).isNull();
        assertThat(missing(gap("2026-10-01", "2026-10-31"), gap("2026-12-01", "2026-12-05"))).isNull();
        assertThat(missing(gap("2026-11-10", "2026-11-19"))).isEqualTo("A statement is missing for 10 to 19 November.");
        assertThat(missing(gap("2026-11-10", "2026-11-10"))).isEqualTo("A statement is missing for 10 November.");
        assertThat(missing(gap("2026-10-20", "2026-12-04"))).as("cut to the month")
                .isEqualTo("A statement is missing for 1 to 30 November.");
        assertThat(missing(gap("2026-10-31", "2026-11-01"))).isEqualTo("A statement is missing for 1 November.");
    }

    @Test
    void joinsMissingDaysThatTouch_andNamesTheRestApart() {
        assertThat(missing(gap("2026-11-20", "2026-11-25"), gap("2026-11-03", "2026-11-09")))
                .isEqualTo("Statements are missing for 3 to 9 and 20 to 25 November.");
        assertThat(missing(gap("2026-11-03", "2026-11-09"), gap("2026-11-05", "2026-11-06"), gap("2026-11-10", "2026-11-12")))
                .as("two accounts, overlapping and side by side").isEqualTo("A statement is missing for 3 to 12 November.");
        assertThat(missing(gap("2026-11-01", "2026-11-02"), gap("2026-11-05", "2026-11-06"), gap("2026-11-10", "2026-11-10")))
                .isEqualTo("Statements are missing for 1 to 2, 5 to 6 and 10 November.");
    }
}
