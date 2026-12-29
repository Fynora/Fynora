package com.finora.service;

import com.finora.dto.DashboardSummaryDto;
import com.finora.dto.MoneyFlowDto;
import com.finora.dto.MonthReachDto;
import com.finora.dto.NeedsYouActionDto;
import com.finora.dto.ReportDto;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.entity.Transaction.ReconciliationStatus;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.BudgetRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.HealthScoreSnapshotRepository;
import com.finora.repository.InflowKindRepository;
import com.finora.repository.SenderInflowRuleRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AccountCoverageService.PrintedCoverage;
import com.finora.service.AccountCoverageService.PrintedSpan;
import com.finora.service.MoneyFlowMath.MoneyFlowResult;
import com.finora.util.CounterpartyType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** The dashboard, Reports and the trend carry one money flow: the same month says the same thing in all three. */
class MoneyFlowAnswersTest {

    private final UUID userId = UUID.randomUUID();
    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final AccountCoverageService coverage = mock(AccountCoverageService.class);
    private final List<Transaction> ledger = new ArrayList<>();
    private ReportService reports;
    private DashboardService dashboard;
    private Account bank;
    private Category groceries;
    private Category investments;

    @BeforeEach
    void setUp() {
        bank = new Account();
        ReflectionTestUtils.setField(bank, "id", UUID.randomUUID());
        bank.setUserId(userId);
        bank.setName("ICICI Bank");
        bank.setAccountType(Account.Type.SAVINGS);
        bank.setBalance(new BigDecimal("50000.00"));
        bank.setBalanceTypedAt(java.time.Instant.EPOCH);
        when(accounts.findByUserId(userId)).thenReturn(List.of(bank));

        groceries = category("Groceries");
        investments = category("Investments");
        CategoryRepository categories = mock(CategoryRepository.class);
        when(categories.findByUserId(userId)).thenReturn(List.of(groceries, investments));

        when(transactions.findByUserIdAndAccountIdIn(eq(userId), any())).thenAnswer(i -> List.copyOf(ledger));
        when(transactions.findByUserIdAndTxnDateBetweenAndAccountIdIn(eq(userId), any(), any(), any())).thenAnswer(i -> {
            LocalDate from = i.getArgument(1), to = i.getArgument(2);
            return ledger.stream().filter(t -> !t.getTxnDate().isBefore(from) && !t.getTxnDate().isAfter(to)).toList();
        });
        when(transactions.findEarliestTxnDate(eq(userId), any(), any())).thenAnswer(i -> ledger.stream()
                .map(Transaction::getTxnDate).min(LocalDate::compareTo).orElse(null));
        when(transactions.findLatestTxnDate(eq(userId), any(), any())).thenAnswer(i -> ledger.stream()
                .map(Transaction::getTxnDate).max(LocalDate::compareTo).orElse(null));

        when(coverage.gapsForUser(userId)).thenReturn(List.of());
        when(coverage.latestCoverageEnds(userId)).thenReturn(Map.of(bank.getId(), LocalDate.of(2026, 11, 30)));
        when(coverage.printedCoverage(eq(userId), any())).thenReturn(new PrintedCoverage(
                Map.of(bank.getId(), List.of(new PrintedSpan(LocalDate.of(2025, 1, 1), LocalDate.of(2026, 11, 30)))), List.of()));

        User user = new User();
        ReflectionTestUtils.setField(user, "id", userId);
        UserRepository users = mock(UserRepository.class);
        when(users.findById(userId)).thenReturn(Optional.of(user));
        TransactionGraphService graph = mock(TransactionGraphService.class);
        when(graph.ccPaymentFromTransactionIds(any())).thenReturn(Set.of());
        InflowChoiceService choices = new InflowChoiceService(mock(InflowKindRepository.class), mock(SenderInflowRuleRepository.class));
        StatementReachService statementReach = new StatementReachService(coverage, accounts, transactions);
        MoneyFlowService moneyFlow = new MoneyFlowService(new MonthReachService(coverage, accounts, transactions, users,
                Clock.fixed(Instant.parse("2026-12-12T06:00:00Z"), ZoneOffset.UTC)));

        reports = new ReportService(transactions, accounts, categories, graph, choices, coverage, statementReach);
        reports.setMoneyFlow(moneyFlow);
        dashboard = new DashboardService(accounts, transactions, categories, mock(BudgetRepository.class), users,
                mock(StatementImportRepository.class), graph, mock(HealthScoreSnapshotRepository.class), choices, statementReach);
        dashboard.setMoneyFlow(moneyFlow);
    }

