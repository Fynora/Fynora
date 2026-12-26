package com.finora.service;

import com.finora.budgets.BudgetDto;
import com.finora.budgets.BudgetService;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCoverage.CoverageStatus;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class FynBudgetsLookupTest {

    private static final YearMonth DECEMBER = YearMonth.of(2026, 12);
    private static final LocalDate THROUGH = LocalDate.of(2026, 12, 8);

    private final UUID userId = UUID.randomUUID();
    private final BudgetService budgets = mock(BudgetService.class);
    private final FynCoverageReader coverage = mock(FynCoverageReader.class);
    private final FynBudgetsLookup lookup = new FynBudgetsLookup(budgets, coverage);

    @BeforeEach
    void setUp() {
        when(coverage.today(userId)).thenReturn(LocalDate.of(2026, 12, 25));
        covered(new FynCoverage(CoverageStatus.NOT_KNOWN, null, null, false));
    }

    @Test
    void namesHowManyAreOver_fullestFirst() {
        has(budget("Groceries", "6000", "5390"), budget("Dining", "2000", "2390"), budget("Travel", "5000", "0"));

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("You are over 1 of your 3 budgets in December 2026.");
        assertThat(result.card().title()).isEqualTo("Budgets in December 2026");
        assertThat(result.card().rows()).extracting(Row::label).containsExactly("Dining", "Groceries", "Travel");
        assertThat(result.card().rows()).extracting(Row::detail).containsExactly("₹390 over", "₹610 left", "₹5,000 left");
        assertThat(result.card().rows().get(1).amount()).isEqualByComparingTo("5390");
        assertThat(result.card().rows().get(1).limit()).isEqualByComparingTo("6000");
        assertThat(result.card().coverage().through()).isEqualTo(THROUGH);
    }

    @Test
    void oneCategorysBudget() {
        has(budget("Groceries", "6000", "5390"), budget("Dining", "2000", "2390"), budget("Travel", "5000", "0"));

        FynLookupResult over = lookup.answer(userId, "dining");
        assertThat(over.answered()).isTrue();
        assertThat(over.sentence()).isEqualTo("₹2,390 of your ₹2,000 Dining budget is used in December 2026: ₹390 over.");
        assertThat(over.card().rows()).extracting(Row::label).containsExactly("Dining");
        assertThat(over.card().title()).isEqualTo("Dining budget in December 2026");
        assertThat(lookup.answer(userId, "Groceries").sentence())
                .isEqualTo("₹5,390 of your ₹6,000 Groceries budget is used in December 2026: ₹610 left.");
    }

    @Test
    void aCategoryWithoutABudget() {
        has(budget("Groceries", "6000", "5390"));

        FynLookupResult none = lookup.answer(userId, "Dining");
        assertThat(none.answered()).isFalse();
        assertThat(none.sentence()).isEqualTo("You don't have a budget for Dining.");
        assertThat(none.card()).isNull();
    }

    @Test
    void oneBudgetWithNothingRecordedSaysThat() {
        covered(new FynCoverage(CoverageStatus.NO_STATEMENT, "We don't have a statement covering December 2026 yet.", null, true));
        has(budget("Groceries", "6000", "0"), budget("Dining", "2000", "0"));

        assertThat(lookup.answer(userId, "Dining").sentence()).isEqualTo("We don't have a statement covering December 2026 yet.");
    }

    @Test
    void exactlyAtTheLimitIsNotOver() {
        has(budget("Groceries", "6000", "6000.00"));

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("No budget is over its limit so far in December 2026.");
        assertThat(result.card().rows().get(0).detail()).isEqualTo("₹0 left");
    }

    @Test
    void aFewPaisePastTheLimitIsOver() {
        has(budget("Groceries", "6000", "6000.01"));

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your Groceries budget is over its limit in December 2026.");
        assertThat(result.card().rows().get(0).detail()).isEqualTo("Less than ₹1 over");
    }

    @Test
    void withNothingFromThisMonthItSaysThat_notThatAllIsWell() {
        covered(new FynCoverage(CoverageStatus.NO_STATEMENT, "We don't have a statement covering December 2026 yet.", null, true));
        has(budget("Groceries", "6000", "0"));

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("We don't have a statement covering December 2026 yet.");
        assertThat(result.card().coverage().offerStatement()).isTrue();
    }

    @Test
    void noBudgets() {
        has();

        assertThat(lookup.answer(userId)).isEqualTo(new FynLookupResult(true, "You haven't set up any budgets yet.", null));
    }

    private void covered(FynCoverage held) {
        when(coverage.forMonths(userId, DECEMBER, DECEMBER, true)).thenReturn(held);
    }

    private void has(BudgetDto... list) {
        when(budgets.listForUser(userId)).thenReturn(List.of(list));
    }

    private static BudgetDto budget(String name, String limit, String spent) {
        return new BudgetDto(UUID.randomUUID(), UUID.randomUUID(), name, new BigDecimal(limit), new BigDecimal(spent), THROUGH);
    }
}
