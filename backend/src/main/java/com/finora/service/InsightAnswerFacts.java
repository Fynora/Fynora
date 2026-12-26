package com.finora.service;

import com.finora.entity.Category;
import com.finora.service.AiInsightFacts.Fact;
import com.finora.service.AiInsightFacts.FactSheet;
import com.finora.service.AiInsightFacts.Period;
import com.finora.service.AiInsightFacts.Subject;
import com.finora.service.AiInsightFacts.Unit;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * The facts behind one answer on the Insights page, for AI to reword (docs/superpowers/specs/2026-12-24-insights-redesign-design.md,
 * section 12). They are the figures the answer itself was written from, never a second calculation.
 *
 * <p>A payee is sent as {@code [payee-1]} and a category the customer made as its token; the server puts the
 * names back. The rules answer names payees, so it is never sent.
 *
 * <p>The page compares with named months or their average, not with "a usual month", so what it compares with
 * is a name of its own here: {@link #EARLIER_ID}, "October" or "your 3-month average".
 */
final class InsightAnswerFacts {

    static final String EARLIER_ID = "earlier";
    static final String PAYEE_PREFIX = "payee_";
    static final String CHANGE = "change";
    static final String PAYMENTS = "payments";
    static final String PAYMENTS_BEFORE = "payments_before";
    static final String EACH = "each";
    static final String EACH_BEFORE = "each_before";
    static final String LARGEST = "largest";
    static final String PAID = "paid";

    /** @param answer the rules answer, which everyone sees
     *  @param facts  what AI may reword it from */
    record Answer(InsightsQuestion id, String question, String answer, FactSheet facts) {}

    /** Why a category rose, as the rules answer says it. */
    enum Rise { ONE_LARGE, MORE_OFTEN, LARGER, BOTH, NOT_CLEAR }

    /** The rules send these figures only with a clear reason (InsightsPageMath's why), so telling the reasons apart is
     *  enough: a rise in size is a tenth or more, and a rise in number is a third or so or hardly any. */
    static Rise rise(FactSheet sheet) {
        if (find(sheet, LARGEST) != null) return Rise.ONE_LARGE;
        Fact each = find(sheet, EACH), payments = find(sheet, PAYMENTS), before = find(sheet, PAYMENTS_BEFORE);
        if (each == null || payments == null || before == null) return Rise.NOT_CLEAR;
        Fact eachBefore = find(sheet, EACH_BEFORE);
        boolean larger = eachBefore != null && each.value().doubleValue() / eachBefore.value().doubleValue() >= 1.1;
        if (!larger) return Rise.MORE_OFTEN;
        return payments.value().doubleValue() / before.value().doubleValue() >= 1.2 ? Rise.BOTH : Rise.LARGER;
    }

    private static Fact find(FactSheet sheet, String metric) {
        return sheet.facts().stream().filter(f -> f.metric().equals(metric)).findFirst().orElse(null);
    }

    private final YearMonth month;
    private final Map<UUID, Category> categories;
    private final Map<UUID, String> tokens;
    private final Map<String, Subject> subjects = new LinkedHashMap<>();
    private final List<Fact> facts = new ArrayList<>();
    private int payees;

    InsightAnswerFacts(YearMonth month, Map<UUID, Category> categories) {
        this.month = month;
        this.categories = categories;
        this.tokens = AiInsightFacts.tokensFor(withIds(categories.values()));
        add(AiInsightFacts.MONTH);
    }

    private static List<Category> withIds(Collection<Category> all) {
        return all.stream().filter(c -> c.getId() != null).toList();
    }

    private String add(Subject s) {
        // Two built-in names can slug alike, and a slug can match a name of ours: ids stay unique.
        String id = s.id();
        for (int n = 2; subjects.containsKey(id); n++) id = s.id() + "_" + n;
        subjects.put(id, new Subject(id, s.displayName(), s.modelName()));
        return id;
    }

    /** @param shown the name the page shows, "Uncategorized" when there is no category */
    String category(UUID id, String shown) {
        Category c = id == null ? null : categories.get(id);
        if (c == null || c.getName() == null) return add(new Subject(AiInsightFacts.slug(shown), shown, shown));
        return add(AiInsightFacts.categorySubject(c, tokens));
    }

    String payee(String shown) {
        payees++;
        return add(new Subject(PAYEE_PREFIX + payees, shown, "[payee-" + payees + "]"));
    }

    void earlier(String shown) {
        add(new Subject(EARLIER_ID, shown, shown));
    }

    InsightAnswerFacts rupees(String subject, String metric, BigDecimal value) {
        facts.add(AiInsightFacts.fact(subject, metric, Period.THIS_MONTH, Unit.RUPEES, value, null));
        return this;
    }

    InsightAnswerFacts payments(String subject, int count) {
        facts.add(AiInsightFacts.fact(subject, PAYMENTS, Period.THIS_MONTH, Unit.COUNT, BigDecimal.valueOf(count), "payment"));
        return this;
    }

    /** A figure of the months before, whose display says so itself: "6 payments in October". */
    InsightAnswerFacts before(String subject, String metric, Unit unit, BigDecimal value, String display) {
        facts.add(new Fact(subject + "." + metric, subject, metric, Period.EARLIER, unit, value, display));
        return this;
    }

    FactSheet sheet() {
        return new FactSheet(month.toString(), new ArrayList<>(subjects.values()), facts, List.of(), List.of());
    }
}
