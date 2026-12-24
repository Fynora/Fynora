package com.finora.sealedpass;

import com.finora.service.AnalyticsService.StatementSpendLine;
import com.finora.service.CategorizationService;
import com.finora.service.RefundNetting;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;

/** The sums behind each question. No lookups: lines in, answer out. */
public final class SealedPassAnswers {

    /** A payment below this, as printed on the statement, is a small one. */
    static final BigDecimal SMALL_PAYMENT_BELOW = new BigDecimal("200");
    private static final int SMALL_PAYMENTS_NEEDED = 5;
    private static final int EATING_OUT_NEEDED = 3;
    /** At or above this share of spending not sorted yet, "most of it went to" could be wrong. */
    private static final BigDecimal NOT_SORTED_LIMIT = new BigDecimal("0.40");
    private static final String DINING = "Dining";
    private static final String OTHER = "Other";

    /** Stands for "no category" while adding up. */
    private static final UUID NONE = new UUID(0, 0);

    private SealedPassAnswers() {}

    /**
     * When {@code certain} is false the statement does not answer the question: {@code amount},
     * {@code categoryName}, {@code categoryId} and {@code sharePct} are null, {@code count} is 0, and the
     * plain facts ({@code totalSpent}, {@code payments}, {@code largest}, {@code largestOn}) are shown instead.
     * {@code sharePct} is a whole percentage of {@code totalSpent}.
     */
    public record PassAnswer(boolean certain, BigDecimal amount, String categoryName, UUID categoryId, int count,
                             Integer sharePct, BigDecimal totalSpent, int payments, BigDecimal largest,
                             LocalDate largestOn) {}

    private record Found(BigDecimal amount, String categoryName, UUID categoryId, int count) {}

    public static PassAnswer answer(SealedPassQuestion question, List<StatementSpendLine> lines) {
        // Added up as RefundNetting.spendTotal does, so this is the dashboard's figure: per category,
        // none below zero.
        Map<UUID, BigDecimal> byCategory = new HashMap<>();
        Map<UUID, String> names = new HashMap<>();
        for (StatementSpendLine line : lines) {
            byCategory.merge(line.categoryId() == null ? NONE : line.categoryId(), line.spend(), BigDecimal::add);
            if (line.categoryId() != null) names.put(line.categoryId(), line.categoryName());
        }
        byCategory.replaceAll((id, spend) -> RefundNetting.floorAtZero(spend));
        BigDecimal total = byCategory.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);

        // A payment given back in full is not one they made.
        List<StatementSpendLine> payments = lines.stream()
                .filter(l -> l.purchase() && l.spend().signum() > 0).toList();
        StatementSpendLine largest = payments.stream().max(Comparator.comparing(StatementSpendLine::spend)).orElse(null);

        Found found = switch (question) {
            case SMALL_PAYMENTS -> smallPayments(payments);
            case EATING_OUT -> eatingOut(payments, byCategory, names);
            case WHERE_IT_WENT -> whereItWent(payments, byCategory, names, total);
        };
        boolean certain = found != null && found.amount().signum() > 0 && found.amount().compareTo(total) <= 0;
        if (!certain) found = new Found(null, null, null, 0);
        return new PassAnswer(certain, found.amount(), found.categoryName(), found.categoryId(), found.count(),
                certain ? found.amount().movePointRight(2).divide(total, 0, RoundingMode.HALF_UP).intValueExact() : null,
                total, payments.size(), largest == null ? null : largest.spend(), largest == null ? null : largest.date());
    }

    private static Found smallPayments(List<StatementSpendLine> payments) {
        List<StatementSpendLine> small = payments.stream()
                .filter(l -> l.printed().compareTo(SMALL_PAYMENT_BELOW) < 0).toList();
        if (small.size() < SMALL_PAYMENTS_NEEDED) return null;
        return new Found(small.stream().map(StatementSpendLine::spend).reduce(BigDecimal.ZERO, BigDecimal::add),
                null, null, small.size());
    }

    private static Found eatingOut(List<StatementSpendLine> payments, Map<UUID, BigDecimal> byCategory,
                                   Map<UUID, String> names) {
        Predicate<UUID> dining = id -> DINING.equalsIgnoreCase(names.get(id));
        int count = (int) payments.stream().filter(l -> dining.test(l.categoryId())).count();
        if (count < EATING_OUT_NEEDED) return null;
        // Nothing stops one customer having both "Dining" and "dining" (CategoryRepository).
        List<Map.Entry<UUID, BigDecimal>> groups = byCategory.entrySet().stream()
                .filter(e -> dining.test(e.getKey())).toList();
        UUID main = groups.stream().max(Map.Entry.comparingByValue()).orElseThrow().getKey();
        return new Found(groups.stream().map(Map.Entry::getValue).reduce(BigDecimal.ZERO, BigDecimal::add),
                names.get(main), main, count);
    }

    private static Found whereItWent(List<StatementSpendLine> payments, Map<UUID, BigDecimal> byCategory,
                                     Map<UUID, String> names, BigDecimal total) {
        Predicate<UUID> sorted = id -> {
            String name = names.get(id);
            return name != null && !OTHER.equalsIgnoreCase(name) && !CategorizationService.P2P_CATEGORY.equalsIgnoreCase(name);
        };
        BigDecimal notSorted = byCategory.entrySet().stream().filter(e -> !sorted.test(e.getKey()))
                .map(Map.Entry::getValue).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (notSorted.compareTo(total.multiply(NOT_SORTED_LIMIT)) >= 0) return null;
        return byCategory.entrySet().stream().filter(e -> sorted.test(e.getKey())).max(Map.Entry.comparingByValue())
                .map(e -> new Found(e.getValue(), names.get(e.getKey()), e.getKey(),
                        (int) payments.stream().filter(l -> e.getKey().equals(l.categoryId())).count()))
                .orElse(null);
    }
}
