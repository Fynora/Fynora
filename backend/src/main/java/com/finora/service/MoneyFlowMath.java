package com.finora.service;

import io.swagger.v3.oas.annotations.media.Schema;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.IntStream;

/**
 * One month's result, and the whole rupees every screen shows for it. Both are worked out here, once, so the
 * web app, the phone app, the dashboard and Reports cannot disagree by a rupee or describe the same month
 * differently. The apps only choose words and layout from them.
 */
public final class MoneyFlowMath {

    private MoneyFlowMath() {}

    /**
     * What the month came to. The AT_LEAST results and UNSETTLED appear only while some money in is not yet
     * known to be income: naming it can raise what was kept by up to that much and never lowers it, except
     * where {@code answerCouldMoveCounted} says so.
     */
    public enum MoneyFlowResult {
        NOTHING, INVESTED_ONLY, NO_INCOME, KEPT, EVEN, OVERSPENT, KEPT_AT_LEAST, OVERSPENT_AT_LEAST, UNSETTLED
    }

    /**
     * Whole rupees to show. {@code kept} is income less expense, so it is negative when more went out than
     * came in; {@code leftOver} is kept less invested, and is negative when more was invested than kept.
     */
    @Schema(name = "MoneyFlowShown")
    public record Shown(long income, long expense, long uncounted, long invested, long kept, long leftOver) {}

    public static Shown shown(BigDecimal income, BigDecimal expense, BigDecimal uncounted, BigDecimal invested) {
        long i = rupees(income);
        long e = rupees(expense);
        long v = rupees(invested);
        return new Shown(i, e, rupees(uncounted), v, i - e, i - e - v);
    }

    /**
     * Whole rupees for each part that add up to exactly {@code shownTotal}: every part rounds down, then the
     * rupees left over go to the largest fractions, earlier parts first. A screen that names only some of the
     * parts can add up the rest and still reach the total.
     *
     * @param parts      none negative, and adding up to the amount {@code shownTotal} was rounded from
     * @param shownTotal that amount in whole rupees
     */
    public static List<Long> shownParts(List<BigDecimal> parts, long shownTotal) {
        List<Long> out = new ArrayList<>(parts.stream().map(p -> p.setScale(0, RoundingMode.DOWN).longValueExact()).toList());
        long spare = shownTotal - out.stream().mapToLong(Long::longValue).sum();
        IntStream.range(0, parts.size()).boxed()
                .sorted(Comparator.comparing((Integer i) -> parts.get(i).remainder(BigDecimal.ONE)).reversed())
                .limit(spare)
                .forEach(i -> out.set(i, out.get(i) + 1));
        return out;
    }

    /**
     * Decided from the shown rupees, so a sentence can never say "You kept ₹0".
     *
     * @param answerCouldMoveCounted whether naming the uncounted money could also move money already counted,
     *                               which leaves no safe "at least"
     */
    public static MoneyFlowResult result(Shown s, boolean answerCouldMoveCounted) {
        if (s.uncounted() > 0) {
            if (answerCouldMoveCounted) return MoneyFlowResult.UNSETTLED;
            if (s.income() > s.expense()) return MoneyFlowResult.KEPT_AT_LEAST;
            return s.expense() > s.income() + s.uncounted() ? MoneyFlowResult.OVERSPENT_AT_LEAST : MoneyFlowResult.UNSETTLED;
        }
        if (s.income() == 0 && s.expense() == 0) return s.invested() > 0 ? MoneyFlowResult.INVESTED_ONLY : MoneyFlowResult.NOTHING;
        if (s.income() == 0) return MoneyFlowResult.NO_INCOME;
        return s.kept() > 0 ? MoneyFlowResult.KEPT : s.kept() == 0 ? MoneyFlowResult.EVEN : MoneyFlowResult.OVERSPENT;
    }

    /**
     * Whether any money is still to be counted, by the rupees shown: under half a rupee reads as none on every
     * screen, so it must not withhold a figure either.
     */
    public static boolean waiting(BigDecimal uncounted) {
        return uncounted != null && rupees(uncounted) > 0;
    }

    static long rupees(BigDecimal amount) {
        return amount.setScale(0, RoundingMode.HALF_UP).longValueExact();
    }
}
