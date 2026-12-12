package com.finora.service;

import com.finora.dto.MoneyFlowDto;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.InflowKind;
import com.finora.entity.PayeeJoin;
import com.finora.entity.Transaction;
import com.finora.entity.Transaction.ReconciliationStatus;
import com.finora.service.MoneyFlowMath.MoneyFlowResult;
import com.finora.util.CounterpartyType;
import com.finora.util.PayeeJoins;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;

import static com.finora.service.MoneyFlowMath.MoneyFlowResult.KEPT_AT_LEAST;
import static com.finora.service.MoneyFlowMath.MoneyFlowResult.OVERSPENT_AT_LEAST;
import static com.finora.service.MoneyFlowMath.MoneyFlowResult.UNSETTLED;
import static org.assertj.core.api.Assertions.assertThat;

class MoneyFlowBuilderTest {

    private static final YearMonth NOVEMBER = YearMonth.of(2026, 11);
    private static final String ASHA = "vpa:asha@examplebank";
    private static final String ASHA_OTHER = "vpa:asha2@examplebank";

    private final Account savings = account(Account.Type.SAVINGS);
    private final Map<UUID, Category> categories = new HashMap<>();
    private final Category groceries = category("Groceries");
    private final Category rent = category("Rent");
    private final Category food = category("Food");
    private final List<Transaction> rows = new ArrayList<>();
    private InflowChoices choices = InflowChoices.NONE;
    private PayeeJoins joins = PayeeJoins.NONE;

    // ---- the figures ----

    @Test
    void categoriesAddUpToExpenses() {
        spent("15200.40", groceries);
        spent("32000.35", rent);
        spent("9640.30", food);
        salary("145000");

        MoneyFlowDto flow = build();

        assertThat(flow.expense()).isEqualByComparingTo("56841.05");
        assertThat(sum(flow)).isEqualByComparingTo(flow.expense());
        assertThat(flow.categories().stream().mapToLong(MoneyFlowDto.Category::shown).sum()).isEqualTo(56841L);
        assertThat(flow.shown().expense()).isEqualTo(56841L);
        assertThat(flow.kept()).isEqualByComparingTo("88158.95");
        assertThat(flow.month()).isEqualTo("2026-11");
        assertThat(flow.result()).isEqualTo(MoneyFlowResult.KEPT);
    }

    @Test
    void theTotalsAreTheOnesReportsGives() {
        spent("15200.40", groceries);
        invested("20000", food);
        salary("145000");
        waiting("8000", ASHA);
        credit("380", "SHOPCO REFUND 1", "vpa:shopco@examplebank", CounterpartyType.BUSINESS, groceries);

        MoneyFlowDto flow = build();
        ReportService.RangeTotals report = ReportService.totalsOf(RefundNetting.reportable(rows), RefundNetting.NONE, context());

        assertThat(flow.income()).isEqualByComparingTo(report.income());
        assertThat(flow.expense()).isEqualByComparingTo(report.expense());
        assertThat(flow.uncounted()).isEqualByComparingTo(report.unresolvedInflow()).isEqualByComparingTo("8000");
        assertThat(flow.uncountedCount()).isEqualTo(report.unresolvedInflowCount()).isEqualTo(1);
        assertThat(flow.uncountedReason()).isEqualTo(report.unresolvedTopReason()).isNotNull();
    }

    @Test
    void investmentsStayOutOfCategoriesAndExpense() {
        spent("1000", groceries);
        invested("20000", food);

        MoneyFlowDto flow = build();

        assertThat(flow.invested()).isEqualByComparingTo("20000");
        assertThat(flow.expense()).isEqualByComparingTo("1000");
        assertThat(names(flow)).containsExactly("Groceries");
    }

    @Test
    void moneyTakenOutOfAnInvestmentIsNotInvested() {
        Transaction redemption = credit("50000", "MUTUAL FUND REDEMPTION", null, CounterpartyType.BUSINESS, null);
        redemption.setReconciliationStatus(ReconciliationStatus.INVESTMENT_TRANSFER);

        MoneyFlowDto flow = build();

        assertThat(flow.invested()).isEqualByComparingTo("0");
        assertThat(flow.result()).isEqualTo(MoneyFlowResult.NOTHING);
    }