    @Test
    void dashboardAndReportSayTheSameThingForTheSameMonth() {
        threeMonths();

        MoneyFlowDto onDashboard = dashboard.summarize(userId).moneyFlow();

        assertThat(onDashboard.month()).isEqualTo("2026-11");
        assertThat(onDashboard.result()).isEqualTo(MoneyFlowResult.KEPT_AT_LEAST);
        assertThat(onDashboard.reach().code()).isEqualTo(MonthReachDto.Code.REACHES_END);
        assertThat(onDashboard.uncounted()).isEqualByComparingTo("4000");
        assertThat(onDashboard).isEqualTo(reports.forMonth(userId, "2026-11").moneyFlow());
    }

    @Test
    void eachTrendMonthMatchesThatMonthsReport() {
        threeMonths();

        List<ReportService.ReportTrendPoint> points = reports.trend(userId, null, 3);

        assertThat(points).extracting(ReportService.ReportTrendPoint::month).containsExactly("2026-09", "2026-10", "2026-11");
        assertThat(points).extracting(ReportService.ReportTrendPoint::result)
                .containsExactly(MoneyFlowResult.KEPT, MoneyFlowResult.OVERSPENT, MoneyFlowResult.KEPT_AT_LEAST);
        for (ReportService.ReportTrendPoint p : points) {
            ReportDto report = reports.forMonth(userId, p.month());
            MoneyFlowDto flow = report.moneyFlow();
            assertThat(p.result()).as(p.month()).isEqualTo(flow.result());
            assertThat(p.reach()).as(p.month()).isEqualTo(flow.reach().code());
            assertThat(p.shown()).as(p.month()).isEqualTo(flow.shown());
            assertThat(p.uncounted()).as(p.month()).isEqualByComparingTo(flow.uncounted());
            assertThat(p.invested()).as(p.month()).isEqualByComparingTo(flow.invested());
            assertThat(p.income()).as(p.month()).isEqualByComparingTo(report.income());
            assertThat(p.expense()).as(p.month()).isEqualByComparingTo(report.expense());
            assertThat(p.complete()).as(p.month()).isEqualTo(report.complete());
        }
    }

    @Test
    void trendStillStopsAtTwelveMonths_andReadsWhatDoesNotChangeOnce() {
        for (int m = 0; m < 14; m++) row(LocalDate.of(2026, 11, 30).minusMonths(m), "100.00", groceries, ReconciliationStatus.OK);

        assertThat(reports.trend(userId, null, 99)).hasSize(12);
        verify(transactions, times(12)).findByUserIdAndTxnDateBetweenAndAccountIdIn(eq(userId), any(), any(), any());
        verify(transactions, times(1)).findByUserIdAndReconciliationStatusInAndAccountIdIn(eq(userId), any(), any());
        verify(coverage, times(1)).printedCoverage(eq(userId), any());
    }

    @Test
    void aLargerSipIsNotTheReasonExpensesRose() {
        for (int day : List.of(2, 10, 31)) row(LocalDate.of(2026, 10, day), "1000.00", groceries, ReconciliationStatus.OK);
        row(LocalDate.of(2026, 10, 5), "5000.00", investments, ReconciliationStatus.INVESTMENT_TRANSFER);
        row(LocalDate.of(2026, 10, 1), "1000.00", groceries, ReconciliationStatus.OK);
        for (int day : List.of(2, 10, 30)) row(LocalDate.of(2026, 11, day), "2000.00", groceries, ReconciliationStatus.OK);
        row(LocalDate.of(2026, 11, 5), "25000.00", investments, ReconciliationStatus.INVESTMENT_TRANSFER);

        DashboardSummaryDto summary = dashboard.summarize(userId);

        assertThat(summary.expenseDeltaPct()).isEqualTo(50.0);
        assertThat(summary.expenseCategoryMovers()).extracting(DashboardSummaryDto.CategoryMover::category).containsExactly("Groceries");
        // The category list still has it: a SIP is a category people budget for.
        assertThat(summary.spendByCategory()).containsKeys("Groceries", "Investments");
        assertThat(summary.moneyFlow().invested()).isEqualByComparingTo("25000");
    }

