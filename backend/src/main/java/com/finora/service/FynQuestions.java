package com.finora.service;

import com.finora.dto.FynAskDtos.FynQuestion;
import com.finora.dto.FynAskDtos.Lookup;
import com.finora.service.ReportService.CategoryLine;
import com.finora.service.ReportService.MonthSpend;
import org.springframework.stereotype.Component;

import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** The words of the questions a person can tap, and which to offer. Only one whose answer has something in
 *  it is offered. */
@Component
class FynQuestions {

    private final ReportService reportService;
    private final FynSpendingLookup spending;

    FynQuestions(ReportService reportService, FynSpendingLookup spending) {
        this.reportService = reportService;
        this.spending = spending;
    }

    /** @param from null, with {@code to}, for a lookup that is not about a month */
    static FynQuestion of(Lookup lookup, List<String> categories, YearMonth from, YearMonth to) {
        String text = switch (lookup) {
            case BUDGETS -> "Am I over any budget?";
            case BALANCE -> "What is my balance?";
            case SPENDING -> (categories.isEmpty() ? "How much did I spend"
                    : "How much went to " + FynSpendingLookup.joined(categories))
                    + (from.equals(to) ? " in " : " from ") + FynDates.months(from, to) + "?";
        };
        return new FynQuestion(text, lookup, categories, from == null ? null : from.toString(),
                to == null ? null : to.toString());
    }

    /** Up to two questions that follow from this one. */
    List<FynQuestion> after(UUID userId, Lookup lookup, List<String> categories, YearMonth from, YearMonth to) {
        if (lookup != Lookup.SPENDING) {
            YearMonth month = spending.reportingMonth(userId);
            return hasSpending(reportService.spendByMonth(userId, month, month).get(0))
                    ? List.of(of(Lookup.SPENDING, List.of(), month, month)) : List.of();
        }
        if (!from.equals(to) || categories.size() > 1) return List.of();
        YearMonth before = to.minusMonths(1);
        List<MonthSpend> spend = reportService.spendByMonth(userId, before, to);
        List<FynQuestion> next = new ArrayList<>();
        if (categories.isEmpty()) {
            largestCategory(spend.get(1)).ifPresent(name -> next.add(of(Lookup.SPENDING, List.of(name), to, to)));
            if (hasSpending(spend.get(0))) next.add(of(Lookup.SPENDING, List.of(), before, before));
        } else {
            if (hasSpending(spend.get(1))) next.add(of(Lookup.SPENDING, List.of(), to, to));
            String asked = categories.get(0);
            if (spend.get(0).categories().stream().anyMatch(c -> c.category().equalsIgnoreCase(asked))) {
                next.add(of(Lookup.SPENDING, categories, before, before));
            }
        }
        return List.copyOf(next);
    }

    private static boolean hasSpending(MonthSpend month) {
        return !month.categories().isEmpty();
    }

    /** "Uncategorized" is not one: there is nothing to look into until its payments are sorted. */
    static Optional<String> largestCategory(MonthSpend month) {
        return month.categories().stream().filter(c -> c.amount().signum() > 0).map(CategoryLine::category)
                .filter(name -> !FynSpendingLookup.UNCATEGORIZED.equals(name)).findFirst();
    }
}
