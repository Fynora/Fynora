package com.finora.service;

import com.finora.dto.DashboardSummaryDto.CategoryMover;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The categories behind a change in spending. One rule for the Dashboard and for a month's report. */
final class CategoryMovers {

    private static final int SHOWN = 3;

    private CategoryMovers() {}

    /** Ranked by rupee contribution rather than percentage: a category going from ₹50 to ₹500 is a 900%
     *  swing but a smaller real contributor than one going from ₹5,000 to ₹8,000 (60%), and rupees are what
     *  the change itself is made of. Unchanged categories are dropped rather than shown at 0%. Equal changes
     *  go by name, so the order never shuffles between two requests. */
    static List<CategoryMover> between(Map<String, BigDecimal> current, Map<String, BigDecimal> prior) {
        Set<String> categories = new HashSet<>(current.keySet());
        categories.addAll(prior.keySet());
        return categories.stream()
                .map(name -> of(name, current.getOrDefault(name, BigDecimal.ZERO), prior.getOrDefault(name, BigDecimal.ZERO)))
                .filter(m -> m.currentAmount().compareTo(m.priorAmount()) != 0)
                .sorted(Comparator.comparing((CategoryMover m) -> m.currentAmount().subtract(m.priorAmount()).abs())
                        .reversed().thenComparing(CategoryMover::category))
                .limit(SHOWN)
                .toList();
    }

    private static CategoryMover of(String name, BigDecimal current, BigDecimal prior) {
        Double pctChange = prior.signum() > 0
                ? current.subtract(prior).divide(prior, 6, RoundingMode.HALF_UP).multiply(BigDecimal.valueOf(100)).doubleValue()
                : null;
        return new CategoryMover(name, current, prior, pctChange);
    }
}
