package com.finora.service;

import com.finora.entity.Category;
import com.finora.repository.CategoryRepository;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import com.finora.service.ReportService.CategoryLine;
import com.finora.service.ReportService.MonthSpend;
import com.finora.service.ReportService.PayeeLine;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * "October by category", "Transport in October", "Groceries from August to October": what was spent, by
 * the figures the Reports page shows ({@link ReportService#spendByMonth}).
 */
@Service
public class FynSpendingLookup {

    static final int MAX_CATEGORIES = 5;
    static final int MAX_MONTHS = 12;
    /** How many months one category's month is shown with, itself included. */
    private static final int MONTHS_SHOWN = 6;
    private static final int MAX_PAYEES = 10;
    static final String UNCATEGORIZED = "Uncategorized";

    private final ReportService reportService;
    private final AnalyticsService analyticsService;
    private final CategoryRepository categoryRepository;
    private final FynCoverageReader coverageReader;

    public FynSpendingLookup(ReportService reportService, AnalyticsService analyticsService,
                             CategoryRepository categoryRepository, FynCoverageReader coverageReader) {
        this.reportService = reportService;
        this.analyticsService = analyticsService;
        this.categoryRepository = categoryRepository;
        this.coverageReader = coverageReader;
    }

    /**
     * @param categories the person's own category names, in any case; empty for every category
     * @param from       first month; null for the same month as {@code to}
     * @param to         last month; null for the same month as {@code from}. Both null: the month the
     *                   dashboard reports on
     */
    @Transactional(readOnly = true)
    public FynLookupResult answer(UUID userId, List<String> categories, YearMonth from, YearMonth to) {
        YearMonth first = from != null ? from : to != null ? to : reportingMonth(userId);
        YearMonth last = to != null ? to : first;
        if (first.isAfter(last)) {
            YearMonth swap = first;
            first = last;
            last = swap;
        }

        Map<String, String> ownNames = new LinkedHashMap<>();
        ownNames.put(UNCATEGORIZED.toLowerCase(java.util.Locale.ROOT), UNCATEGORIZED);
        for (Category c : categoryRepository.findByUserId(userId)) {
            ownNames.put(c.getName().trim().toLowerCase(java.util.Locale.ROOT), c.getName());
        }
        Set<String> asked = new LinkedHashSet<>();
        for (String name : categories) {
            String own = ownNames.get(name.trim().toLowerCase(java.util.Locale.ROOT));
            if (own == null) return FynLookupResult.notAnswered("You don't have a category named " + name.trim() + ".");
            asked.add(own);
        }
        if (asked.size() > MAX_CATEGORIES || ChronoUnit.MONTHS.between(first, last) >= MAX_MONTHS) {
            return FynLookupResult.notAnswered("I can show up to " + MAX_CATEGORIES + " categories and " + MAX_MONTHS
                    + " months at once. You can see the rest in Reports.");
        }

        List<String> chosen = List.copyOf(asked);
        String period = FynDates.months(first, last);
        String subject = String.join(", ", chosen);
        String title = (chosen.isEmpty() ? "Spending" : subject) + (first.equals(last) ? " in " : ", ") + period;
        FynCoverage coverage = coverageReader.forMonths(userId, first, last, true);

        List<MonthSpend> spend = reportService.spendByMonth(userId, first, last);
        List<CategoryLine> lines = merged(spend.stream().flatMap(m -> m.categories().stream()).toList());
        List<CategoryLine> shown = chosen.isEmpty() ? lines
                : lines.stream().filter(l -> chosen.contains(l.category())).toList();
        if (shown.isEmpty()) {
            // A month nobody has a statement for is not a month in which nothing was spent.
            String sentence = coverage.status() == FynCoverage.CoverageStatus.NO_STATEMENT ? coverage.note()
                    : "No " + (chosen.isEmpty() ? "" : String.join(" or ", chosen) + " ") + "spending in " + period + ".";
            return new FynLookupResult(true, sentence, card(userId, title, period, Shape.ROWS, List.of(), List.of(),
                    null, List.of(), coverage));
        }

        List<String> notes = new ArrayList<>();
        BigDecimal total;
        Integer payments = null;
        String sentence;
        if (chosen.isEmpty()) {
            total = sum(spend.stream().map(MonthSpend::spending).toList());
            BigDecimal invested = sum(spend.stream().map(MonthSpend::movedToInvestments).toList());
            if (invested.signum() > 0) {
                notes.add(FynRupees.of(invested) + " moved to investments is listed, but not counted as spending.");
            }
            sentence = "You spent " + FynRupees.of(total) + " in " + period + ".";
        } else {
            total = sum(shown.stream().map(CategoryLine::amount).toList());
            payments = shown.stream().mapToInt(CategoryLine::payments).sum();
            // "Went to", not "you spent": a category can hold investments, which are not spending.
            sentence = FynRupees.of(total) + " went to " + joined(chosen) + " in " + period
                    + (payments == 0 ? "." : ", in " + payments + (payments == 1 ? " payment." : " payments."));
        }

        List<Row> rows;
        if (chosen.size() == 1) {
            rows = payeeRows(shown.get(0).payees());
            BigDecimal cameBack = sum(shown.get(0).payees().stream().map(PayeeLine::amount).toList()).subtract(total);
            if (cameBack.signum() > 0) {
                notes.add(FynRupees.of(cameBack) + " that came back is taken off the total.");
            }
        } else if (chosen.isEmpty()) {
            rows = shown.stream().map(l -> Row.of(l.category(), l.amount(), l.payments())).toList();
        } else {
            Map<String, CategoryLine> byName = shown.stream().collect(Collectors.toMap(CategoryLine::category, l -> l));
            rows = chosen.stream().map(name -> byName.containsKey(name)
                    ? Row.of(name, byName.get(name).amount(), byName.get(name).payments())
                    : Row.of(name, BigDecimal.ZERO, 0)).toList();
        }

        boolean oneMonth = first.equals(last);
        List<Row> months = List.of();
        if (!oneMonth) {
            months = monthRows(userId, spend, chosen);
        } else if (chosen.size() == 1) {
            months = monthRows(userId, reportService.spendByMonth(userId, last.minusMonths(MONTHS_SHOWN - 1L), last), chosen);
        }
        Shape shape = !months.isEmpty() ? Shape.MONTHS : chosen.isEmpty() ? Shape.BARS : Shape.ROWS;
        return new FynLookupResult(true, sentence, card(userId, title, period, shape, rows, months,
                Row.of("Total", total, payments), notes, coverage));
    }

    private FynCard card(UUID userId, String title, String period, Shape shape, List<Row> rows, List<Row> months,
                         Row total, List<String> notes, FynCoverage coverage) {
        return new FynCard("SPENDING", title, period, shape, rows, months, total, List.copyOf(notes), coverage,
                coverageReader.today(userId));
    }

    /** The month the dashboard reports on. */
    YearMonth reportingMonth(UUID userId) {
        var period = analyticsService.reportingPeriod(userId);
        return YearMonth.parse(period.month() != null ? period.month() : period.calendarMonth());
    }

    /** One entry a month. Months before the first with anything in it are left out: they are from before the
     *  person's records begin, not months without spending. So are months still to come. A month with no
     *  payment and no statement has no amount. */
    private List<Row> monthRows(UUID userId, List<MonthSpend> spend, List<String> chosen) {
        Predicate<YearMonth> whole = coverageReader.wholeMonths(userId);
        List<YearMonth> nothing = coverageReader.monthsWithNothing(userId, spend.get(0).month(),
                spend.get(spend.size() - 1).month());
        YearMonth now = YearMonth.from(coverageReader.today(userId));
        return spend.stream()
                .filter(m -> !m.month().isAfter(now) || !m.categories().isEmpty())
                .dropWhile(m -> m.categories().isEmpty() && !whole.test(m.month()))
                .map(m -> {
                    // Spending the People ledger made can be in a month no account has anything for.
                    boolean unknown = nothing.contains(m.month()) && m.categories().isEmpty();
                    BigDecimal amount = chosen.isEmpty() ? m.spending() : sum(m.categories().stream()
                            .filter(c -> chosen.contains(c.category())).map(CategoryLine::amount).toList());
                    return new Row(FynDates.months(m.month(), m.month()), unknown ? null : amount, null, null, null,
                            nothing.contains(m.month()) || !whole.test(m.month()));
                })
                .toList();
    }

    private static List<Row> payeeRows(List<PayeeLine> payees) {
        List<Row> rows = new ArrayList<>(payees.stream().limit(MAX_PAYEES)
                .map(p -> Row.of(p.payee(), p.amount(), p.payments())).toList());
        List<PayeeLine> rest = payees.stream().skip(MAX_PAYEES).toList();
        if (!rest.isEmpty()) {
            rows.add(Row.of(rest.size() + " more", sum(rest.stream().map(PayeeLine::amount).toList()),
                    rest.stream().mapToInt(PayeeLine::payments).sum()));
        }
        return List.copyOf(rows);
    }

    /** Several months' lines as one: each category once, with its payees added up, largest first. */
    private static List<CategoryLine> merged(List<CategoryLine> lines) {
        Map<String, List<CategoryLine>> byCategory = lines.stream()
                .collect(Collectors.groupingBy(CategoryLine::category, LinkedHashMap::new, Collectors.toList()));
        return byCategory.entrySet().stream()
                .map(e -> {
                    Map<String, List<PayeeLine>> byPayee = e.getValue().stream().flatMap(l -> l.payees().stream())
                            .collect(Collectors.groupingBy(PayeeLine::payee));
                    List<PayeeLine> payees = byPayee.entrySet().stream()
                            .map(p -> new PayeeLine(p.getKey(), sum(p.getValue().stream().map(PayeeLine::amount).toList()),
                                    p.getValue().stream().mapToInt(PayeeLine::payments).sum()))
                            .sorted(Comparator.comparing(PayeeLine::amount, Comparator.reverseOrder())
                                    .thenComparing(PayeeLine::payee))
                            .toList();
                    return new CategoryLine(e.getKey(), sum(e.getValue().stream().map(CategoryLine::amount).toList()),
                            e.getValue().stream().mapToInt(CategoryLine::payments).sum(), payees);
                })
                .sorted(Comparator.comparing(CategoryLine::amount, Comparator.reverseOrder()))
                .toList();
    }

    private static BigDecimal sum(List<BigDecimal> amounts) {
        return amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    /** "Transport", "Transport and Groceries", "Transport, Groceries and Rent". */
    static String joined(List<String> names) {
        return names.size() == 1 ? names.get(0)
                : String.join(", ", names.subList(0, names.size() - 1)) + " and " + names.get(names.size() - 1);
    }
}