    @Test
    void aMonthWithOnlyAnInvestmentIsNotANothingMonth() {
        invested("20000", food);

        assertThat(build().result()).isEqualTo(MoneyFlowResult.INVESTED_ONLY);
    }

    @Test
    void paymentsLessWhatCameBackEqualTheTotal() {
        spent("12000", groceries);
        Transaction purchase = spent("3200", groceries);
        linkedRefund(purchase, "380");

        MoneyFlowDto.Category c = build().categories().get(0);

        assertThat(c.amount()).isEqualByComparingTo("14820");
        assertThat(c.givenBack()).isEqualByComparingTo("380");
        assertThat(c.shown()).isEqualTo(14820L);
        assertThat(c.givenBackShown()).isEqualTo(380L);
        assertThat(c.id()).isEqualTo(groceries.getId());
    }

    @Test
    void anUnlinkedRefundIsGivenBackInItsOwnCategory() {
        spent("3200", groceries);
        credit("380", "SHOPCO REFUND 1", "vpa:shopco@examplebank", CounterpartyType.BUSINESS, groceries);

        MoneyFlowDto.Category c = build().categories().get(0);

        assertThat(c.amount()).isEqualByComparingTo("2820");
        assertThat(c.givenBack()).isEqualByComparingTo("380");
    }

    @Test
    void refundLargerThanItsCategoryDropsTheRow() {
        spent("100", food);
        spent("5000", groceries);
        credit("900", "SHOPCO REFUND 1", "vpa:shopco@examplebank", CounterpartyType.BUSINESS, food);

        MoneyFlowDto flow = build();

        assertThat(names(flow)).containsExactly("Groceries");
        assertThat(flow.expense()).isEqualByComparingTo("5000");
    }

    @Test
    void deletedCategoryJoinsUncategorized() {
        Category deleted = new Category();
        ReflectionTestUtils.setField(deleted, "id", UUID.randomUUID());
        spent("500", deleted);
        spent("250", null);

        MoneyFlowDto flow = build();

        assertThat(names(flow)).containsExactly("Uncategorized");
        assertThat(flow.categories().get(0).id()).isNull();
        assertThat(flow.categories().get(0).amount()).isEqualByComparingTo("750");
        assertThat(flow.expense()).isEqualByComparingTo("750");
    }

    @Test
    @DisplayName("a deleted category's refunds do not cancel spending that never had a category")
    void groupsAreFlooredBeforeTheyJoin() {
        Category deleted = new Category();
        ReflectionTestUtils.setField(deleted, "id", UUID.randomUUID());
        credit("900", "SHOPCO REFUND 1", "vpa:shopco@examplebank", CounterpartyType.BUSINESS, deleted);
        spent("250", null);

        MoneyFlowDto flow = build();

        assertThat(flow.expense()).isEqualByComparingTo("250");
        assertThat(sum(flow)).isEqualByComparingTo("250");
        assertThat(flow.categories().get(0).givenBack()).isEqualByComparingTo("0");
    }

    @Test
    void categoryDeletedAndMadeAgainIsNotMerged() {
        Category oldFood = new Category();
        ReflectionTestUtils.setField(oldFood, "id", UUID.randomUUID());
        oldFood.setName("Food");
        spent("500", oldFood);
        spent("700", food);

        MoneyFlowDto flow = build();

        assertThat(names(flow)).containsExactly("Food", "Uncategorized");
        assertThat(flow.categories().get(0).amount()).isEqualByComparingTo("700");
        assertThat(flow.categories().get(1).amount()).isEqualByComparingTo("500");
    }

    @Test
    void orderIsAmountThenName() {
        spent("500", rent);
        spent("500", food);
        spent("900", groceries);

        assertThat(names(build())).containsExactly("Groceries", "Food", "Rent");
    }

    @Test
    void transfersDuplicatesAndLinkedRefundsAreLeftOut() {
        spent("500", food);
        spent("700", food).setTransfer(true);
        spent("800", food).setIsDuplicateOf(UUID.randomUUID());
        Transaction cardBill = spent("9000", null);

        MoneyFlowDto flow = MoneyFlowBuilder.build(NOVEMBER, RefundNetting.reportable(rows, Set.of(cardBill.getId())),
                RefundNetting.NONE, context(), joins, categories, null);

        assertThat(flow.expense()).isEqualByComparingTo("500");
        assertThat(sum(flow)).isEqualByComparingTo("500");
    }

