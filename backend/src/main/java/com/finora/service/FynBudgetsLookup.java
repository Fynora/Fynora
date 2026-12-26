package com.finora.service;

import com.finora.budgets.BudgetDto;
import com.finora.budgets.BudgetService;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/** "Am I over any budget?": the figures the Budgets page shows ({@link BudgetService#listForUser}). */
@Service
public class FynBudgetsLookup {

    private final BudgetService budgetService;
    private final FynCoverageReader coverageReader;

    public FynBudgetsLookup(BudgetService budgetService, FynCoverageReader coverageReader) {
        this.budgetService = budgetService;
        this.coverageReader = coverageReader;
    }

    @Transactional(readOnly = true)
    public FynLookupResult answer(UUID userId) {
        List<BudgetDto> budgets = budgetService.listForUser(userId);
        if (budgets.isEmpty()) return new FynLookupResult(true, "You haven't set up any budgets yet.", null);

        LocalDate today = coverageReader.today(userId);
        YearMonth month = YearMonth.from(today);
        String period = FynDates.months(month, month);
        FynCoverage held = coverageReader.forMonths(userId, month, month, true);
        FynCoverage coverage = new FynCoverage(held.status(), held.note(), budgets.get(0).spendRecordedThrough(),
                held.offerStatement());

        long over = budgets.stream().filter(b -> left(b).signum() < 0).count();
        boolean nothingRecorded = held.status() == FynCoverage.CoverageStatus.NO_STATEMENT
                && budgets.stream().allMatch(b -> b.spentThisMonth().signum() == 0);
        String sentence;
        if (nothingRecorded) {
            // "No budget is over" would be true and misleading: nothing from this month is in yet.
            sentence = held.note();
        } else if (over == 0) {
            sentence = "No budget is over its limit so far in " + period + ".";
        } else if (budgets.size() == 1) {
            sentence = "Your " + budgets.get(0).categoryName() + " budget is over its limit in " + period + ".";
        } else {
            sentence = "You are over " + over + " of your " + budgets.size() + " budgets in " + period + ".";
        }

        List<Row> rows = budgets.stream()
                // The fullest first: the one a person asking this wants to see.
                .sorted(Comparator.comparing(FynBudgetsLookup::used, Comparator.reverseOrder())
                        .thenComparing(BudgetDto::categoryName))
                .map(FynBudgetsLookup::row)
                .toList();
        return new FynLookupResult(true, sentence, new FynCard("BUDGETS", "Budgets in " + period, period, Shape.BARS,
                rows, List.of(), null, List.of(), coverage, today));
    }

    /** The same for one category's budget. */
    @Transactional(readOnly = true)
    public FynLookupResult answer(UUID userId, String category) {
        BudgetDto budget = budgetService.listForUser(userId).stream()
                .filter(b -> b.categoryName().equalsIgnoreCase(category)).findFirst().orElse(null);
        if (budget == null) return FynLookupResult.notAnswered("You don't have a budget for " + category + ".");

        LocalDate today = coverageReader.today(userId);
        YearMonth month = YearMonth.from(today);
        String period = FynDates.months(month, month);
        FynCoverage held = coverageReader.forMonths(userId, month, month, true);
        FynCoverage coverage = new FynCoverage(held.status(), held.note(), budget.spendRecordedThrough(), held.offerStatement());
        String name = budget.categoryName();
        boolean nothingRecorded = held.status() == FynCoverage.CoverageStatus.NO_STATEMENT
                && budget.spentThisMonth().signum() == 0;
        String sentence = nothingRecorded ? held.note()
                : FynRupees.of(budget.spentThisMonth()) + " of your " + FynRupees.of(budget.monthlyLimit()) + " " + name
                        + " budget is used in " + period + ": " + detail(left(budget)) + ".";
        return new FynLookupResult(true, sentence, new FynCard("BUDGETS", name + " budget in " + period, period, Shape.BARS,
                List.of(row(budget)), List.of(), null, List.of(), coverage, today));
    }

    private static Row row(BudgetDto b) {
        return new Row(b.categoryName(), b.spentThisMonth(), b.monthlyLimit(), null, detail(left(b)), false);
    }

    private static BigDecimal left(BudgetDto b) {
        return b.monthlyLimit().subtract(b.spentThisMonth());
    }

    private static BigDecimal used(BudgetDto b) {
        return b.monthlyLimit().signum() <= 0 ? BigDecimal.ZERO
                : b.spentThisMonth().divide(b.monthlyLimit(), 6, RoundingMode.HALF_UP);
    }

    /** Never "₹0 over": a few paise past the limit is over, and has to read as over. */
    private static String detail(BigDecimal left) {
        if (left.signum() >= 0) return FynRupees.of(left) + " left";
        BigDecimal over = left.negate();
        return (over.compareTo(BigDecimal.ONE) < 0 ? "Less than ₹1" : FynRupees.of(over)) + " over";
    }
}
