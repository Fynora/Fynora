package com.finora.service;

import com.finora.dto.ReportDto;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.TransactionRepository;
import com.finora.transactions.TransactionSummaryDto;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class ReportService {
    /** People Part 8: the names the user gave people; setter-injected so hand-built instances keep working. */
    private com.finora.people.PersonNames personNames;

    @org.springframework.beans.factory.annotation.Autowired
    public void setPersonNames(com.finora.people.PersonNames personNames) {
        this.personNames = personNames;
    }


    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;
    private final CategoryRepository categoryRepository;
    private final TransactionGraphService transactionGraphService;
    /** Shares and loans reach every figure through this (ReportRowsGuardTest); the default is for
     *  unit tests that build this service by hand, Spring injects the real one. */
    private com.finora.people.ReportRows reportRows;

    @org.springframework.beans.factory.annotation.Autowired
    void setReportRows(com.finora.people.ReportRows reportRows) { this.reportRows = reportRows; }

    /** Built into every FlowTotals.Context here -- the user's inflow kinds (Plan 2). */
    private final InflowChoiceService inflowChoices;

    /** Which months overlap a hole between two imported statements -- see MonthComparisonGate. */
    private final AccountCoverageService accountCoverageService;

    /** Whether an account's statements stop short of a recent month. */
    private final StatementReachService statementReach;

    public ReportService(TransactionRepository transactionRepository, AccountRepository accountRepository,
                          CategoryRepository categoryRepository, TransactionGraphService transactionGraphService,
                         InflowChoiceService inflowChoices, AccountCoverageService accountCoverageService,
                         StatementReachService statementReach) {
        this.inflowChoices = inflowChoices;
        this.accountCoverageService = accountCoverageService;
        this.statementReach = statementReach;
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
        this.categoryRepository = categoryRepository;
        this.transactionGraphService = transactionGraphService;
        this.reportRows = com.finora.people.ReportRows.withoutPeople(transactionGraphService);
    }

    @Transactional(readOnly = true)
    public ReportDto forMonth(UUID userId, String monthStr) {
        YearMonth month = com.finora.util.MonthParam.parse(monthStr);
        LocalDate from = month.atDay(1);
        LocalDate to = month.atEndOfMonth();

        Map<UUID, Category> categoriesById = categoryRepository.findByUserId(userId).stream()
                .collect(Collectors.toMap(Category::getId, c -> c));

        // BH-005. This was a hand-written copy of DashboardService's filter, and both copies were
        // one-sided: the refund's INCOME leg was dropped and the EXPENSE it reverses was left
        // counted in full, so a refunded purchase reported as a pure loss. RefundNetting owns the
        // rule for both readers now -- it drops the income leg AND nets the refund off the
        // purchase, which is the only treatment also correct for a partial refund.
        //
        // The refund legs come from a SEPARATE query, not from the month window. A refund
        // routinely arrives in a later month than its purchase, so the rows that offset this
        // month's expenses are frequently outside the range this month was queried with -- netting
        // against only the in-window ones would leave every cross-month refund uncorrected, which
        // is most of them.
        // Deleted-account leak (see DashboardService.summarize for the original fix): a deleted
        // account's transactions deliberately keep deleted_at unset, so findByUserId-rooted queries
        // alone would keep feeding this report a deleted account's rows forever, not just during
        // StatementImportService's 7-day grace window.
        List<com.finora.entity.Account> accounts = accountRepository.findByUserId(userId);
        List<UUID> liveAccountIds = accounts.stream().map(com.finora.entity.Account::getId).toList();
        FlowTotals.Context flow = inflowChoices.contextFor(userId, accounts, categoriesById.values());
        // One ledger for the whole month: rows, netting and "With people" all read it.
        com.finora.people.ReportRows.ForUser rows = reportRows.forUser(userId);
        RefundNetting refunds = liveAccountIds.isEmpty() ? rows.netting(List.of())
                : rows.netting(transactionRepository.findByUserIdAndReconciliationStatusInAndAccountIdIn(
                        userId, java.util.List.of(Transaction.ReconciliationStatus.REFUND, Transaction.ReconciliationStatus.REVERSAL),
                        liveAccountIds));
        List<Transaction> monthTxns = liveAccountIds.isEmpty() ? List.of()
                : transactionRepository.findByUserIdAndTxnDateBetweenAndAccountIdIn(userId, from, to, liveAccountIds);
        List<Transaction> txns = rows.reportable(monthTxns, com.finora.people.ReportRows.Window.of(from, to));
        // Narrower than `txns` -- see RefundNetting.excludingInvestmentTransfers's own comment.
        // Only the cross-category income/expense totals below use this; `byCategory` keeps reading
        // `txns` so an Investments line still shows up in the report's own category table.
        List<Transaction> txnsForTotals = RefundNetting.excludingInvestmentTransfers(txns);
        // Spend netting: linked refunds against their purchases, unlinked ones in this period.
        RefundNetting spend = refunds.withUnlinkedOffsets(txns, flow);

        // Only flow-classified income: a credit from a person, a card credit, an investment
        // redemption or a loan disbursal is money in, not income. See FlowClassifier.
        BigDecimal income = txnsForTotals.stream().filter(t -> FlowTotals.countsAsIncome(t, flow))
                .map(refunds::reportableAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        // Sum of the categories, each floored -- see RefundNetting.spendTotal.
        BigDecimal expense = spend.spendTotal(txnsForTotals);

        Map<String, BigDecimal> byCategory = spendByCategory(txns, spend, categoriesById);
        List<ReportDto.CategoryAmount> categories = largestFirst(byCategory);

        // Biggest purchases and spend per day read the SAME rows and netting as the category list
        // above (txns filtered by countsAsSpend, amounts through spendAmount), so a row listed here
        // is something the report counted as spend, never a transfer it left out.
        List<Transaction> spendRows = txns.stream().filter(spend::countsAsSpend).toList();
        // People Part 8: a purchase from a person the user renamed is listed under that name.
        Map<String, String> givenNames = com.finora.people.PersonNames.namesOrNone(personNames, userId);
        // A single payment the bank made: never the People ledger's own row (a friend's bill, Part 16).
        List<ReportDto.BiggestSpend> biggestSpends = spendRows.stream()
                .filter(t -> !t.isMadeByLedger())
                .filter(t -> t.getTxnType() == Transaction.Type.EXPENSE && spend.spendAmount(t).signum() > 0)
                // Amount, then the later date, then id: a total order, so a tie cannot reshuffle
                // between two requests.
                .sorted(Comparator.comparing((Transaction t) -> spend.spendAmount(t), Comparator.reverseOrder())
                        .thenComparing(Transaction::getTxnDate, Comparator.reverseOrder())
                        .thenComparing(Transaction::getId, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(MAX_BIGGEST_SPENDS)
                .map(t -> new ReportDto.BiggestSpend(
                        t.getId(), t.getTxnDate(), spendLabel(t, givenNames),
                        categoriesById.containsKey(t.getCategoryId()) ? categoriesById.get(t.getCategoryId()).getName() : "Uncategorized",
                        spend.spendAmount(t)))
                .toList();
        Map<LocalDate, BigDecimal> spendByDay = new TreeMap<>();
        for (Transaction t : spendRows) spendByDay.merge(t.getTxnDate(), spend.spendAmount(t), BigDecimal::add);
        List<ReportDto.DailySpend> dailySpend = spendByDay.entrySet().stream()
                .filter(e -> e.getValue().signum() > 0)
                .map(e -> new ReportDto.DailySpend(e.getKey(), e.getValue()))
                .toList();

        // How it was paid: the same spend rows and netting again, grouped by the method the account
        // type and the statement wording name. An account type of null (not set) is read as a bank
        // account by the classifier.
        Map<UUID, com.finora.entity.Account.Type> accountTypes = new java.util.HashMap<>();
        for (com.finora.entity.Account a : accounts) accountTypes.put(a.getId(), a.getAccountType());
        List<ReportDto.PaymentMethodAmount> paymentMethods = paymentMethodsOf(spendRows, spend, accountTypes);

        Map<String, BigDecimal> incomeByLabel = new java.util.LinkedHashMap<>();
        for (Transaction t : txnsForTotals) {
            if (!FlowTotals.countsAsIncome(t, flow)) continue;
            incomeByLabel.merge(FlowTotals.incomeLabel(t, flow), refunds.reportableAmount(t), BigDecimal::add);
        }
        List<ReportDto.IncomeLine> incomeByKind = incomeByLabel.entrySet().stream()
                .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                .map(e -> new ReportDto.IncomeLine(e.getKey(), e.getValue()))
                .toList();

        BigDecimal unresolvedInflow = FlowTotals.unresolvedInflow(txnsForTotals, flow);

        // Fetched once and shared: the comparison needs these to decide whether it can be trusted,
        // and the month's own `complete` flag is the same question asked about the month itself.
        MonthCoverage coverage = liveAccountIds.isEmpty() ? null : coverageFor(userId, month, liveAccountIds);
        // The month before, read with this month's own accounts, flow choices and refunds.
        YearMonth prior = month.minusMonths(1);
        RangeReader reader = new RangeReader(userId, liveAccountIds, flow, rows, refunds, categoriesById);
        List<Transaction> priorTxns = coverage == null ? List.of() : reportableIn(reader, prior.atDay(1), prior.atEndOfMonth());
        ReportDto.MonthComparison comparison = coverage == null ? null
                : comparisonFor(month, income, expense, unresolvedInflow, txnsForTotals.size(), coverage,
                        totalsOf(priorTxns, refunds, flow));
        List<com.finora.dto.DashboardSummaryDto.CategoryMover> expenseCategoryMovers =
                comparison == null || comparison.expenseDeltaPct() == null ? List.of()
                : CategoryMovers.between(spendByCategory(txnsForTotals, spend, categoriesById),
                        spendByCategory(RefundNetting.excludingInvestmentTransfers(priorTxns),
                                refunds.withUnlinkedOffsets(priorTxns, flow), categoriesById));

        SavingsRate.Reading savings = SavingsRate.of(income, expense, unresolvedInflow);

        return new ReportDto(monthStr, income, expense, categories,
                unresolvedInflow, incomeByKind,
                txnsForTotals.size(), FlowTotals.unresolvedInflowCount(txnsForTotals, flow), comparison,
                coverage == null || coverage.completeFor(month),
                savings.pct(), savings.gateReason(), biggestSpends, dailySpend, paymentMethods,
                whoYouPaid(txns, spend, byCategory, categoriesById),
                unknownPayees == null ? 0 : unknownPayees.forMonth(userId, month).size(),
                rows.withPeople(monthTxns, month, givenNames,
                        keys -> transactionRepository.findByUserIdAndCounterpartyKeyIn(userId, keys)),
                moneyFlow == null ? null
                        : moneyFlow.forMonth(moneyFlow.contextFor(userId), month, txns, refunds, flow, categoriesById),
                expenseCategoryMovers);
    }

    /** The month's money flow, shared with the Dashboard; setter-injected like ReportRows, so unit tests
     *  that build this service by hand need no change. Unset leaves it out. */
    private MoneyFlowService moneyFlow;

    @org.springframework.beans.factory.annotation.Autowired
    void setMoneyFlow(MoneyFlowService moneyFlow) { this.moneyFlow = moneyFlow; }

    /** "Tell us who"'s payees, for the card's count; setter-injected like ReportRows, so unit tests
     *  that build this service by hand need no change. Unset counts none. */
    private com.finora.transactions.UnknownPayees unknownPayees;

    @org.springframework.beans.factory.annotation.Autowired
    public void setUnknownPayees(com.finora.transactions.UnknownPayees unknownPayees) {
        this.unknownPayees = unknownPayees;
    }

    private static final List<com.finora.util.CounterpartyType> WHO_ORDER = List.of(
            com.finora.util.CounterpartyType.PERSON, com.finora.util.CounterpartyType.BUSINESS,
            com.finora.util.CounterpartyType.FINANCIAL_INSTITUTION, com.finora.util.CounterpartyType.GOVERNMENT,
            com.finora.util.CounterpartyType.UNKNOWN);

    /**
     * "Who you paid" (who-is-this design, section 9.1), from the category list's own rows and amounts:
     * each category the list keeps shares its netted amount across counterparty types in proportion
     * to its purchases, so the parts add up to the list's total exactly and none can be negative.
     * A refund carries no reliable "who", so it reduces a category's parts in proportion rather than
     * the type its own narration reads as. Rounded to the paisa, the remainder going to the largest
     * part of that category.
     */
    private static List<ReportDto.WhoAmount> whoYouPaid(List<Transaction> txns, RefundNetting spend,
                                                        Map<String, BigDecimal> byCategory,
                                                        Map<UUID, Category> categoriesById) {
        Map<String, Map<com.finora.util.CounterpartyType, BigDecimal>> purchasesByCategory = new java.util.HashMap<>();
        for (Transaction t : txns) {
            if (!spend.countsAsSpend(t) || t.getTxnType() != Transaction.Type.EXPENSE) continue;
            BigDecimal amount = spend.spendAmount(t);
            if (amount.signum() <= 0) continue;
            String category = categoriesById.containsKey(t.getCategoryId())
                    ? categoriesById.get(t.getCategoryId()).getName() : "Uncategorized";
            purchasesByCategory.computeIfAbsent(category, k -> new java.util.EnumMap<>(com.finora.util.CounterpartyType.class))
                    .merge(t.getCounterpartyType(), amount, BigDecimal::add);
        }
        Map<com.finora.util.CounterpartyType, BigDecimal> totals = new java.util.EnumMap<>(com.finora.util.CounterpartyType.class);
        byCategory.forEach((category, kept) -> {
            Map<com.finora.util.CounterpartyType, BigDecimal> purchases = purchasesByCategory.get(category);
            if (purchases == null || purchases.isEmpty()) {
                totals.merge(com.finora.util.CounterpartyType.UNKNOWN, kept, BigDecimal::add);
                return;
            }
            BigDecimal bought = purchases.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal shared = BigDecimal.ZERO;
            com.finora.util.CounterpartyType largest = null;
            for (var e : purchases.entrySet()) {
                BigDecimal share = kept.multiply(e.getValue()).divide(bought, 2, java.math.RoundingMode.HALF_EVEN);
                totals.merge(e.getKey(), share, BigDecimal::add);
                shared = shared.add(share);
                if (largest == null || e.getValue().compareTo(purchases.get(largest)) > 0) largest = e.getKey();
            }
            BigDecimal remainder = kept.setScale(2, java.math.RoundingMode.HALF_EVEN).subtract(shared);
            if (remainder.signum() != 0) totals.merge(largest, remainder, BigDecimal::add);
        });
        List<ReportDto.WhoAmount> parts = new java.util.ArrayList<>();
        for (com.finora.util.CounterpartyType type : WHO_ORDER) {
            BigDecimal amount = totals.get(type);
            if (amount != null && amount.signum() > 0) parts.add(new ReportDto.WhoAmount(type.name(), amount));
        }
        return parts;
    }

    /**
     * Spending by how it was paid, largest first: the rows' account type and statement wording
     * decide the method ({@link PaymentMethodClassifier}), amounts are refund-netted through
     * {@code spend}, a method whose refunds exceed its purchases is dropped. Shared by the monthly
     * report and the Advanced Reports period so the two split spending the same way.
     */
    static List<ReportDto.PaymentMethodAmount> paymentMethodsOf(List<Transaction> spendRows, RefundNetting spend,
                                                               Map<UUID, com.finora.entity.Account.Type> accountTypes) {
        // How a payment was made: the People ledger's own rows (a friend's bill, Part 16) were not.
        return RefundNetting.withSpendLeft(spendRows.stream()
                        .filter(t -> !t.isMadeByLedger())
                        .collect(Collectors.groupingBy(
                                t -> PaymentMethodClassifier.classify(t, accountTypes.get(t.getAccountId())).name(),
                                Collectors.reducing(BigDecimal.ZERO, spend::spendAmount, BigDecimal::add))))
                .entrySet().stream()
                .filter(e -> e.getValue().signum() > 0)
                .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                .map(e -> new ReportDto.PaymentMethodAmount(e.getKey(), e.getValue()))
                .toList();
    }

    /** How many of the month's largest purchases the report lists. */
    private static final int MAX_BIGGEST_SPENDS = 3;

    /** What a purchase is called on the report: the name the user gave its person, else the merchant,
     *  else the description, never blank. */
    static String spendLabel(Transaction t, Map<String, String> givenNames) {
        String given = t.getCounterpartyKey() == null ? null : givenNames.get(t.getCounterpartyKey());
        if (given != null) return given;
        return spendLabel(t);
    }

    /** What a purchase is called on the report: the merchant, else the description, never blank. */
    static String spendLabel(Transaction t) {
        if (t.getMerchant() != null && !t.getMerchant().isBlank()) return t.getMerchant().trim();
        if (t.getDescription() != null && !t.getDescription().isBlank()) return t.getDescription().trim();
        return "Transaction";
    }

    /** What decides whether a month is a whole month: the span of the user's history, the holes
     *  between statements, and whether an account's data stops short of it. */
    private record MonthCoverage(LocalDate earliest, LocalDate latest,
                                 List<AccountCoverageService.DateRange> gaps, boolean accountBehind) {

        /** False when the month is a partial slice of the user's history, overlaps a missing
         *  statement, or is missing an account's last days -- the same three tests as
         *  {@link ReportTrendPoint#complete}. A user with no history has no month to be partial. */
        boolean completeFor(YearMonth month) {
            if (earliest == null || latest == null) return true;
            return !MonthComparisonGate.isPartialBoundaryMonth(month.toString(), earliest, latest)
                    && !MonthComparisonGate.overlapsGap(month, gaps)
                    && !accountBehind;
        }
    }

    private MonthCoverage coverageFor(UUID userId, YearMonth month, List<UUID> liveAccountIds) {
        LocalDate through = reportRows.latestDate(userId);
        StatementReachService.HistoryEdges edges = statementReach.historyEdges(userId, liveAccountIds,
                transactionRepository.findEarliestTxnDate(userId, liveAccountIds, through),
                transactionRepository.findLatestTxnDate(userId, liveAccountIds, through));
        LocalDate earliest = edges.earliest();
        LocalDate latest = edges.latest();
        boolean behind = latest != null
                && statementReach.behindFor(userId, month, YearMonth.from(latest)).isPresent();
        return new MonthCoverage(earliest, latest, accountCoverageService.gapsForUser(userId), behind);
    }

    /**
     * This month against the calendar month before it. The prior month's figures come from
     * {@link #totalsOf}, the same refund-netted, deleted-account-safe computation {@link #forRange} gives,
     * so the two sides of the comparison are built identically. Whether the comparison is trustworthy is
     * decided by {@link MonthComparisonGate}, the same rule the Dashboard applies -- this method only
     * gathers its inputs and does the arithmetic. Income and net are left out while either month has money
     * not counted yet: counting it could turn "less" into "more".
     */
    private ReportDto.MonthComparison comparisonFor(YearMonth month, BigDecimal income, BigDecimal expense,
                                               BigDecimal unresolvedInflow, int transactionCount, MonthCoverage coverage,
                                               RangeTotals previous) {
        YearMonth prior = month.minusMonths(1);
        String reason = MonthComparisonGate.reason(month, prior, coverage.earliest(), coverage.latest(),
                coverage.gaps(), coverage.accountBehind(),
                transactionCount, previous.transactionCount());
        if (reason != null) {
            return new ReportDto.MonthComparison(prior.toString(), false, reason, null, null, null, null, null);
        }
        boolean allCounted = !MoneyFlowMath.waiting(unresolvedInflow) && previous.allCounted();
        BigDecimal net = income.subtract(expense);
        BigDecimal previousNet = previous.income().subtract(previous.expense());
        return new ReportDto.MonthComparison(prior.toString(), true, null, previous.income(), previous.expense(),
                allCounted ? deltaPct(income, previous.income()) : null, deltaPct(expense, previous.expense()),
                allCounted ? net.subtract(previousNet) : null);
    }

    /** Percent change from {@code prior} to {@code current}, null when the prior is zero (a change
     *  from nothing has no percentage). Same arithmetic as DashboardRangeService's pct. */
    private static Double deltaPct(BigDecimal current, BigDecimal prior) {
        if (prior.signum() == 0) return null;
        return current.subtract(prior).divide(prior.abs(), 6, java.math.RoundingMode.HALF_UP)
                .multiply(BigDecimal.valueOf(100)).doubleValue();
    }

    private static final int TREND_MAX_MONTHS = 12;

    /**
     * Income and expense for each of the last {@code months} calendar months up to {@code anchor}
     * (the newest month with data when null), oldest first. Every point is {@link #forRange}'s
     * computation for that month, so a point equals the totals the report itself shows for the same month.
     *
     * <p>No months before the user's history began, and none after their last transaction: a new
     * account with two months of data gets two points, never fabricated zeros. A month inside the
     * history with no transactions is a real zero, but is marked incomplete when it, or a statement
     * gap, makes that figure a partial picture -- see {@link ReportTrendPoint#complete}.
     */
    @Transactional(readOnly = true)
    public List<ReportTrendPoint> trend(UUID userId, YearMonth anchor, int months) {
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream()
                .map(com.finora.entity.Account::getId).toList();
        if (liveAccountIds.isEmpty()) return List.of();
        StatementReachService.WholeMonths wholeMonths =
                statementReach.wholeMonths(userId, liveAccountIds, reportRows.latestDate(userId));
        LocalDate earliest = wholeMonths.edges().earliest();
        LocalDate latest = wholeMonths.edges().latest();
        if (earliest == null || latest == null) return List.of();

        int window = Math.max(1, Math.min(months, TREND_MAX_MONTHS));
        YearMonth newest = YearMonth.from(latest);
        YearMonth end = anchor == null || anchor.isAfter(newest) ? newest : anchor;
        YearMonth first = YearMonth.from(earliest);
        YearMonth start = end.minusMonths(window - 1L);
        if (start.isBefore(first)) start = first;
        if (start.isAfter(end)) return List.of();

        // Everything but the month's own rows is the same for every point, so it is read once.
        RangeReader reader = readerFor(userId);
        MoneyFlowService.Context flowContext = moneyFlow == null ? null : moneyFlow.contextFor(userId);
        java.util.ArrayList<ReportTrendPoint> points = new java.util.ArrayList<>();
        for (YearMonth m = start; !m.isAfter(end); m = m.plusMonths(1)) {
            List<Transaction> reportable = reportableIn(reader, m.atDay(1), m.atEndOfMonth());
            RangeTotals totals = totalsOf(reportable, reader.refunds(), reader.flow());
            com.finora.dto.MoneyFlowDto monthFlow = flowContext == null ? null
                    : moneyFlow.forMonth(flowContext, m, reportable, reader.refunds(), reader.flow(), reader.categoriesById());
            boolean complete = wholeMonths.isWhole(m);
            points.add(new ReportTrendPoint(m.toString(), totals.income(), totals.expense(),
                    totals.transactionCount(), complete,
                    monthFlow == null ? null : monthFlow.result(),
                    monthFlow == null ? null : monthFlow.reach().code(),
                    monthFlow == null ? null : monthFlow.shown(),
                    monthFlow == null ? null : monthFlow.uncounted(),
                    monthFlow == null ? null : monthFlow.invested()));
        }
        return points;
    }

    /** Named for the report, not just "TrendPoint": Analytics already has a record of that name, and
     *  OpenAPI schemas are keyed by simple name, so a second one silently replaces the first in the
     *  generated spec and the client types.
     *
     *  @param complete false when the month is the ragged edge of the user's imported history (and no
     *                  printed statement covers it to that edge: {@link StatementReachService#historyEdges}),
     *                  shares a day with a missing-statement gap, or is a recent month an account's
     *                  latest statement does not yet reach -- its figures describe only part of the
     *                  month.
     *  @param result    the same answer, reach, whole-rupee figures, uncounted and invested money as that
     *                   month's {@link com.finora.dto.MoneyFlowDto}; null only where none is built */
    public record ReportTrendPoint(String month, BigDecimal income, BigDecimal expense,
                                   int transactionCount, boolean complete,
                                   MoneyFlowMath.MoneyFlowResult result, com.finora.dto.MonthReachDto.Code reach,
                                   MoneyFlowMath.Shown shown, BigDecimal uncounted, BigDecimal invested) {}

    /**
     * Income/expense totals for an arbitrary date range -- the same refund-netted,
     * deleted-account-safe computation {@link #forMonth} uses, just parameterized by an explicit
     * {@code [from, to]} rather than a calendar month's own boundaries. Backs
     * {@code DashboardRangeService}'s range-based KPI cards; deliberately does not also return a
     * category breakdown the way {@link #forMonth} does -- category-level figures stay tied to
     * the single reporting month (see {@code ReportingPeriod}), which this method's callers never
     * asked to change.
     */
    @Transactional(readOnly = true)
    public RangeTotals forRange(UUID userId, LocalDate from, LocalDate to) {
        RangeReader reader = readerFor(userId);
        return totalsOf(reportableIn(reader, from, to), reader.refunds(), reader.flow());
    }

    /** Spending by category: the one rule behind {@link #forMonth}'s category list and
     *  {@link #categorySpendOf}. {@code txns} have been through {@code ReportRows.reportable}. */
    private static Map<String, BigDecimal> spendByCategory(List<Transaction> txns, RefundNetting spend,
                                                           Map<UUID, Category> categoriesById) {
        return RefundNetting.withSpendLeft(txns.stream()
                .filter(spend::countsAsSpend)
                .collect(Collectors.groupingBy(
                        t -> categoryName(t, categoriesById),
                        Collectors.reducing(BigDecimal.ZERO, spend::spendAmount, BigDecimal::add))));
    }

    private static List<ReportDto.CategoryAmount> largestFirst(Map<String, BigDecimal> byCategory) {
        return byCategory.entrySet().stream()
                .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                .map(e -> new ReportDto.CategoryAmount(e.getKey(), e.getValue()))
                .toList();
    }

    /**
     * Spending by category for one statement's own rows (the Fynora statement summary PDF), by the
     * same rule as the Reports page's category list: the same reportable-row filter, refund netting
     * and transfer/flow classification. {@code Window.NONE}: the People ledger's spending is not on
     * any bank statement, so none is added here.
     */
    @Transactional(readOnly = true)
    public List<ReportDto.CategoryAmount> categorySpendOf(UUID userId, java.util.Collection<Transaction> rows) {
        RangeReader reader = readerFor(userId);
        List<Transaction> txns = reader.rows().reportable(rows, com.finora.people.ReportRows.Window.NONE);
        return largestFirst(spendByCategory(txns, reader.refunds().withUnlinkedOffsets(txns, reader.flow()),
                reader.categoriesById()));
    }

    /**
     * Spending by category for each calendar month from {@code from} to {@code to}, oldest first, a month
     * with nothing in it included. Each month's categories, their order and its spending are the ones
     * {@link #forMonth} gives for that month. Worked out month by month, never as one range: a refund that
     * matches no purchase comes off its own month only.
     */
    @Transactional(readOnly = true)
    public List<MonthSpend> spendByMonth(UUID userId, YearMonth from, YearMonth to) {
        RangeReader reader = readerFor(userId);
        Map<String, String> givenNames = com.finora.people.PersonNames.namesOrNone(personNames, userId);
        List<MonthSpend> months = new java.util.ArrayList<>();
        for (YearMonth m = from; !m.isAfter(to); m = m.plusMonths(1)) {
            List<Transaction> txns = reportableIn(reader, m.atDay(1), m.atEndOfMonth());
            RefundNetting spend = reader.refunds().withUnlinkedOffsets(txns, reader.flow());
            Map<String, List<Transaction>> paymentsByCategory = txns.stream()
                    .filter(t -> t.getTxnType() == Transaction.Type.EXPENSE && spend.spendAmount(t).signum() > 0)
                    .collect(Collectors.groupingBy(t -> categoryName(t, reader.categoriesById())));
            List<CategoryLine> categories = largestFirst(spendByCategory(txns, spend, reader.categoriesById())).stream()
                    .map(c -> {
                        List<Transaction> payments = paymentsByCategory.getOrDefault(c.category(), List.of());
                        return new CategoryLine(c.category(), c.amount(), payments.size(), payeesOf(payments, spend, givenNames));
                    })
                    .toList();
            BigDecimal spending = spend.spendTotal(RefundNetting.excludingInvestmentTransfers(txns));
            BigDecimal listed = categories.stream().map(CategoryLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
            months.add(new MonthSpend(m, categories, spending, listed.subtract(spending)));
        }
        return months;
    }

    /** One month's spending. {@code categories} holds investments too, as the Reports category list does, and
     *  {@code spending} leaves them out, as its total does; {@code movedToInvestments} is the difference. */
    public record MonthSpend(YearMonth month, List<CategoryLine> categories, BigDecimal spending,
                             BigDecimal movedToInvestments) {}

    /** {@code payments} counts purchases with something left after their own refunds. A refund that matches no
     *  purchase comes off {@code amount} but off no payee, so the payees can add up to more than it. */
    public record CategoryLine(String category, BigDecimal amount, int payments, List<PayeeLine> payees) {}

    /** Largest first; named as the Reports page names a purchase. */
    public record PayeeLine(String payee, BigDecimal amount, int payments) {}

    /**
     * The totals over some of the user's payments, such as a filtered list: the figures {@link #forRange}
     * gives when {@code rows} are every payment in a range, by the same rules, and the same again for each
     * period inside them. Refunds are read from all of the user's payments, never from {@code rows}: a
     * refund and its purchase can be on different sides of a filter.
     *
     * @param rows             the payments, whichever way the money went
     * @param listed           only payments of this type are in the counts and in what is not counted; null
     *                         for both. Never narrows spending or received, see {@code TransactionSummaryService}
     * @param window           whether the spending the People ledger makes is added, and for which dates
     * @param ledgerCategoryId only ledger spending in this category is added; null for all
     */
    @Transactional(readOnly = true)
    public TransactionSummaryDto summaryOf(UUID userId, List<Transaction> rows, Transaction.Type listed,
                                           com.finora.people.ReportRows.Window window, UUID ledgerCategoryId,
                                           java.util.function.Function<LocalDate, String> periodOf) {
        RangeReader reader = readerFor(userId);
        List<Transaction> reportable = reader.rows().reportable(rows, window).stream()
                .filter(t -> !t.isMadeByLedger() || ledgerCategoryId == null || ledgerCategoryId.equals(t.getCategoryId()))
                .toList();
        List<Transaction> listedRows = rows.stream().filter(t -> listed == null || t.getTxnType() == listed).toList();
        // Being reportable is not being counted: a loan paid out, a card bill received or money the user said
        // was paid back is in the rows and in no figure.
        FlowTotals.Context flow = reader.flow();
        RefundNetting spend = reader.refunds().withUnlinkedOffsets(reportable, flow);
        java.util.Set<UUID> countedOrWaiting = RefundNetting.excludingInvestmentTransfers(reportable).stream()
                .filter(t -> spend.countsAsSpend(t) || FlowTotals.countsAsIncome(t, flow) || FlowTotals.isUnresolvedInflow(t, flow))
                .map(Transaction::getId).collect(Collectors.toSet());
        List<Transaction> listedReportable = RefundNetting.excludingInvestmentTransfers(reportable).stream()
                .filter(t -> listed == null || t.getTxnType() == listed).toList();
        BigDecimal friendBills = reportable.stream().filter(Transaction::isMadeByLedger)
                .map(Transaction::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, List<Transaction>> reportableBy = reportable.stream()
                .collect(Collectors.groupingBy(t -> periodOf.apply(t.getTxnDate())));
        Map<String, List<Transaction>> listedBy = listedRows.stream()
                .collect(Collectors.groupingBy(t -> periodOf.apply(t.getTxnDate())));
        java.util.SortedSet<String> periods = new java.util.TreeSet<>(listedBy.keySet());
        periods.addAll(reportableBy.keySet());
        List<TransactionSummaryDto.Bucket> buckets = new java.util.ArrayList<>();
        for (String period : periods) {
            List<Transaction> inPeriod = reportableBy.getOrDefault(period, List.of());
            List<Transaction> listedInPeriod = listedBy.getOrDefault(period, List.of());
            RangeTotals totals = totalsOf(inPeriod, reader.refunds(), reader.flow());
            if (listedInPeriod.isEmpty() && totals.expense().signum() == 0 && totals.income().signum() == 0) continue;
            buckets.add(new TransactionSummaryDto.Bucket(period, totals.expense(), totals.income(),
                    listedInPeriod.size(), categoryTotals(inPeriod, listedInPeriod, reader)));
        }

        RangeTotals totals = totalsOf(reportable, reader.refunds(), reader.flow());
        return new TransactionSummaryDto(listedRows.size(), totals.expense(), totals.income(),
                categoryTotals(reportable, listedRows, reader), buckets,
                new TransactionSummaryDto.NotCounted(
                        (int) listedRows.stream().filter(t -> !countedOrWaiting.contains(t.getId())).count(),
                        FlowTotals.unresolvedInflow(listedReportable, flow),
                        FlowTotals.unresolvedInflowCount(listedReportable, flow)),
                friendBills);
    }

    /** Every category with a listed payment or something spent, largest spending first; the spending adds
     *  up to {@link #totalsOf}'s expense, which is the sum of the same groups. */
    private static List<TransactionSummaryDto.CategoryTotal> categoryTotals(List<Transaction> reportable,
                                                                            List<Transaction> listed, RangeReader reader) {
        Map<UUID, BigDecimal> spending = reader.refunds().withUnlinkedOffsets(reportable, reader.flow())
                .spendByCategoryId(RefundNetting.excludingInvestmentTransfers(reportable));
        // A plain map, not groupingBy: a payment with no category has a null key.
        Map<UUID, Integer> counts = new java.util.HashMap<>();
        listed.forEach(t -> counts.merge(t.getCategoryId(), 1, Integer::sum));
        java.util.Set<UUID> ids = new java.util.HashSet<>(counts.keySet());
        spending.forEach((id, amount) -> { if (amount.signum() > 0) ids.add(id); });
        return ids.stream()
                .map(id -> new TransactionSummaryDto.CategoryTotal(id, spending.getOrDefault(id, BigDecimal.ZERO),
                        counts.getOrDefault(id, 0)))
                // Then by count and id, so a tie cannot reshuffle between two requests.
                .sorted(Comparator.comparing(TransactionSummaryDto.CategoryTotal::spending, Comparator.reverseOrder())
                        .thenComparing(TransactionSummaryDto.CategoryTotal::count, Comparator.reverseOrder())
                        .thenComparing(TransactionSummaryDto.CategoryTotal::categoryId, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();
    }

    private static List<PayeeLine> payeesOf(List<Transaction> payments, RefundNetting spend, Map<String, String> givenNames) {
        Map<String, List<Transaction>> byPayee = payments.stream()
                .collect(Collectors.groupingBy(t -> spendLabel(t, givenNames)));
        return byPayee.entrySet().stream()
                .map(e -> new PayeeLine(e.getKey(),
                        e.getValue().stream().map(spend::spendAmount).reduce(BigDecimal.ZERO, BigDecimal::add),
                        e.getValue().size()))
                // Amount, then name, so a tie cannot reshuffle between two requests.
                .sorted(Comparator.comparing(PayeeLine::amount, Comparator.reverseOrder()).thenComparing(PayeeLine::payee))
                .toList();
    }

    private static String categoryName(Transaction t, Map<UUID, Category> categoriesById) {
        Category category = categoriesById.get(t.getCategoryId());
        return category == null ? "Uncategorized" : category.getName();
    }

    /**
     * Whether this credit lowers what the user spent in its own month: the month's spending with it is
     * less than without it. Not a question about its wording. Spending goes down category by category and
     * never below zero ({@link RefundNetting#spendTotal}), so a refund in a category with nothing spent
     * that month lowers nothing.
     */
    @Transactional(readOnly = true)
    public boolean lowersSpending(Transaction credit) {
        RangeReader reader = readerFor(credit.getUserId());
        java.time.YearMonth month = java.time.YearMonth.from(credit.getTxnDate());
        List<Transaction> rows = reportableIn(reader, month.atDay(1), month.atEndOfMonth());
        List<Transaction> without = rows.stream().filter(t -> !credit.getId().equals(t.getId())).toList();
        return totalsOf(rows, reader.refunds(), reader.flow()).expense()
                .compareTo(totalsOf(without, reader.refunds(), reader.flow()).expense()) < 0;
    }

    /** What {@link #forRange} needs besides the rows of its range, none of which depends on the range. */
    private RangeReader readerFor(UUID userId) {
        List<com.finora.entity.Account> accounts = accountRepository.findByUserId(userId);
        List<UUID> liveAccountIds = accounts.stream().map(com.finora.entity.Account::getId).toList();
        List<Category> categories = categoryRepository.findByUserId(userId);
        FlowTotals.Context flow = inflowChoices.contextFor(userId, accounts, categories);
        com.finora.people.ReportRows.ForUser rows = reportRows.forUser(userId);
        RefundNetting refunds = liveAccountIds.isEmpty() ? rows.netting(List.of())
                : rows.netting(transactionRepository.findByUserIdAndReconciliationStatusInAndAccountIdIn(
                        userId, List.of(Transaction.ReconciliationStatus.REFUND, Transaction.ReconciliationStatus.REVERSAL),
                        liveAccountIds));
        return new RangeReader(userId, liveAccountIds, flow, rows, refunds,
                categories.stream().collect(Collectors.toMap(Category::getId, c -> c)));
    }

    private record RangeReader(UUID userId, List<UUID> liveAccountIds, FlowTotals.Context flow,
                               com.finora.people.ReportRows.ForUser rows, RefundNetting refunds,
                               Map<UUID, Category> categoriesById) {}

    private List<Transaction> reportableIn(RangeReader reader, LocalDate from, LocalDate to) {
        return reader.rows().reportable(reader.liveAccountIds().isEmpty() ? List.of()
                : transactionRepository.findByUserIdAndTxnDateBetweenAndAccountIdIn(
                        reader.userId(), from, to, reader.liveAccountIds()), com.finora.people.ReportRows.Window.of(from, to));
    }

    /**
     * Income and expense for rows that have already been through {@code ReportRows.reportable}: the
     * one computation behind {@link #forRange}, and behind every period on the Advanced Reports
     * page, so a figure there is the figure Reports and the Dashboard give for the same rows.
     */
    static RangeTotals totalsOf(List<Transaction> reportable, RefundNetting refunds, FlowTotals.Context flow) {
        List<Transaction> txnsForTotals = RefundNetting.excludingInvestmentTransfers(reportable);
        // Spend netting: linked refunds against their purchases, unlinked ones in this period.
        RefundNetting spend = refunds.withUnlinkedOffsets(reportable, flow);

        // Only flow-classified income: a credit from a person, a card credit, an investment
        // redemption or a loan disbursal is money in, not income. See FlowClassifier.
        BigDecimal income = txnsForTotals.stream().filter(t -> FlowTotals.countsAsIncome(t, flow))
                .map(refunds::reportableAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        // Sum of the categories, each floored -- see RefundNetting.spendTotal.
        BigDecimal expense = spend.spendTotal(txnsForTotals);
        FlowClassifier.FlowReason topReason = FlowTotals.unresolvedTopReason(txnsForTotals, flow);
        return new RangeTotals(income, expense, txnsForTotals.size(),
                FlowTotals.unresolvedInflow(txnsForTotals, flow),
                FlowTotals.unresolvedInflowCount(txnsForTotals, flow),
                topReason == null ? null : topReason.name());
    }

    /** The rows forRange counts as unresolved, built the same way, so the review list and the
     *  banner can never disagree. {@code accounts} is the user's live accounts, for display. */
    public record UnresolvedRows(List<Transaction> rows, List<com.finora.entity.Account> accounts) {}

    @Transactional(readOnly = true)
    public UnresolvedRows unresolvedInflows(UUID userId, LocalDate from, LocalDate to) {
        List<com.finora.entity.Account> accounts = accountRepository.findByUserId(userId);
        List<UUID> liveAccountIds = accounts.stream().map(com.finora.entity.Account::getId).toList();
        FlowTotals.Context flow = inflowChoices.contextFor(userId, accounts, categoryRepository.findByUserId(userId));
        List<Transaction> rangeTxns = liveAccountIds.isEmpty() ? List.of()
                : transactionRepository.findByUserIdAndTxnDateBetweenAndAccountIdIn(userId, from, to, liveAccountIds);
        List<Transaction> txnsForTotals = RefundNetting.excludingInvestmentTransfers(reportRows.reportable(userId, rangeTxns, com.finora.people.ReportRows.Window.of(from, to)));
        return new UnresolvedRows(txnsForTotals.stream().filter(t -> FlowTotals.isUnresolvedInflow(t, flow)).toList(), accounts);
    }

    /** @param transactionCount how many (refund-netted, transfer-excluded) transactions the totals
     *                          above were built from -- DashboardRangeService's comparison gating
     *                          needs this to decide whether a period is thin enough that a stray
     *                          row or two could dominate its own delta.
     *  @param unresolvedInflow credits in the range Fynora cannot yet call income (see FlowTotals);
     *                          never part of {@code income}. {@code unresolvedTopReason} is the
     *                          FlowReason name carrying most of it, null when there is none. */
    public record RangeTotals(BigDecimal income, BigDecimal expense, int transactionCount,
                              BigDecimal unresolvedInflow, int unresolvedInflowCount, String unresolvedTopReason) {

        /** Totals with nothing unresolved -- for callers that only have income and expense. */
        public RangeTotals(BigDecimal income, BigDecimal expense, int transactionCount) {
            this(income, expense, transactionCount, BigDecimal.ZERO, 0, null);
        }

        /** Nothing waiting that could still raise the income, so income and net can be compared with another period's. */
        public boolean allCounted() {
            return !MoneyFlowMath.waiting(unresolvedInflow);
        }
    }

    /**
     * Which months have at least one transaction — backs the Reports page's month dropdown.
     *
     * <p>BH-042: this used to load the user's ENTIRE transaction history as JPA entities, map each
     * row to a {@code YearMonth}, and throw away everything but the distinct values. The result is
     * a dozen strings; the query was proportional to the whole ledger, on a page load. Distinct
     * dates come from the database now, and only the month projection happens here.
     *
     * <p>Distinct DATES rather than distinct months, because {@code date_trunc} has no portable
     * JPQL form and pushing a native query down for this would trade one small cost for a
     * dialect lock-in. The row count is bounded by days-with-activity, not by transactions.
     */
    @Transactional(readOnly = true)
    public List<String> availableMonths(UUID userId) {
        // Deleted-account leak: see forMonth() above for why findByUserId-rooted queries alone are
        // wrong here -- a deleted account's transaction dates would otherwise keep populating this
        // dropdown forever.
        List<UUID> liveAccountIds = accountRepository.findByUserId(userId).stream()
                .map(com.finora.entity.Account::getId).toList();
        // A month with only a friend's bill covered (Part 16) has spending, so a report, with no bank row.
        java.util.Set<String> months = new java.util.TreeSet<>(reportRows.monthsWithLedgerSpending(userId));
        if (!liveAccountIds.isEmpty()) {
            transactionRepository.findDistinctTransactionDates(userId, liveAccountIds, reportRows.latestDate(userId))
                    .forEach(date -> months.add(YearMonth.from(date).toString()));
        }
        return List.copyOf(months);
    }

    private static final int INCOME_TREND_MONTHS = 6;

    /**
     * The mobile Insights screen's Income tab trend chart -- one point per calendar month for the
     * last {@value #INCOME_TREND_MONTHS} months of the user's history, the income of {@link #trend}
     * for the same window.
     *
     * <p>It used to take the last {@value #INCOME_TREND_MONTHS} months that had any transaction, so
     * a month inside the history with no rows at all was left out: the chart stepped from August
     * straight to October, where {@link #trend} -- the other chart on the same data -- showed
     * September as a real zero. Built on {@link #trend} now, so the two agree on which months exist.
     * Still no zero-padding before the history begins or after it ends: a new account with 2 months
     * of data gets a 2-point chart, not 4 fabricated zero months before it existed.
     */
    @Transactional(readOnly = true)
    public List<IncomeTrendPoint> incomeTrend(UUID userId) {
        return trend(userId, null, INCOME_TREND_MONTHS).stream()
                .map(p -> new IncomeTrendPoint(p.month(), p.income()))
                .toList();
    }

    public record IncomeTrendPoint(String month, BigDecimal income) {}
}