    @Test
    void anEarlierMonthSaysWhyExpensesChanged_theWayTheDashboardDid() {
        // October and November are whole months either way, so both pages compare them.
        for (int day : List.of(1, 10, 31)) row(LocalDate.of(2026, 10, day), "1000.00", groceries, ReconciliationStatus.OK);
        row(LocalDate.of(2026, 10, 5), "5000.00", investments, ReconciliationStatus.INVESTMENT_TRANSFER);
        for (int day : List.of(2, 10, 30)) row(LocalDate.of(2026, 11, day), "2000.00", groceries, ReconciliationStatus.OK);
        row(LocalDate.of(2026, 11, 5), "25000.00", investments, ReconciliationStatus.INVESTMENT_TRANSFER);
        row(LocalDate.of(2026, 11, 12), "700.00", null, ReconciliationStatus.OK);

        List<DashboardSummaryDto.CategoryMover> onReport = reports.forMonth(userId, "2026-11").expenseCategoryMovers();

        assertThat(onReport).extracting(DashboardSummaryDto.CategoryMover::category).containsExactly("Groceries", "Uncategorized");
        assertThat(onReport.get(0).currentAmount()).isEqualByComparingTo("6000");
        assertThat(onReport.get(0).priorAmount()).isEqualByComparingTo("3000");
        assertThat(onReport).isEqualTo(dashboard.summarize(userId).expenseCategoryMovers());
    }

    @Test
    void noReasonIsGivenForAMonthThatCannotBeCompared() {
        threeMonths();

        // Nothing before September, and each month has a single expense payment and one of income: too thin to compare with.
        for (String month : List.of("2026-08", "2026-09", "2026-10", "2026-11")) {
            assertThat(reports.forMonth(userId, month).expenseCategoryMovers()).as(month).isEmpty();
        }
        when(accounts.findByUserId(userId)).thenReturn(List.of());
        assertThat(reports.forMonth(userId, "2026-11").expenseCategoryMovers()).isEmpty();
    }

    @Test
    void theNewestMonthGivesNoReasonUntilItIsWhole() {
        for (int day : List.of(1, 10, 31)) row(LocalDate.of(2026, 10, day), "9000.00", groceries, ReconciliationStatus.OK);
        for (int day : List.of(1, 4, 8)) row(LocalDate.of(2026, 11, day), "1000.00", groceries, ReconciliationStatus.OK);

        // Eight days of November against all of October would read as "Groceries 24,000 less".
        DashboardSummaryDto summary = dashboard.summarize(userId);

        assertThat(summary.expenseDeltaPct()).isNotNull();
        assertThat(summary.expenseCategoryMovers()).isEmpty();
        assertThat(reports.forMonth(userId, "2026-11").expenseCategoryMovers()).isEmpty();

        // The rest of the month arrives.
        row(LocalDate.of(2026, 11, 30), "1000.00", groceries, ReconciliationStatus.OK);
        assertThat(dashboard.summarize(userId).expenseCategoryMovers()).hasSize(1)
                .isEqualTo(reports.forMonth(userId, "2026-11").expenseCategoryMovers());
    }

    @Test
    void theNewestMonthGivesNoReasonWhileAStatementIsMissingFromEitherMonth() {
        for (int day : List.of(1, 10, 31)) row(LocalDate.of(2026, 10, day), "9000.00", groceries, ReconciliationStatus.OK);
        for (int day : List.of(1, 10, 30)) row(LocalDate.of(2026, 11, day), "1000.00", groceries, ReconciliationStatus.OK);
        assertThat(dashboard.summarize(userId).expenseCategoryMovers()).hasSize(1);

        for (YearMonth holed : List.of(YearMonth.of(2026, 10), YearMonth.of(2026, 11))) {
            when(coverage.gapsForUser(userId)).thenReturn(List.of(
                    new AccountCoverageService.DateRange(holed.atDay(12), holed.atDay(20))));
            assertThat(dashboard.summarize(userId).expenseCategoryMovers()).as("hole in " + holed).isEmpty();
            assertThat(reports.forMonth(userId, "2026-11").expenseCategoryMovers()).as("hole in " + holed).isEmpty();
        }

        // No hole, but the account's own statements stop on the 11th.
        when(coverage.gapsForUser(userId)).thenReturn(List.of());
        when(coverage.latestCoverageEnds(userId)).thenReturn(Map.of(bank.getId(), LocalDate.of(2026, 11, 11)));
        when(transactions.findAccountIdsWithTransactionsBetween(eq(userId), any(), any(), any())).thenReturn(List.of(bank.getId()));
        assertThat(dashboard.summarize(userId).expenseCategoryMovers()).isEmpty();
        assertThat(reports.forMonth(userId, "2026-11").expenseCategoryMovers()).isEmpty();
    }

    @Test
    void changesOfTheSameSizeKeepOneOrder() {
        Map<String, BigDecimal> before = Map.of("Fuel", new BigDecimal("100"), "Dining", new BigDecimal("300"));
        Map<String, BigDecimal> now = Map.of("Fuel", new BigDecimal("300"), "Dining", new BigDecimal("100"), "Bills", new BigDecimal("200"));

        assertThat(CategoryMovers.between(now, before)).extracting(DashboardSummaryDto.CategoryMover::category)
                .containsExactly("Bills", "Dining", "Fuel");
    }