    @Test
    void anEmptyMonthIsNothing() {
        MoneyFlowDto flow = build();

        assertThat(flow.result()).isEqualTo(MoneyFlowResult.NOTHING);
        assertThat(flow.categories()).isEmpty();
        assertThat(flow.uncountedReason()).isNull();
    }

    // ---- when "at least" is safe ----

    @Test
    void uncountedMoneyFromASenderWithNothingElseReadsAtLeast() {
        salary("100000");
        spent("90000", rent);
        waiting("8000", ASHA);

        assertThat(build().result()).isEqualTo(KEPT_AT_LEAST);
    }

    @Test
    void senderWithWaitingAndCountedMoneyIsUnsettled() {
        credit("50000", "NEFT ACME SALARY", ASHA, CounterpartyType.BUSINESS, null);
        spent("30000", rent);
        waiting("8000", ASHA);

        assertThat(build().result()).isEqualTo(UNSETTLED);
    }

    @Test
    void aJoinedSpellingOfTheSameSenderCountsToo() {
        credit("50000", "NEFT ACME SALARY", ASHA_OTHER, CounterpartyType.BUSINESS, null);
        spent("30000", rent);
        waiting("8000", ASHA);
        assertThat(build().result()).isEqualTo(KEPT_AT_LEAST);

        joins = joined(ASHA_OTHER, ASHA);

        assertThat(build().result()).isEqualTo(UNSETTLED);
    }

    @Test
    void theSameSendersPaymentAnsweredOnItsOwnIsFine() {
        InflowKind income = kind(InflowKind.BuiltIn.INCOME, true);
        choices = new InflowChoices(Map.of(income.getId(), income), Map.of());
        waiting("50000", ASHA).setInflowKindId(income.getId());
        spent("30000", rent);
        waiting("8000", ASHA);

        assertThat(build().result()).isEqualTo(KEPT_AT_LEAST);
    }

    @Test
    @DisplayName("an older answer for one spelling is replaced when the joined sender is answered again")
    void anAnswerForTheWholeSenderCanStillMove() {
        InflowKind income = kind(InflowKind.BuiltIn.INCOME, true);
        choices = new InflowChoices(Map.of(income.getId(), income), Map.of(ASHA_OTHER, income.getId()));
        joins = joined(ASHA_OTHER, ASHA);
        waiting("50000", ASHA_OTHER);
        spent("30000", rent);
        waiting("8000", ASHA);

        assertThat(build().result()).isEqualTo(UNSETTLED);
    }

    @Test
    void aKeyThatNamesNoOnePersonIsIgnored() {
        credit("50000", "NEFT ACME SALARY", "masked:1234@examplebank", CounterpartyType.BUSINESS, null);
        spent("30000", rent);
        waiting("8000", "masked:1234@examplebank");
        waiting("500", null);

        assertThat(build().result()).isEqualTo(KEPT_AT_LEAST);
    }

