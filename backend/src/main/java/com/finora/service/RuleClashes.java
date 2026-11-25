package com.finora.service;

import com.finora.entity.CategoryRule;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Pairs of enabled global ASSIGN_CATEGORY rules that set different categories although every text
 * one of them matches, the other matches too -- so the one checked first always wins those, and the
 * other never sets them. The engine takes the first ASSIGN_CATEGORY rule that matches
 * (RuleEngineService.evaluateCategoryRule), in priority, text, id order.
 *
 * <p>Read from the rules' texts alone, and only where the overlap is certain: same field; CONTAINS
 * "x" against any rule whose text contains x; STARTS_WITH and EQUALS against each other when one
 * text starts with the other; two EQUALS with the same text. Amount bounds that cannot both hold
 * rule a clash out. Rules that merely could both match some text (two unrelated words) are not
 * flagged -- that would flag almost every pair.
 */
public final class RuleClashes {

    /** The other rule of a clash, and whether this rule is the one checked first. */
    public record Clash(UUID otherId, String otherText, String otherCategory, boolean wins) {}

    private RuleClashes() {}

    /** @param rules every global rule, in the engine's order */
    public static Map<UUID, List<Clash>> find(List<CategoryRule> rules) {
        List<CategoryRule> candidates = rules.stream().filter(RuleClashes::eligible).toList();
        Map<UUID, List<Clash>> out = new HashMap<>();
        for (int i = 0; i < candidates.size(); i++) {
            for (int j = i + 1; j < candidates.size(); j++) {
                CategoryRule first = candidates.get(i), second = candidates.get(j);
                if (!clash(first, second)) continue;
                out.computeIfAbsent(first.getId(), k -> new ArrayList<>())
                        .add(new Clash(second.getId(), text(second), second.getActionValue(), true));
                out.computeIfAbsent(second.getId(), k -> new ArrayList<>())
                        .add(new Clash(first.getId(), text(first), first.getActionValue(), false));
            }
        }
        return out;
    }

    /** How the page writes a rule: {@code DESCRIPTION contains "amazon"}. */
    public static String text(CategoryRule r) {
        return r.getField().name() + " " + r.getOperator().name().replace('_', ' ').toLowerCase(Locale.ROOT)
                + " \"" + r.getComparisonValue() + "\"";
    }

    private static boolean eligible(CategoryRule r) {
        return r.isEnabled() && r.getActionType() == CategoryRule.ActionType.ASSIGN_CATEGORY
                && r.getComparisonValue() != null && !r.getComparisonValue().isBlank()
                && switch (r.getOperator()) { case CONTAINS, EQUALS, STARTS_WITH -> true; default -> false; };
    }

    static boolean clash(CategoryRule a, CategoryRule b) {
        if (a.getField() != b.getField()) return false;
        if (Objects.equals(norm(a.getActionValue()), norm(b.getActionValue()))) return false;
        if (!amountsCanBothHold(a, b)) return false;
        return overlap(a.getOperator(), norm(a.getComparisonValue()), b.getOperator(), norm(b.getComparisonValue()));
    }

    /** True when every text one rule matches, the other matches too. */
    static boolean overlap(CategoryRule.Operator opA, String a, CategoryRule.Operator opB, String b) {
        if (opA == CategoryRule.Operator.CONTAINS && covers(a, b)) return true;
        if (opB == CategoryRule.Operator.CONTAINS && covers(b, a)) return true;
        boolean aAnchored = opA != CategoryRule.Operator.CONTAINS, bAnchored = opB != CategoryRule.Operator.CONTAINS;
        if (!aAnchored || !bAnchored) return false;
        if (opA == CategoryRule.Operator.EQUALS && opB == CategoryRule.Operator.EQUALS) return a.equals(b);
        if (opA == CategoryRule.Operator.STARTS_WITH && opB == CategoryRule.Operator.STARTS_WITH) {
            return a.startsWith(b) || b.startsWith(a);
        }
        // One EQUALS, one STARTS_WITH: the exact text must start with the prefix.
        String exact = opA == CategoryRule.Operator.EQUALS ? a : b;
        String prefix = opA == CategoryRule.Operator.EQUALS ? b : a;
        return exact.startsWith(prefix);
    }

    /** A global CONTAINS "{@code word}" matches every text that has {@code text} in it -- unless
     *  {@code text} has a UPI handle ('@') and {@code word} does not, since a global CONTAINS skips a
     *  hit inside a handle (RuleEngineService.containsOutsideUpiHandle). */
    private static boolean covers(String word, String text) {
        return text.contains(word) && (word.indexOf('@') >= 0 || text.indexOf('@') < 0);
    }

    private static boolean amountsCanBothHold(CategoryRule a, CategoryRule b) {
        BigDecimal low = max(a.getAmountMin(), b.getAmountMin());
        BigDecimal high = min(a.getAmountMax(), b.getAmountMax());
        return low == null || high == null || low.compareTo(high) <= 0;
    }

    private static BigDecimal max(BigDecimal x, BigDecimal y) {
        return x == null ? y : y == null ? x : x.max(y);
    }

    private static BigDecimal min(BigDecimal x, BigDecimal y) {
        return x == null ? y : y == null ? x : x.min(y);
    }

    private static String norm(String s) {
        return s == null ? null : s.trim().toLowerCase(Locale.ROOT);
    }
}
