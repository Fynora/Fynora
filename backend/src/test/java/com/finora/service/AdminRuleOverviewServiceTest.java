package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.RuleOverviewDto;
import com.finora.dto.AdminDtos.RuleOverviewFilter;
import com.finora.dto.AdminDtos.RuleOverviewRowDto;
import com.finora.dto.AdminDtos.RuleOverviewSort;
import com.finora.dto.AdminDtos.RuleOverviewSummaryDto;
import com.finora.dto.AdminDtos.RuleTextDto;
import com.finora.entity.CategoryRule;
import com.finora.exception.ApiException;
import com.finora.repository.CategoryRuleRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AdminRuleOverviewServiceTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 11, 26);

    private final List<CategoryRule> rules = new ArrayList<>();
    private final Map<UUID, RuleStatsQuery.RuleStats> stats = new HashMap<>();
    private CategoryRuleRepository repo;
    private RuleStatsQuery query;
    private AdminRuleOverviewService service;

    @BeforeEach
    void setUp() {
        repo = mock(CategoryRuleRepository.class);
        query = mock(RuleStatsQuery.class);
        ReportingDay reportingDay = mock(ReportingDay.class);
        when(reportingDay.today()).thenReturn(TODAY);
        when(repo.findByScopeOrderByPriorityAscComparisonValueAscIdAsc(CategoryRule.Scope.GLOBAL)).thenReturn(rules);
        when(query.perRule(TODAY, TODAY.minusDays(29))).thenReturn(stats);
        when(query.totals(any(), any())).thenReturn(new RuleStatsQuery.Totals(40, 200));
        service = new AdminRuleOverviewService(repo, query, reportingDay);
    }

    private CategoryRule rule(String value, CategoryRule.ActionType type, boolean enabled, Instant lastMatched,
                              long transactions, long customers) {
        CategoryRule r = new CategoryRule();
        org.springframework.test.util.ReflectionTestUtils.setField(r, "id", UUID.randomUUID());
        r.setScope(CategoryRule.Scope.GLOBAL);
        r.setField(CategoryRule.Field.DESCRIPTION);
        r.setOperator(CategoryRule.Operator.CONTAINS);
        r.setComparisonValue(value);
        r.setActionType(type);
        r.setActionValue(type == CategoryRule.ActionType.ASSIGN_CATEGORY ? "Shopping" : null);
        r.setEnabled(enabled);
        r.setLastMatchedAt(lastMatched);
        if (transactions > 0) stats.put(r.getId(), new RuleStatsQuery.RuleStats(transactions, customers, 1));
        rules.add(r);
        return r;
    }

    private static List<String> values(RuleOverviewDto dto) {
        return dto.rows().content().stream().map(r -> r.rule().comparisonValue()).toList();
    }

    private RuleOverviewDto run(String q, RuleOverviewFilter filter, RuleOverviewSort sort) {
        return service.overview(q, filter, sort, 0, 20);
    }

    @Test
    void summarisesOnOffWindowAndRulesThatSetNothing() {
        rule("amazon", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 5, 3);
        rule("ajio", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        rule("old", CategoryRule.ActionType.ASSIGN_CATEGORY, false, null, 0, 0);
        rule("salary", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);

        RuleOverviewDto dto = run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER);

        // ajio only: a disabled rule and an untracked one are never "sets nothing".
        assertThat(dto.summary()).isEqualTo(new RuleOverviewSummaryDto(3, 1, 40, 200, 1, 0));
        assertThat(dto.minCustomers()).isEqualTo(3);
    }

    @Test
    void customersBelowTheFloorAreNotShownAndUntrackedRulesHaveNoNumbers() {
        rule("three", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 9, 3);
        rule("two", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 4, 2);
        rule("none", CategoryRule.ActionType.MARK_INVESTMENT, true, null, 0, 0);
        rule("tag", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);

        List<RuleOverviewRowDto> rows = run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER).rows().content();

        assertThat(rows.get(0).customers()).isEqualTo(3L);
        assertThat(rows.get(0).fewCustomers()).isFalse();
        assertThat(rows.get(1).customers()).isNull();
        assertThat(rows.get(1).fewCustomers()).isTrue();
        assertThat(rows.get(1).transactions()).isEqualTo(4L);
        assertThat(rows.get(2).tracked()).isTrue();
        assertThat(rows.get(2).transactions()).isZero();
        assertThat(rows.get(2).customers()).isZero();
        assertThat(rows.get(3).tracked()).isFalse();
        assertThat(rows.get(3).transactions()).isNull();
        assertThat(rows.get(3).customers()).isNull();
        assertThat(rows.get(3).last30()).isNull();
    }

    @Test
    void filtersAndSearchTheRuleTextCategoryAndAction() {
        rule("amazon", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 5, 3);
        rule("ajio", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        rule("old", CategoryRule.ActionType.ASSIGN_CATEGORY, false, null, 0, 0);
        rule("salary", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);

        assertThat(values(run(null, RuleOverviewFilter.ON, RuleOverviewSort.ORDER))).containsExactly("amazon", "ajio", "salary");
        assertThat(values(run(null, RuleOverviewFilter.OFF, RuleOverviewSort.ORDER))).containsExactly("old");
        assertThat(values(run(null, RuleOverviewFilter.SETS_NOTHING, RuleOverviewSort.ORDER))).containsExactly("ajio");
        assertThat(values(run("  AMAZ ", RuleOverviewFilter.ALL, RuleOverviewSort.ORDER))).containsExactly("amazon");
        assertThat(values(run("shopping", RuleOverviewFilter.ALL, RuleOverviewSort.ORDER))).containsExactly("amazon", "ajio", "old");
        assertThat(values(run("add_tag", RuleOverviewFilter.ALL, RuleOverviewSort.ORDER))).containsExactly("salary");
        // Plain text, not a LIKE pattern.
        assertThat(values(run("%", RuleOverviewFilter.ALL, RuleOverviewSort.ORDER))).isEmpty();
    }

    @Test
    void sortsKeepTheEngineOrderForTies() {
        Instant earlier = Instant.parse("2026-11-01T00:00:00Z");
        Instant later = Instant.parse("2026-11-20T00:00:00Z");
        rule("a", CategoryRule.ActionType.ASSIGN_CATEGORY, true, earlier, 2, 3);
        rule("b", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);
        rule("c", CategoryRule.ActionType.ASSIGN_CATEGORY, true, later, 9, 3);
        rule("d", CategoryRule.ActionType.ASSIGN_CATEGORY, true, later, 2, 3);
        rule("e", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);

        assertThat(values(run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER))).containsExactly("a", "b", "c", "d", "e");
        // Untracked (b) after every tracked one, even one that sets nothing (e).
        assertThat(values(run(null, RuleOverviewFilter.ALL, RuleOverviewSort.TRANSACTIONS))).containsExactly("c", "a", "d", "e", "b");
        assertThat(values(run(null, RuleOverviewFilter.ALL, RuleOverviewSort.LAST_MATCHED))).containsExactly("c", "d", "a", "b", "e");
    }

    @Test
    void pagesAndRefusesABadPageOrSizeBeforeAnyQuery() {
        for (int i = 0; i < 5; i++) rule("r" + i, CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);

        RuleOverviewDto second = service.overview(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER, 1, 2);
        assertThat(values(second)).containsExactly("r2", "r3");
        assertThat(second.rows().totalElements()).isEqualTo(5);
        assertThat(second.rows().totalPages()).isEqualTo(3);
        assertThat(values(service.overview(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER, 9, 2))).isEmpty();

        AdminRuleOverviewService fresh = new AdminRuleOverviewService(repo, mock(RuleStatsQuery.class), mock(ReportingDay.class));
        assertThatThrownBy(() -> fresh.overview(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER, -1, 20))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> fresh.overview(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER, 0, 0))
                .isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> fresh.overview(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER, 0, 101))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void listsOnlyEnabledCategoryRulesOnDescriptionOrMerchantForNameMatching() {
        rule("amazon", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        rule("old", CategoryRule.ActionType.ASSIGN_CATEGORY, false, null, 0, 0);
        rule("salary", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);
        CategoryRule merchant = rule("Zomato", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        merchant.setField(CategoryRule.Field.MERCHANT);
        merchant.setOperator(CategoryRule.Operator.EQUALS);
        CategoryRule amount = rule("500", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        amount.setField(CategoryRule.Field.AMOUNT);

        assertThat(run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER).categoryRuleTexts()).containsExactly(
                new RuleTextDto("DESCRIPTION", "CONTAINS", "amazon"),
                new RuleTextDto("MERCHANT", "EQUALS", "Zomato"));
    }

    @Test
    void marksClashesBothWaysFiltersThemAndCountsCustomerChanges() {
        CategoryRule amazon = rule("amazon", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 5, 3);
        rule("amazon prime", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0).setActionValue("Entertainment");
        rule("ajio", CategoryRule.ActionType.ASSIGN_CATEGORY, true, null, 0, 0);
        org.springframework.test.util.ReflectionTestUtils.setField(amazon, "overrideCount", 7L);
        when(query.overridesCountedSince(any())).thenReturn(java.util.Optional.of(TODAY.minusDays(3)));

        RuleOverviewDto all = run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER);
        List<RuleOverviewRowDto> rows = all.rows().content();
        assertThat(rows.get(0).clashes()).containsExactly(
                new com.finora.dto.AdminDtos.RuleClashDto("DESCRIPTION contains \"amazon prime\"", "Entertainment", true));
        assertThat(rows.get(1).clashes()).containsExactly(
                new com.finora.dto.AdminDtos.RuleClashDto("DESCRIPTION contains \"amazon\"", "Shopping", false));
        assertThat(rows.get(2).clashes()).isEmpty();
        assertThat(rows.get(0).overrides()).isEqualTo(7L);
        assertThat(all.summary().clashing()).isEqualTo(2);
        assertThat(all.overridesCountedSince()).isEqualTo(TODAY.minusDays(3));
        assertThat(values(run(null, RuleOverviewFilter.CLASHES, RuleOverviewSort.ORDER))).containsExactly("amazon", "amazon prime");
    }

    @Test
    void anUntrackedRuleHasNoCustomerChangeCount() {
        rule("salary", CategoryRule.ActionType.ADD_TAG, true, null, 0, 0);
        assertThat(run(null, RuleOverviewFilter.ALL, RuleOverviewSort.ORDER).rows().content().get(0).overrides()).isNull();
    }
}
