package com.finora.service;

import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.repository.CategoryRuleRepository;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Counts how often customers change a category a global rule set, for the admin Global Rules page.
 * Choosing a category makes a transaction MANUAL and clears its {@code decision_rule_id}, so the
 * rule has to be read before the change: callers ask {@link #overriddenRule} first, then pass what
 * it returned to {@link #record} once the rows are changed.
 */
@Component
public class GlobalRuleOverrides {

    private final CategoryRuleRepository ruleRepository;

    public GlobalRuleOverrides(CategoryRuleRepository ruleRepository) {
        this.ruleRepository = ruleRepository;
    }

    /** The global rule whose category this choice replaces, or null: the row's category came from a
     *  global rule and the customer picked a different one. Picking the same category confirms the
     *  rule rather than overriding it. */
    public static UUID overriddenRule(Transaction t, Category chosen) {
        if (t.getDecisionSource() != Transaction.DecisionSource.GLOBAL_RULE || t.getDecisionRuleId() == null) return null;
        return Objects.equals(t.getCategoryId(), chosen.getId()) ? null : t.getDecisionRuleId();
    }

    /** Adds one change per non-null id, one UPDATE per rule. A rule deleted meanwhile updates nothing. */
    @Transactional
    public void record(Collection<UUID> overriddenRules) {
        Map<UUID, Long> perRule = overriddenRules.stream().filter(Objects::nonNull)
                .collect(Collectors.groupingBy(Function.identity(), Collectors.counting()));
        if (perRule.isEmpty()) return;
        Instant now = Instant.now();
        perRule.forEach((rule, count) -> ruleRepository.recordOverrides(rule, count, now));
    }
}