    /**
     * "At least" is a promise: naming the uncounted money must never leave less kept than the sentence said.
     * Every kind of answer is applied to random months through the real totals.
     */
    @Test
    void noAnswerEverTakesTheMonthOutOfItsRange() {
        Random r = new Random(12);
        Account card = account(Account.Type.CREDIT_CARD);
        Category salaryCat = category("Salary");
        Category repayment = category(FlowTotals.REPAYMENT_CATEGORY);
        Map<UUID, InflowKind> kinds = new HashMap<>();
        for (InflowKind.BuiltIn b : InflowKind.BuiltIn.values()) { InflowKind k = kind(b, b.countsAsIncome()); kinds.put(k.getId(), k); }
        for (boolean counts : new boolean[] {true, false}) { InflowKind k = kind(null, counts); kinds.put(k.getId(), k); }
        List<UUID> kindIds = List.copyOf(kinds.keySet());
        String[] senders = {"vpa:s0@examplebank", "vpa:s1@examplebank", "vpa:s2@examplebank", "vpa:s0b@examplebank", "masked:1@examplebank"};
        joins = joined(senders[3], senders[0]);
        List<Account> accounts = List.of(savings, card);
        int atLeast = 0;

        for (int month = 0; month < 20_000; month++) {
            rows.clear();
            Category[] cats = {groceries, rent, food, null};
            for (int i = r.nextInt(7); i > 0; i--) {
                Transaction t = spent(amount(r), cats[r.nextInt(4)]);
                if (r.nextBoolean()) t.setAccountId(card.getId());
                if (r.nextInt(6) == 0) t.setReconciliationStatus(ReconciliationStatus.INVESTMENT_TRANSFER);
            }
            for (int i = r.nextInt(6); i > 0; i--) {
                String key = senders[r.nextInt(senders.length)];
                Category cat = cats[r.nextInt(4)];
                String v = amount(r);
                switch (r.nextInt(8)) {
                    case 0, 1 -> waiting(v, key).setCategoryId(cat == null ? null : cat.getId());
                    case 2 -> credit(v, "BY CASH 123", null, null, cat);
                    case 3 -> credit(v, "UPI MERCHANTCO 1", key, CounterpartyType.BUSINESS, cat).setAccountId(card.getId());
                    case 4 -> credit(v, "NEFT CLIENTCO PVT LTD", key, CounterpartyType.BUSINESS, cat);
                    case 5 -> credit(v, "SHOPCO REFUND 1", key, CounterpartyType.BUSINESS, cat);
                    case 6 -> credit(v, "MUTUAL FUND REDEMPTION", key, CounterpartyType.BUSINESS, cat);
                    default -> credit(v, "NEFT ACME SALARY", key, CounterpartyType.BUSINESS, cat);
                }
            }
            // Some months already have an answer saved for one spelling of a sender.
            Map<String, UUID> saved = r.nextInt(4) > 0 ? Map.of() : Map.of(senders[r.nextInt(4)], kindIds.get(r.nextInt(kindIds.size())));
            FlowTotals.Context before = FlowTotals.context(accounts, categories.values(), new InflowChoices(kinds, saved));
            MoneyFlowDto flow = MoneyFlowBuilder.build(NOVEMBER, RefundNetting.reportable(rows),
                    RefundNetting.NONE, before, joins, categories, null);
            if (flow.result() != KEPT_AT_LEAST && flow.result() != OVERSPENT_AT_LEAST) continue;
            atLeast++;
            BigDecimal low = flow.kept();
            BigDecimal high = low.add(flow.uncounted());
            List<Transaction> open = rows.stream().filter(t -> FlowTotals.isUnresolvedInflow(t, before)).toList();

            // This payment only.
            for (Transaction t : open) if (r.nextInt(4) > 0) t.setInflowKindId(kindIds.get(r.nextInt(kindIds.size())));
            assertInRange("this payment", kept(rows, RefundNetting.NONE, before), low, high);
            open.forEach(t -> t.setInflowKindId(null));

            // The whole sender, every joined spelling, as InflowKindService.setChoice saves it.
            Map<String, UUID> rules = new HashMap<>(saved);
            for (Transaction t : open) {
                if (!com.finora.util.CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())) continue;
                UUID k = kindIds.get(r.nextInt(kindIds.size()));
                for (String spelling : joins.keysOf(t.getCounterpartyKey())) rules.put(spelling, k);
            }
            assertInRange("whole sender", kept(rows, RefundNetting.NONE,
                    FlowTotals.context(accounts, categories.values(), new InflowChoices(kinds, rules))), low, high);

            // A share of a bill: the credit leaves and the bill falls by at most that much.
            Transaction credit = open.get(r.nextInt(open.size()));
            List<Transaction> bills = rows.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE).toList();
            if (!bills.isEmpty()) {
                Transaction bill = bills.get(r.nextInt(bills.size()));
                List<Transaction> without = rows.stream().filter(t -> t != credit).toList();
                assertInRange("share of a bill", kept(without, RefundNetting.NONE.withShares(
                        Map.of(bill.getId(), credit.getAmount().min(bill.getAmount()))), before), low, high);
            }