    @Test
    void whatNeedsYouIsAddedBesideTheOldNotifications_whichStayAsTheyWere() {
        threeMonths();
        bank.setBalance(new BigDecimal("150.00"));
        ledger.get(1).setNeedsCategoryReview(true);
        ledger.get(3).setNeedsCategoryReview(true);
        ledger.get(3).setReconciliationStatus(ReconciliationStatus.DUPLICATE);

        DashboardSummaryDto summary = dashboard.summarize(userId);

        assertThat(summary.notifications()).containsExactly(
                "ICICI Bank balance of 150.00 is below your low-balance threshold of 2000.");
        assertThat(summary.actions()).containsExactly(
                new NeedsYouActionDto(NeedsYouActionDto.Kind.LOW_BALANCE, 1, "ICICI Bank", null, new BigDecimal("150.00"), bank.getId()),
                // The duplicate also waits for a category, and the review screen leaves it out.
                new NeedsYouActionDto(NeedsYouActionDto.Kind.PAYMENTS_TO_SORT, 1, null, null, null, null),
                new NeedsYouActionDto(NeedsYouActionDto.Kind.DUPLICATES, 1, null, null, null, null));
    }

    @Test
    void noTransactionsGivesNoMoneyFlow() {
        DashboardSummaryDto summary = dashboard.summarize(userId);

        assertThat(summary.reportingMonth()).isNull();
        assertThat(summary.moneyFlow()).isNull();
        assertThat(reports.trend(userId, null, 6)).isEmpty();
    }

    @Test
    void aMonthWithNoPaymentsSaysNothingMoved() {
        threeMonths();

        MoneyFlowDto august = reports.forMonth(userId, "2026-08").moneyFlow();

        assertThat(august.result()).isEqualTo(MoneyFlowResult.NOTHING);
        assertThat(august.categories()).isEmpty();
    }

    @Test
    void aCustomerWithNoAccountsLeftStillGetsAnAnswer() {
        when(accounts.findByUserId(userId)).thenReturn(List.of());

        MoneyFlowDto flow = reports.forMonth(userId, "2026-11").moneyFlow();

        assertThat(flow.result()).isEqualTo(MoneyFlowResult.NOTHING);
        assertThat(flow.reach().trackedAccounts()).isZero();
        assertThat(dashboard.summarize(userId).moneyFlow()).isNull();
    }

    // ---- helpers ----

    /** September kept money, October was overspent, November has Rs 4,000 from a person nobody has explained. */
    private void threeMonths() {
        income(LocalDate.of(2026, 9, 1), "50000.00");
        row(LocalDate.of(2026, 9, 12), "20000.00", groceries, ReconciliationStatus.OK);
        income(LocalDate.of(2026, 10, 1), "50000.00");
        row(LocalDate.of(2026, 10, 12), "60000.49", groceries, ReconciliationStatus.OK);
        income(LocalDate.of(2026, 11, 1), "50000.00");
        row(LocalDate.of(2026, 11, 12), "20000.50", groceries, ReconciliationStatus.OK);
        row(LocalDate.of(2026, 11, 14), "5000.00", investments, ReconciliationStatus.INVESTMENT_TRANSFER);
        Transaction fromPerson = row(LocalDate.of(2026, 11, 20), "4000.00", null, ReconciliationStatus.OK);
        fromPerson.setTxnType(Transaction.Type.INCOME);
        fromPerson.setDescription("UPI/1/A PERSON/p@examplebank");
        fromPerson.setCounterpartyKey("vpa:p@examplebank");
        fromPerson.setCounterpartyType(CounterpartyType.PERSON);
    }

    private void income(LocalDate date, String amount) {
        Transaction t = row(date, amount, null, ReconciliationStatus.OK);
        t.setTxnType(Transaction.Type.INCOME);
        t.setDescription("SALARY CREDIT");
    }

    private Transaction row(LocalDate date, String amount, Category category, ReconciliationStatus status) {
        Transaction t = new Transaction();
        ReflectionTestUtils.setField(t, "id", UUID.randomUUID());
        t.setUserId(userId);
        t.setAccountId(bank.getId());
        t.setAmount(new BigDecimal(amount));
        t.setTxnType(Transaction.Type.EXPENSE);
        // From a statement: a credit the customer typed in themselves is income on their word.
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setTxnDate(date);
        t.setReconciliationStatus(status);
        if (category != null) t.setCategoryId(category.getId());
        ledger.add(t);
        return t;
    }

    private Category category(String name) {
        Category c = new Category();
        ReflectionTestUtils.setField(c, "id", UUID.randomUUID());
        c.setUserId(userId);
        c.setName(name);
        return c;
    }
}
