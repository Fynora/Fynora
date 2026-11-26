package com.finora.service;

import com.finora.activation.ReportingDay;
import com.finora.dto.AdminDtos.RuleClashDto;
import com.finora.dto.AdminDtos.RuleOverviewDto;
import com.finora.dto.AdminDtos.RuleOverviewFilter;
import com.finora.dto.AdminDtos.RuleOverviewRowDto;
import com.finora.dto.AdminDtos.RuleOverviewSort;
import com.finora.dto.AdminDtos.RuleOverviewSummaryDto;
import com.finora.dto.AdminDtos.RuleTextDto;
import com.finora.dto.PagedResponse;
import com.finora.entity.CategoryRule;
import com.finora.exception.ApiException;
import com.finora.repository.CategoryRuleRepository;
import com.finora.rules.RuleDto;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * The admin Global Rules page: every global rule with what it sets today (RuleStatsQuery), a
 * summary, and the enabled category rules' texts for "a rule mentions this name". Global rules
 * number in the dozens, so filtering, sorting and paging are done here over all of them; counts
 * only, never a customer or a transaction.
 */
@Service
public class AdminRuleOverviewService {

    static final int MIN_CUSTOMERS = 3;
    static final int MAX_PAGE_SIZE = 100;
    static final int WINDOW_DAYS = 30;

    private final CategoryRuleRepository ruleRepository;
    private final RuleStatsQuery statsQuery;
    private final ReportingDay reportingDay;

    public AdminRuleOverviewService(CategoryRuleRepository ruleRepository, RuleStatsQuery statsQuery,
                                    ReportingDay reportingDay) {
        this.ruleRepository = ruleRepository;
        this.statsQuery = statsQuery;
        this.reportingDay = reportingDay;
    }

    public RuleOverviewDto overview(String q, RuleOverviewFilter filter, RuleOverviewSort sort, int page, int size) {
        if (page < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "page must be 0 or more");
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "size must be between 1 and " + MAX_PAGE_SIZE);
        }
        LocalDate today = reportingDay.today();
        LocalDate since = today.minusDays(WINDOW_DAYS - 1);
        // Already in the engine's order: priority, then comparison value, then id.
        List<CategoryRule> rules = ruleRepository.findByScopeOrderByPriorityAscComparisonValueAscIdAsc(CategoryRule.Scope.GLOBAL);
        Map<UUID, RuleStatsQuery.RuleStats> stats = statsQuery.perRule(today, since);
        RuleStatsQuery.Totals totals = statsQuery.totals(today, since);
        Map<UUID, List<RuleClashes.Clash>> clashes = RuleClashes.find(rules);

        List<RuleOverviewRowDto> all = new ArrayList<>();
        for (CategoryRule r : rules) all.add(row(r, stats.get(r.getId()), clashes.getOrDefault(r.getId(), List.of())));

        int on = (int) rules.stream().filter(CategoryRule::isEnabled).count();
        int setsNothing = (int) all.stream().filter(AdminRuleOverviewService::setsNothing).count();
        RuleOverviewSummaryDto summary = new RuleOverviewSummaryDto(on, rules.size() - on,
                totals.setByGlobalRulesLast30(), totals.allLast30(), setsNothing, clashes.size());

        String needle = q == null || q.isBlank() ? null : q.trim().toLowerCase(Locale.ROOT);
        List<RuleOverviewRowDto> listed = new ArrayList<>(all.stream()
                .filter(r -> switch (filter) {
                    case ALL -> true;
                    case ON -> r.rule().enabled();
                    case OFF -> !r.rule().enabled();
                    case SETS_NOTHING -> setsNothing(r);
                    case CLASHES -> !r.clashes().isEmpty();
                })
                .filter(r -> needle == null || mentions(r.rule(), needle))
                .toList());
        // List.sort is stable, so ties keep the engine's order.
        switch (sort) {
            case ORDER -> { }
            case TRANSACTIONS -> listed.sort(Comparator.comparing(
                    (RuleOverviewRowDto r) -> r.transactions() == null ? -1L : r.transactions()).reversed());
            case LAST_MATCHED -> listed.sort(Comparator.comparing((RuleOverviewRowDto r) -> r.rule().lastMatchedAt(),
                    Comparator.nullsLast(Comparator.<Instant>reverseOrder())));
        }

        int from = (int) Math.min((long) page * size, listed.size());
        int to = Math.min(from + size, listed.size());
        PagedResponse<RuleOverviewRowDto> rows = new PagedResponse<>(listed.subList(from, to), page, size,
                listed.size(), (listed.size() + size - 1) / size);

        List<RuleTextDto> texts = rules.stream()
                .filter(r -> r.isEnabled() && r.getActionType() == CategoryRule.ActionType.ASSIGN_CATEGORY
                        && (r.getField() == CategoryRule.Field.DESCRIPTION || r.getField() == CategoryRule.Field.MERCHANT))
                .map(r -> new RuleTextDto(r.getField().name(), r.getOperator().name(), r.getComparisonValue()))
                .toList();
        return new RuleOverviewDto(summary, rows, texts, MIN_CUSTOMERS,
                statsQuery.overridesCountedSince(reportingDay.zone()).orElse(null));
    }

    /** Only these kinds record which transactions they decided (decision_rule_id). */
    static boolean tracked(CategoryRule.ActionType type) {
        return type == CategoryRule.ActionType.ASSIGN_CATEGORY || type == CategoryRule.ActionType.MARK_INVESTMENT;
    }

    private static RuleOverviewRowDto row(CategoryRule r, RuleStatsQuery.RuleStats s, List<RuleClashes.Clash> found) {
        RuleDto dto = RuleDto.from(r);
        List<RuleClashDto> clashes = found.stream()
                .map(c -> new RuleClashDto(c.otherText(), c.otherCategory(), c.wins())).toList();
        if (!tracked(r.getActionType())) {
            return new RuleOverviewRowDto(dto, false, null, null, false, null, null, clashes);
        }
        long transactions = s == null ? 0 : s.transactions();
        long customers = s == null ? 0 : s.customers();
        boolean few = customers > 0 && customers < MIN_CUSTOMERS;
        return new RuleOverviewRowDto(dto, true, transactions, few ? null : customers, few, s == null ? 0 : s.last30(),
                r.getOverrideCount(), clashes);
    }

    private static boolean setsNothing(RuleOverviewRowDto r) {
        return r.rule().enabled() && r.tracked() && r.transactions() == 0;
    }

    private static boolean mentions(RuleDto r, String needle) {
        return contains(r.comparisonValue(), needle) || contains(r.actionValue(), needle) || contains(r.actionType(), needle);
    }

    private static boolean contains(String text, String needle) {
        return text != null && text.toLowerCase(Locale.ROOT).contains(needle);
    }
}