            // Filed under a category that itself says what the money was.
            UUID was = credit.getCategoryId();
            for (Category c : List.of(salaryCat, repayment)) {
                credit.setCategoryId(c.getId());
                assertInRange("filed under " + c.getName(), kept(rows, RefundNetting.NONE, before), low, high);
            }
            credit.setCategoryId(was);
        }
        assertThat(atLeast).as("months that read \"at least\", so the checks above ran").isGreaterThan(3_000);
    }

    // ---- helpers ----

    private static void assertInRange(String answer, BigDecimal kept, BigDecimal low, BigDecimal high) {
        assertThat(kept).as(answer).isBetween(low, high);
    }

    private static BigDecimal kept(List<Transaction> rows, RefundNetting refunds, FlowTotals.Context flow) {
        ReportService.RangeTotals t = ReportService.totalsOf(RefundNetting.reportable(rows), refunds, flow);
        return t.income().subtract(t.expense());
    }

    private static String amount(Random r) {
        return BigDecimal.valueOf(1 + r.nextInt(90_000), 2).toPlainString();
    }

    private FlowTotals.Context context() {
        return FlowTotals.context(List.of(savings), categories.values(), choices);
    }

    private MoneyFlowDto build() {
        FlowTotals.Context flow = context();
        List<Transaction> reportable = RefundNetting.reportable(rows);
        return MoneyFlowBuilder.build(NOVEMBER, reportable,
                RefundNetting.from(rows), flow, joins, categories, null);
    }

    private static BigDecimal sum(MoneyFlowDto flow) {
        return flow.categories().stream().map(MoneyFlowDto.Category::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static List<String> names(MoneyFlowDto flow) {
        return flow.categories().stream().map(MoneyFlowDto.Category::name).toList();
    }

    private Transaction row(Transaction.Type type, String amount, Category category) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setAccountId(savings.getId());
        t.setTxnType(type);
        t.setAmount(new BigDecimal(amount));
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setReconciliationStatus(ReconciliationStatus.OK);
        t.setCategoryId(category == null ? null : category.getId());
        rows.add(t);
        return t;
    }

    private Transaction spent(String amount, Category category) {
        Transaction t = row(Transaction.Type.EXPENSE, amount, category);
        t.setDescription("POS SHOPCO");
        t.setCounterpartyType(CounterpartyType.BUSINESS);
        return t;
    }

    private void invested(String amount, Category category) {
        spent(amount, category).setReconciliationStatus(ReconciliationStatus.INVESTMENT_TRANSFER);
    }

    private Transaction credit(String amount, String description, String key, CounterpartyType who, Category category) {
        Transaction t = row(Transaction.Type.INCOME, amount, category);
        t.setDescription(description);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(who);
        return t;
    }

    private void salary(String amount) {
        credit(amount, "NEFT ACME SALARY", "vpa:acme@examplebank", CounterpartyType.BUSINESS, null);
    }

    /** Money from a person, which Fynora does not count as income until the customer says what it was. */
    private Transaction waiting(String amount, String key) {
        return credit(amount, "UPI/1/A PERSON/p@examplebank", key, CounterpartyType.PERSON, null);
    }

    private void linkedRefund(Transaction purchase, String amount) {
        Transaction t = credit(amount, "SHOPCO REFUND", null, CounterpartyType.BUSINESS, null);
        t.setReconciliationStatus(ReconciliationStatus.REFUND);
        t.setRefundOfTransactionId(purchase.getId());
    }

    private static PayeeJoins joined(String payee, String main) {
        return PayeeJoins.of(List.of(new PayeeJoin(UUID.randomUUID(), payee, main, null)));
    }

    private static InflowKind kind(InflowKind.BuiltIn builtIn, boolean countsAsIncome) {
        InflowKind k = new InflowKind();
        ReflectionTestUtils.setField(k, "id", UUID.randomUUID());
        ReflectionTestUtils.setField(k, "builtIn", builtIn);
        ReflectionTestUtils.setField(k, "countsAsIncome", countsAsIncome);
        k.setName("kind");
        return k;
    }

    private static Account account(Account.Type type) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setAccountType(type);
        return a;
    }

    private Category category(String name) {
        Category c = new Category();
        ReflectionTestUtils.setField(c, "id", UUID.randomUUID());
        c.setName(name);
        categories.put(c.getId(), c);
        return c;
    }
}
