package com.finora.service;

import com.finora.dto.InsightsPageDto;
import com.finora.dto.InsightsPageDto.InsightsAmountRow;
import com.finora.dto.InsightsPageDto.InsightsAnswer;
import com.finora.dto.InsightsPageDto.InsightsComparison;
import com.finora.dto.InsightsPageDto.InsightsMoneyBack;
import com.finora.dto.InsightsPageDto.InsightsPaymentRow;
import com.finora.dto.InsightsPageDto.InsightsSmallPayments;
import com.finora.dto.InsightsPageDto.InsightsStep;
import com.finora.dto.InsightsPageDto.State;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.imports.StatementCoverageAnalyzer;
import com.finora.service.AiInsightFacts.FactSheet;
import com.finora.service.AiInsightFacts.Unit;
import com.finora.service.InsightAnswerFacts.Answer;
import com.finora.util.BankActivityCategory;
import com.finora.util.CardBills;
import com.finora.util.CounterpartyType;
import com.finora.util.MerchantNames;
import com.finora.util.Rupees;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * The rules of the Insights page (docs/superpowers/specs/2026-12-24-insights-redesign-design.md, sections
 * 5 to 7 and 9 to 12), over rows already read. No database, no clock, no AI.
 *
 * <p>Every category uses the same comparison months and counts as zero in a month without it, so the steps
 * add up to the headline's difference. {@link InsightsService#moverBasis} starts each category at its own
 * first month instead, which is right for its "running high" rows and cannot add up; that is why this page
 * does not reuse it.
 */
final class InsightsPageMath {

    static final int MAX_COMPARISON_MONTHS = 3;
    static final BigDecimal HEADLINE_MIN_SHARE = new BigDecimal("0.10");
    static final BigDecimal HEADLINE_MIN_RUPEES = new BigDecimal("1000");
    static final BigDecimal STEP_MIN_RUPEES = new BigDecimal("500");
    static final int MAX_STEPS = 5;
    static final int MAX_PAYEES = 2;
    static final int MAX_STEP_PAYMENTS = 50;
    static final BigDecimal ONE_PAYMENT_SHARE = new BigDecimal("0.60");
    static final BigDecimal SMALL_PAYMENT_BELOW = new BigDecimal("200");
    static final int SMALL_MIN_COUNT = 10;
    static final BigDecimal SMALL_MIN_TOTAL = new BigDecimal("500");
    static final int SMALL_MAX_SHOPS = 3;
    static final BigDecimal MONEY_BACK_MIN = new BigDecimal("100");
    static final int MONEY_BACK_MAX = 2;
    static final int STOOD_OUT_MAX = 3;
    static final int MOST_OFTEN_MIN = 5;
    static final int DOMINANT_MIN_PAYMENTS = 3;

    private static final BigDecimal HALF = new BigDecimal("0.5");
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d MMMM", Locale.ENGLISH);
    private static final DateTimeFormatter SHORT_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);
    private static final DateTimeFormatter SHORT_DAY_YEAR = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter MONTH_YEAR = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMMM", Locale.ENGLISH);

    /**
     * @param today         the user's own date
     * @param wholeMonth    whether the statements hold all of a month ({@link StatementReachService.WholeMonths})
     * @param spendRows     every row that counts as spending, all months (the insights pipeline's rows)
     * @param allRows       every row, for the refunds themselves
     * @param merchantNames stored merchant names by id
     * @param givenNames    the names the customer gave people, by payee key
     * @param covered       the days of {@code month} the figures cover; null when it has no payments
     */
    record Input(YearMonth month, LocalDate today, Predicate<YearMonth> wholeMonth, List<Transaction> spendRows,
                 List<Transaction> allRows, RefundNetting netting, Map<UUID, Category> categories,
                 Map<UUID, Account.Type> accountTypes, Map<UUID, String> merchantNames, Map<String, String> givenNames,
                 StatementReachService.CoveredDays covered) {}

    private final Input in;
    private final YearMonth month;
    private final Map<YearMonth, List<Transaction>> spendByMonth;
    private final List<Transaction> rows;
    /** The figures behind each step's reason, by category; a step without a reason is not here. */
    private final Map<UUID, Why> whys = new HashMap<>();
    private List<Answer> answers = List.of();

    private InsightsPageMath(Input in) {
        this.in = in;
        this.month = in.month();
        this.spendByMonth = in.spendRows().stream().collect(Collectors.groupingBy(t -> YearMonth.from(t.getTxnDate())));
        this.rows = spendByMonth.getOrDefault(month, List.of());
    }

    static InsightsPageDto page(Input in) {
        return new InsightsPageMath(in).build();
    }

    /** The page's answers with the facts each was written from. */
    static List<Answer> answers(Input in) {
        InsightsPageMath math = new InsightsPageMath(in);
        math.build();
        return math.answers;
    }

    private List<InsightsAnswer> shown(List<Answer> written) {
        answers = List.copyOf(written);
        return answers.stream().map(a -> new InsightsAnswer(a.id().name(), a.question(), a.answer())).toList();
    }

    /** For someone with no spending in any month. No month either, whichever was asked for: the page then offers
     *  a first statement instead of an empty month. */
    static InsightsPageDto nothingYet() {
        return new InsightsPageDto(State.EMPTY, null, "No spending yet.", null, BigDecimal.ZERO, null, null, null, null,
                null, null, null, List.of(), List.of(), List.of(), false);
    }

    /** "A statement is missing for 10 to 19 November.", from every account's gaps; null when none touches the month. */
    static String missingStatements(YearMonth month, List<StatementCoverageAnalyzer.CoverageGap> gaps) {
        List<int[]> spans = new ArrayList<>();
        gaps.stream().filter(g -> !g.gapStart().isAfter(month.atEndOfMonth()) && !g.gapEnd().isBefore(month.atDay(1)))
                .map(g -> new int[] {g.gapStart().isBefore(month.atDay(1)) ? 1 : g.gapStart().getDayOfMonth(),
                        g.gapEnd().isAfter(month.atEndOfMonth()) ? month.lengthOfMonth() : g.gapEnd().getDayOfMonth()})
                .sorted(Comparator.comparingInt((int[] s) -> s[0]))
                .forEach(s -> {
                    int[] last = spans.isEmpty() ? null : spans.get(spans.size() - 1);
                    if (last != null && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]);
                    else spans.add(s);
                });
        if (spans.isEmpty()) return null;
        List<String> days = spans.stream().map(s -> s[0] == s[1] ? "" + s[0] : s[0] + " to " + s[1]).toList();
        String all = days.size() == 1 ? days.get(0)
                : String.join(", ", days.subList(0, days.size() - 1)) + " and " + days.get(days.size() - 1);
        return (days.size() == 1 ? "A statement is" : "Statements are") + " missing for " + all + " "
                + month.format(MONTH) + ".";
    }

    private InsightsPageDto build() {
        BigDecimal total = in.netting().spendTotal(rows);
        List<Refund> refunds = moneyBack();
        List<InsightsMoneyBack> moneyBack = refunds.stream().map(Refund::words).toList();
        LocalDate from = in.covered() == null ? null : in.covered().from();
        LocalDate through = in.covered() == null ? null : in.covered().through();
        if (total.signum() == 0) {
            return new InsightsPageDto(State.EMPTY, month.toString(), "No spending in " + name(month) + ".", null, total,
                    null, null, from, through, null, null, null, moneyBack, List.of(), List.of(), false);
        }

        List<YearMonth> earlier = comparisonMonths();
        InsightsSmallPayments small = smallPayments();
        if (earlier.isEmpty()) {
            List<Fact> facts = stoodOut();
            Fact dominant = facts.stream().filter(f -> f.dominant).findFirst().orElse(null);
            String headline;
            if (small != null) headline = withoutStop(small.headline()) + " " + firstMonthPeriod() + ".";
            else if (dominant != null) headline = withoutStop(dominant.text) + " " + firstMonthPeriod() + ".";
            else headline = "You spent " + Rupees.format(total) + " " + firstMonthPeriod() + " across " + payments(paymentCount(rows)) + ".";
            List<String> shown = facts.stream().filter(f -> small != null || !f.dominant)
                    .map(f -> f.text).limit(STOOD_OUT_MAX).toList();
            return new InsightsPageDto(State.FIRST, month.toString(), headline, null, total, null, null, from, through,
                    null, null, small, moneyBack, shown, shown(oneMonthQuestions(total, refunds)), false);
        }

        if (!isWhole(month)) {
            boolean soFar = month.equals(YearMonth.from(in.today()));
            String headline = soFar ? "You've spent " + Rupees.format(total) + " in " + name(month) + " so far."
                    : "You spent " + Rupees.format(total) + " in the part of " + name(month) + " your statements cover.";
            YearMonth full = spendByMonth.keySet().stream().filter(this::hasPurchase).filter(this::isWhole)
                    .max(Comparator.naturalOrder()).orElse(null);
            return new InsightsPageDto(State.UNFINISHED, month.toString(), headline, null, total,
                    full == null ? null : full.toString(),
                    full == null ? null : name(full) + " is your latest full month.",
                    from, through, null, null, small, moneyBack, List.of(), shown(oneMonthQuestions(total, refunds)), false);
        }

        InsightsComparison comparison = comparison(earlier);
        return new InsightsPageDto(earlier.size() == 1 ? State.COMPARE_ONE : State.COMPARE, month.toString(),
                comparisonHeadline(comparison, earlier), comparisonReason(comparison), total, null, null, from, through,
                null, comparison, small, moneyBack, List.of(), shown(comparisonQuestions(comparison, earlier)), false);
    }

    // ---- which months

    /** A month still running is never whole, even when a statement downloaded early is printed to its end. */
    private boolean isWhole(YearMonth m) {
        return !m.atEndOfMonth().isAfter(in.today()) && in.wholeMonth().test(m);
    }

    private boolean hasPurchase(YearMonth m) {
        return spendByMonth.getOrDefault(m, List.of()).stream().anyMatch(t -> t.getTxnType() == Transaction.Type.EXPENSE);
    }

    /** The newest whole months with a purchase before this one, at most three, oldest first. */
    private List<YearMonth> comparisonMonths() {
        return spendByMonth.keySet().stream().filter(m -> m.isBefore(month)).filter(this::hasPurchase)
                .sorted(Comparator.reverseOrder()).filter(this::isWhole).limit(MAX_COMPARISON_MONTHS)
                .sorted().toList();
    }

    // ---- the comparison

    /** One category in the month and in each comparison month. */
    private record Side(BigDecimal amount, List<Transaction> purchases) {}

    private InsightsComparison comparison(List<YearMonth> earlier) {
        List<Transaction> now = withoutCardBills(rows);
        List<List<Transaction>> before = earlier.stream().map(m -> withoutCardBills(spendByMonth.get(m))).toList();
        BigDecimal n = BigDecimal.valueOf(earlier.size());

        Map<UUID, BigDecimal> nowBy = in.netting().spendByCategoryId(now);
        List<Map<UUID, BigDecimal>> beforeBy = before.stream().map(in.netting()::spendByCategoryId).toList();
        Set<UUID> ids = new LinkedHashSet<>(nowBy.keySet());
        beforeBy.forEach(m -> ids.addAll(m.keySet()));

        BigDecimal current = rupees(sum(nowBy.values()));
        BigDecimal average = rupees(beforeBy.stream().map(m -> sum(m.values())).reduce(BigDecimal.ZERO, BigDecimal::add)
                .divide(n, 6, RoundingMode.HALF_UP));
        BigDecimal difference = current.subtract(average);

        List<InsightsStep> steps = new ArrayList<>();
        for (UUID id : ids) {
            BigDecimal mine = nowBy.getOrDefault(id, BigDecimal.ZERO);
            BigDecimal usual = beforeBy.stream().map(m -> m.getOrDefault(id, BigDecimal.ZERO))
                    .reduce(BigDecimal.ZERO, BigDecimal::add).divide(n, 6, RoundingMode.HALF_UP);
            BigDecimal change = rupees(mine).subtract(rupees(usual));
            if (change.abs().compareTo(STEP_MIN_RUPEES) < 0) continue;
            // Not "nothing spent": a payment that was refunded in full was still a payment there.
            boolean isNew = before.stream().flatMap(List::stream)
                    .noneMatch(t -> t.getTxnType() == Transaction.Type.EXPENSE && Objects.equals(t.getCategoryId(), id));
            steps.add(step(id, rupees(mine), rupees(usual), change, isNew,
                    ofCategory(now, id), before.stream().map(m -> ofCategory(m, id)).toList(), earlier));
        }
        steps.sort(Comparator.comparing((InsightsStep s) -> s.change().abs()).reversed()
                .thenComparing(InsightsStep::category).thenComparing(s -> String.valueOf(s.categoryId())));
        List<InsightsStep> shown = List.copyOf(steps.subList(0, Math.min(MAX_STEPS, steps.size())));
        BigDecimal rest = difference.subtract(sum(shown.stream().map(InsightsStep::change).toList()));
        return new InsightsComparison(earlier.stream().map(YearMonth::toString).toList(), averageLabel(earlier), average,
                current, difference, cardBillsNote(earlier), shown, rest);
    }

    private List<Transaction> withoutCardBills(List<Transaction> monthRows) {
        return monthRows.stream().filter(t -> !CardBills.isCardBill(t, in.categories())).toList();
    }

    private String cardBillsNote(List<YearMonth> earlier) {
        List<Transaction> bills = rows.stream().filter(t -> CardBills.isCardBill(t, in.categories())).toList();
        BigDecimal paid = rupees(sum(bills.stream().map(in.netting()::spendAmount).toList()));
        if (paid.signum() > 0) return "Card bills of " + Rupees.format(paid) + " are not compared.";
        boolean before = earlier.stream().flatMap(m -> spendByMonth.get(m).stream())
                .anyMatch(t -> CardBills.isCardBill(t, in.categories()));
        return before ? "Card bills are not compared." : null;
    }

    private static List<Transaction> ofCategory(List<Transaction> monthRows, UUID id) {
        return monthRows.stream().filter(t -> Objects.equals(t.getCategoryId(), id)).toList();
    }

    private InsightsStep step(UUID id, BigDecimal current, BigDecimal average, BigDecimal change, boolean isNew,
                              List<Transaction> now, List<List<Transaction>> before, List<YearMonth> earlier) {
        Why why = isNew ? null : why(change, now, before, earlier);
        if (why != null) whys.put(id, why);
        List<Transaction> payments = now.stream()
                .filter(t -> !t.isMadeByLedger() && in.netting().spendAmount(t).signum() != 0)
                .sorted(Comparator.comparing(Transaction::getTxnDate).reversed()
                        .thenComparing(in.netting()::spendAmount, Comparator.reverseOrder()))
                .toList();
        List<InsightsPaymentRow> shown = payments.stream().limit(MAX_STEP_PAYMENTS)
                .map(t -> new InsightsPaymentRow(t.getId(), t.getTxnDate(), nameOf(t), in.netting().spendAmount(t))).toList();
        return new InsightsStep(id, categoryName(id), change, current, average, isNew, why == null ? null : why.reason(), why == null ? null : why.figures(),
                payees(change, now, before), payments.size(), shown);
    }

    /** @param usualPayments, usualEach the earlier months' averages
     *  @param largest the month's largest payment, only when it is the reason for a rise */
    private record Why(String reason, String figures, int payments, double usualPayments, double each, double usualEach,
                       BigDecimal largest) {}

    /** The reason and the figures behind it, or null when the figures do not make one clear. */
    private Why why(BigDecimal change, List<Transaction> now, List<List<Transaction>> before, List<YearMonth> earlier) {
        List<BigDecimal> mine = purchaseAmounts(now);
        List<List<BigDecimal>> theirs = before.stream().map(this::purchaseAmounts).toList();
        double usualCount = theirs.stream().mapToInt(List::size).average().orElse(0);
        double usualSum = theirs.stream().mapToDouble(l -> sum(l).doubleValue()).average().orElse(0);
        if (mine.isEmpty() || usualCount == 0 || usualSum == 0) return null;
        double each = sum(mine).doubleValue() / mine.size();
        double usualEach = usualSum / usualCount;
        double countRatio = mine.size() / usualCount;
        double eachRatio = each / usualEach;
        boolean rise = change.signum() > 0;

        // The month's largest payment is a reason only for what it adds to the usual largest one: rent of
        // 20,000 that is paid every month explains nothing.
        double usualLargest = theirs.stream().mapToDouble(l -> largest(l).doubleValue()).average().orElse(0);
        double larger = largest(mine).doubleValue() - usualLargest;
        // One payment a month, before and now: its price changed, and "one large payment" would hide that.
        boolean onePaymentMonths = mine.size() == 1 && Math.abs(usualCount - 1) < 0.1;
        String reason = null;
        boolean oneLarge = !onePaymentMonths && (rise ? larger : -larger) >= ONE_PAYMENT_SHARE.doubleValue() * change.abs().doubleValue();
        if (oneLarge) {
            reason = rise ? "One large payment made the difference."
                    : "One large payment " + (earlier.size() == 1 ? "in " + name(earlier.get(0)) : "earlier") + " made the difference.";
        } else if (rise && countRatio >= 1.3 && eachRatio < 1.1) {
            reason = "More often, not more expensive.";
        } else if (rise && eachRatio >= 1.1 && countRatio < 1.1) {
            reason = "More expensive, not more often.";
        } else if (rise && countRatio >= 1.3 && eachRatio >= 1.1) {
            reason = "More payments, and each was larger.";
        } else if (!rise && countRatio <= 0.7 && eachRatio > 0.9 && eachRatio < 1.1) {
            reason = "Less often, about the same price.";
        } else if (!rise && eachRatio <= 0.9 && countRatio > 0.9 && countRatio < 1.1) {
            reason = "Less expensive, about as often.";
        } else if (!rise && countRatio <= 0.7 && eachRatio <= 0.9) {
            reason = "Fewer payments, and each was smaller.";
        }
        if (reason == null) return null;

        String usual = earlier.size() == 1 ? theirs.get(0).size() + " in " + name(earlier.get(0)) : "average " + count(usualCount);
        String eachNow = Rupees.format(BigDecimal.valueOf(each)), eachBefore = Rupees.format(BigDecimal.valueOf(usualEach));
        String moved = eachNow.equals(eachBefore) ? "the same as before" : (each > usualEach ? "up from " : "down from ") + eachBefore;
        return new Why(reason, payments(mine.size()) + ", " + usual + ". Each was about " + eachNow + ", " + moved + ".",
                mine.size(), usualCount, each, usualEach, oneLarge && rise ? largest(mine) : null);
    }

    /** What each purchase cost after refunds and other people's shares; the People ledger's own rows are not payments. */
    private List<BigDecimal> purchaseAmounts(List<Transaction> categoryRows) {
        return categoryRows.stream().filter(this::isPayment).map(in.netting()::spendAmount).toList();
    }

    private boolean isPayment(Transaction t) {
        return t.getTxnType() == Transaction.Type.EXPENSE && !t.isMadeByLedger() && in.netting().spendAmount(t).signum() > 0;
    }

    private int paymentCount(List<Transaction> monthRows) {
        return (int) monthRows.stream().filter(this::isPayment).count();
    }

    /** The payees that moved most in the step's direction, then the rest of the step. */
    private List<InsightsAmountRow> payees(BigDecimal change, List<Transaction> now, List<List<Transaction>> before) {
        BigDecimal n = BigDecimal.valueOf(before.size());
        Map<UUID, List<Transaction>> nowBy = byMerchant(now);
        Map<UUID, List<Transaction>> beforeBy = byMerchant(before.stream().flatMap(List::stream).toList());
        Set<UUID> ids = new LinkedHashSet<>(nowBy.keySet());
        ids.addAll(beforeBy.keySet());
        List<InsightsAmountRow> moved = new ArrayList<>();
        for (UUID id : ids) {
            List<Transaction> mine = nowBy.getOrDefault(id, List.of()), theirs = beforeBy.getOrDefault(id, List.of());
            BigDecimal by = rupees(spent(mine)).subtract(rupees(spent(theirs).divide(n, 6, RoundingMode.HALF_UP)));
            if (by.signum() != change.signum()) continue;
            List<Transaction> both = new ArrayList<>(mine);
            both.addAll(theirs);
            moved.add(new InsightsAmountRow(merchantName(id, both), by, null));
        }
        moved.sort(Comparator.comparing((InsightsAmountRow r) -> r.amount().abs()).reversed().thenComparing(InsightsAmountRow::name));
        List<InsightsAmountRow> out = new ArrayList<>(moved.subList(0, Math.min(MAX_PAYEES, moved.size())));
        if (out.isEmpty()) return List.of();
        BigDecimal rest = change.subtract(sum(out.stream().map(InsightsAmountRow::amount).toList()));
        if (rest.signum() != 0) out.add(new InsightsAmountRow("Everything else", rest, null));
        return List.copyOf(out);
    }

    /** Grouped as Reports' top merchants: purchases that name one, less the bank's own charges and the
     *  merchants older imports made for payments that name nobody. */
    private Map<UUID, List<Transaction>> byMerchant(List<Transaction> list) {
        Map<UUID, List<Transaction>> groups = list.stream().filter(t -> t.getTxnType() == Transaction.Type.EXPENSE && t.getMerchantId() != null)
                .filter(t -> !BankActivityCategory.namesBanksOwnCharge(t.getDescription()))
                .collect(Collectors.groupingBy(Transaction::getMerchantId, java.util.LinkedHashMap::new, Collectors.toList()));
        groups.entrySet().removeIf(e -> MerchantNames.isRailPayment(merchantName(e.getKey(), e.getValue())));
        return groups;
    }

    // ---- headline

    private String comparisonHeadline(InsightsComparison c, List<YearMonth> earlier) {
        BigDecimal gap = c.difference().abs();
        boolean clear = gap.compareTo(HEADLINE_MIN_RUPEES) >= 0
                && gap.compareTo(c.average().multiply(HEADLINE_MIN_SHARE)) >= 0;
        if (!clear) return name(month) + " was close to " + against(earlier) + ".";
        return "You spent " + Rupees.format(gap) + (c.difference().signum() > 0 ? " more in " : " less in ") + name(month)
                + (earlier.size() == 1 ? " than in " : " than ") + against(earlier) + ".";
    }

    private String comparisonReason(InsightsComparison c) {
        if (c.difference().abs().compareTo(HEADLINE_MIN_RUPEES) < 0
                || c.difference().abs().compareTo(c.average().multiply(HEADLINE_MIN_SHARE)) < 0) return null;
        boolean rise = c.difference().signum() > 0;
        InsightsStep top = c.steps().stream().filter(s -> s.change().signum() == c.difference().signum()).findFirst().orElse(null);
        if (top == null) return null;
        BigDecimal share = top.change().divide(c.difference(), 6, RoundingMode.HALF_UP);
        if (share.compareTo(HALF) > 0 && share.compareTo(BigDecimal.ONE) <= 0) {
            return "Over half of the " + (rise ? "rise" : "drop") + " was " + top.category() + ".";
        }
        return "The biggest " + (rise ? "rise" : "drop") + " was " + top.category() + ", " + (rise ? "up " : "down ")
                + Rupees.format(top.change()) + ".";
    }

    private String against(List<YearMonth> earlier) {
        return earlier.size() == 1 ? name(earlier.get(0)) : "your " + averageLabel(earlier);
    }

    private String averageLabel(List<YearMonth> earlier) {
        return earlier.size() == 1 ? name(earlier.get(0)) : earlier.size() + "-month average";
    }

    private String firstMonthPeriod() {
        if (isWhole(month)) return "in " + name(month);
        var c = in.covered();
        if (c == null || (c.from().equals(month.atDay(1)) && c.through().equals(month.atEndOfMonth()))) {
            return "in the part of " + name(month) + " your statements cover";
        }
        if (c.from().equals(c.through())) return "on " + c.from().format(DAY_MONTH);
        return "between " + c.from().getDayOfMonth() + " and " + c.through().format(DAY_MONTH);
    }

    // ---- small payments

    private InsightsSmallPayments smallPayments() {
        List<Transaction> small = rows.stream().filter(this::isPayment)
                .filter(t -> t.getAmount().compareTo(SMALL_PAYMENT_BELOW) < 0)
                .filter(t -> PaymentMethodClassifier.classify(t, in.accountTypes().get(t.getAccountId())) == PaymentMethod.UPI)
                .toList();
        BigDecimal total = rupees(spent(small));
        if (small.size() < SMALL_MIN_COUNT || spent(small).compareTo(SMALL_MIN_TOTAL) < 0) return null;

        List<Transaction> people = small.stream().filter(this::isPerson).toList();
        // Only a payee known to be a business is named: one we are not sure about may be a person.
        Map<UUID, List<Transaction>> shops = byMerchant(small.stream()
                .filter(t -> !isPerson(t) && t.getCounterpartyType() == CounterpartyType.BUSINESS).toList());
        List<Map.Entry<UUID, List<Transaction>>> named = shops.entrySet().stream().filter(e -> e.getValue().size() >= 2)
                .sorted(Comparator.comparing((Map.Entry<UUID, List<Transaction>> e) -> spent(e.getValue())).reversed()
                        .thenComparing(e -> e.getKey().toString()))
                .limit(SMALL_MAX_SHOPS).toList();
        List<InsightsAmountRow> out = new ArrayList<>();
        for (var e : named) out.add(new InsightsAmountRow(merchantName(e.getKey(), e.getValue()), rupees(spent(e.getValue())), e.getValue().size()));
        if (!people.isEmpty()) out.add(new InsightsAmountRow("People", rupees(spent(people)), people.size()));
        Set<Transaction> placed = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        named.forEach(e -> placed.addAll(e.getValue()));
        placed.addAll(people);
        List<Transaction> others = small.stream().filter(t -> !placed.contains(t)).toList();
        BigDecimal rest = total.subtract(sum(out.stream().map(InsightsAmountRow::amount).toList()));
        if (!others.isEmpty()) {
            boolean allShops = others.stream().allMatch(t -> t.getCounterpartyType() == CounterpartyType.BUSINESS);
            out.add(new InsightsAmountRow(allShops ? "Other shops" : "Other payments", rest, others.size()));
        } else if (rest.signum() != 0) {
            // Nothing else to carry the rounding: the largest row takes the rupee.
            InsightsAmountRow first = out.get(0);
            out.set(0, new InsightsAmountRow(first.name(), first.amount().add(rest), first.count()));
        }
        return new InsightsSmallPayments(small.size(), total,
                small.size() + " small payments added up to " + Rupees.format(total) + ".",
                "UPI payments under " + Rupees.format(SMALL_PAYMENT_BELOW) + " each.", List.copyOf(out));
    }

    private boolean isPerson(Transaction t) {
        return t.getCounterpartyType() == CounterpartyType.PERSON
                || (t.getCounterpartyKey() != null && in.givenNames().containsKey(t.getCounterpartyKey()));
    }

    // ---- what stood out

    private record Fact(String text, boolean dominant) {}

    private List<Fact> stoodOut() {
        List<Fact> facts = new ArrayList<>();
        List<Transaction> payments = rows.stream().filter(this::isPayment).toList();
        Transaction dominant = null;
        BigDecimal best = BigDecimal.ZERO;
        Map<UUID, List<Transaction>> byCategory = new HashMap<>();
        for (Transaction t : payments) {
            if (!CardBills.isCardBill(t, in.categories())) byCategory.computeIfAbsent(t.getCategoryId(), k -> new ArrayList<>()).add(t);
        }
        for (List<Transaction> list : byCategory.values()) {
            if (list.size() < DOMINANT_MIN_PAYMENTS) continue;
            Transaction top = list.stream().max(Comparator.comparing(in.netting()::spendAmount)).orElseThrow();
            BigDecimal amount = in.netting().spendAmount(top);
            if (amount.compareTo(HEADLINE_MIN_RUPEES) >= 0 && amount.compareTo(spent(list).multiply(HALF)) > 0
                    && amount.compareTo(best) > 0) {
                dominant = top;
                best = amount;
            }
        }
        if (dominant != null) {
            facts.add(new Fact("One payment of " + Rupees.format(best) + " was most of your " + categoryName(dominant.getCategoryId()) + ".", true));
        }
        Often often = mostOften(payments);
        if (often != null) facts.add(new Fact(often.words(), false));

        List<Transaction> cash = payments.stream()
                .filter(t -> PaymentMethodClassifier.classify(t, in.accountTypes().get(t.getAccountId())) == PaymentMethod.CASH).toList();
        if (!cash.isEmpty()) {
            facts.add(new Fact("You took out " + Rupees.format(spent(cash)) + " in cash, in " + cash.size()
                    + (cash.size() == 1 ? " withdrawal" : " withdrawals") + ". Your statement cannot show what it paid for.", false));
        }
        Transaction largest = payments.stream().max(Comparator.comparing(in.netting()::spendAmount)).orElse(null);
        // Neither already said above, nor a withdrawal: that has its own line.
        if (largest != null && largest != dominant && !cash.contains(largest)) {
            facts.add(new Fact("Your largest payment was " + Rupees.format(in.netting().spendAmount(largest)) + withPayee(" to ", largest)
                    + " on " + largest.getTxnDate().format(DAY_MONTH) + ".", false));
        }
        return facts;
    }

    private record Often(String name, int count, BigDecimal total) {
        String words() {
            return "You paid " + name + " most often: " + payments(count) + ", " + Rupees.format(total) + " in all.";
        }
    }

    /** The shop paid most often, five payments or more; never a person. */
    private Often mostOften(List<Transaction> payments) {
        return byMerchant(payments.stream().filter(t -> !isPerson(t)).toList()).entrySet().stream()
                .filter(e -> e.getValue().size() >= MOST_OFTEN_MIN)
                .max(Comparator.comparingInt((Map.Entry<UUID, List<Transaction>> e) -> e.getValue().size())
                        .thenComparing(e -> spent(e.getValue())))
                .map(e -> new Often(merchantName(e.getKey(), e.getValue()), e.getValue().size(), spent(e.getValue())))
                .orElse(null);
    }

    // ---- money came back

    /** @param payee   null when the statement does not name one
     *  @param outOf   what was paid, when this is only part of it; else null */
    private record Refund(InsightsMoneyBack words, String payee, BigDecimal arrived, BigDecimal outOf) {}

    private List<Refund> moneyBack() {
        Map<UUID, Transaction> purchases = new HashMap<>();
        for (Transaction t : in.spendRows()) {
            if (t.getId() != null && t.getTxnType() == Transaction.Type.EXPENSE && !t.isMadeByLedger()) purchases.put(t.getId(), t);
        }
        Map<UUID, List<Transaction>> refunds = in.allRows().stream()
                .filter(t -> t.getRefundOfTransactionId() != null && t.getIsDuplicateOf() == null)
                .filter(t -> t.getReconciliationStatus() == Transaction.ReconciliationStatus.REFUND
                        || t.getReconciliationStatus() == Transaction.ReconciliationStatus.REVERSAL)
                .filter(t -> purchases.containsKey(t.getRefundOfTransactionId()) && !t.getTxnDate().isAfter(in.today()))
                .collect(Collectors.groupingBy(Transaction::getRefundOfTransactionId));

        record Back(Transaction purchase, BigDecimal arrived, BigDecimal soFar, LocalDate last) {}
        List<Back> backs = new ArrayList<>();
        refunds.forEach((id, list) -> {
            List<Transaction> arrived = list.stream().filter(t -> YearMonth.from(t.getTxnDate()).equals(month)).toList();
            BigDecimal amount = sum(arrived.stream().map(Transaction::getAmount).toList());
            if (amount.compareTo(MONEY_BACK_MIN) < 0) return;
            LocalDate last = arrived.stream().map(Transaction::getTxnDate).max(Comparator.naturalOrder()).orElseThrow();
            BigDecimal soFar = sum(list.stream().filter(t -> !t.getTxnDate().isAfter(last)).map(Transaction::getAmount).toList());
            backs.add(new Back(purchases.get(id), amount, soFar, last));
        });
        return backs.stream().sorted(Comparator.comparing(Back::arrived).reversed().thenComparing(Back::last)
                        .thenComparing(b -> b.purchase().getId().toString()))
                .limit(MONEY_BACK_MAX).map(b -> {
                    Transaction p = b.purchase();
                    boolean full = b.soFar().compareTo(p.getAmount()) >= 0;
                    boolean wholeAtOnce = full && b.arrived().compareTo(p.getAmount()) >= 0;
                    YearMonth paidIn = YearMonth.from(p.getTxnDate());
                    return new Refund(new InsightsMoneyBack(
                            Rupees.format(b.arrived()) + (wholeAtOnce ? "" : " of " + Rupees.format(p.getAmount())) + " came back" + withPayee(" from ", p) + ".",
                            "Paid " + day(p.getTxnDate()) + ", refunded " + day(b.last()) + ".",
                            full && paidIn.equals(month) ? "It is left out of your " + name(month) + " spending."
                                    : "It is taken off your " + name(paidIn) + " spending."),
                            payeeOf(p), b.arrived(), wholeAtOnce ? null : p.getAmount());
                }).toList();
    }

    // ---- questions

    private List<Answer> comparisonQuestions(InsightsComparison c, List<YearMonth> earlier) {
        List<Answer> out = new ArrayList<>();
        c.steps().stream().filter(s -> s.change().signum() > 0 && !s.newThisMonth()).findFirst().ifPresent(s -> {
            StringBuilder a = new StringBuilder(s.category() + " was up " + Rupees.format(s.change()) + " from " + against(earlier) + ".");
            if (s.reason() != null) a.append(' ').append(s.reason()).append(' ').append(s.figures());
            if (!s.payees().isEmpty()) {
                InsightsAmountRow top = s.payees().get(0);
                a.append(" The biggest rise was ").append(top.name()).append(", up ").append(Rupees.format(top.amount())).append('.');
            }
            out.add(new Answer(InsightsQuestion.HIGHER, "Why was " + s.category() + " higher?", a.toString(), higherFacts(s, earlier)));
        });
        List<InsightsStep> down = c.steps().stream().filter(s -> s.change().signum() < 0).limit(3).toList();
        if (!down.isEmpty()) {
            String list = joined(down, s -> s.category() + (s == down.get(0) ? " was down " : " ") + Rupees.format(s.change()));
            InsightAnswerFacts facts = facts();
            facts.earlier(against(earlier));
            down.forEach(s -> facts.rupees(facts.category(s.categoryId(), s.category()), InsightAnswerFacts.CHANGE, s.change()));
            out.add(new Answer(InsightsQuestion.LOWER, "What went down?",
                    list + (down.size() > 1 ? "," : "") + " from " + against(earlier) + ".", facts.sheet()));
        }
        List<InsightsStep> fresh = c.steps().stream().filter(InsightsStep::newThisMonth).limit(3).toList();
        if (!fresh.isEmpty()) {
            List<String> names = earlier.stream().map(this::name).toList();
            String months = names.size() == 1 ? names.get(0)
                    : String.join(", ", names.subList(0, names.size() - 1)) + " or " + names.get(names.size() - 1);
            InsightAnswerFacts facts = facts();
            facts.earlier(months);
            fresh.forEach(s -> facts.rupees(facts.category(s.categoryId(), s.category()), "this_month", s.current()));
            out.add(new Answer(InsightsQuestion.NEW, "What was new?", joined(fresh, s -> s.category() + ", " + Rupees.format(s.current()))
                    + ". You had no payments there in " + months + ".", facts.sheet()));
        }
        return List.copyOf(out);
    }

    private InsightAnswerFacts facts() {
        return new InsightAnswerFacts(month, in.categories());
    }

    private FactSheet higherFacts(InsightsStep s, List<YearMonth> earlier) {
        InsightAnswerFacts facts = facts();
        facts.earlier(against(earlier));
        String category = facts.category(s.categoryId(), s.category());
        facts.rupees(category, InsightAnswerFacts.CHANGE, s.change());
        Why why = whys.get(s.categoryId());
        if (why != null) {
            String when = earlier.size() == 1 ? " in " + name(earlier.get(0)) : " before";
            String usual = count(why.usualPayments());
            facts.payments(category, why.payments()).before(category, InsightAnswerFacts.PAYMENTS_BEFORE, Unit.COUNT,
                    new BigDecimal(usual), // as shown: 4.96 reads "5", and 5 is then not "up from" it
                    earlier.size() == 1 ? usual + (usual.equals("1") ? " payment" : " payments") + when
                            : "an average of " + usual + (usual.equals("1") ? " payment" : " payments") + " a month");
            BigDecimal each = BigDecimal.valueOf(why.each()), eachBefore = BigDecimal.valueOf(why.usualEach());
            facts.rupees(category, InsightAnswerFacts.EACH, each);
            if (!Rupees.format(each).equals(Rupees.format(eachBefore))) {
                facts.before(category, InsightAnswerFacts.EACH_BEFORE, Unit.RUPEES, eachBefore, Rupees.format(eachBefore) + when);
            }
            if (why.largest() != null) facts.rupees(category, InsightAnswerFacts.LARGEST, why.largest());
        }
        if (!s.payees().isEmpty()) {
            InsightsAmountRow top = s.payees().get(0);
            facts.rupees(facts.payee(top.name()), InsightAnswerFacts.CHANGE, top.amount());
        }
        return facts.sheet();
    }

    private List<Answer> oneMonthQuestions(BigDecimal total, List<Refund> refunds) {
        List<Answer> out = new ArrayList<>();
        List<Map.Entry<UUID, BigDecimal>> top = in.netting().spendByCategoryId(rows).entrySet().stream()
                .filter(e -> e.getValue().signum() > 0)
                .sorted(Map.Entry.<UUID, BigDecimal>comparingByValue().reversed().thenComparing(e -> categoryName(e.getKey())))
                .limit(3).toList();
        InsightAnswerFacts most = facts().rupees(AiInsightFacts.MONTH.id(), "total", total);
        top.forEach(e -> most.rupees(most.category(e.getKey(), categoryName(e.getKey())), "this_month", e.getValue()));
        if (top.size() == 1) {
            out.add(new Answer(InsightsQuestion.MOST_GO, "Where did the most go?", "All " + Rupees.format(total) + " went to " + categoryName(top.get(0).getKey()) + ".", most.sheet()));
        } else if (!top.isEmpty()) {
            String next = joined(top.subList(1, top.size()), e -> categoryName(e.getKey()) + ", " + Rupees.format(e.getValue()));
            out.add(new Answer(InsightsQuestion.MOST_GO, "Where did the most go?", categoryName(top.get(0).getKey()) + " took the most: "
                    + Rupees.format(top.get(0).getValue()) + " of " + Rupees.format(total) + ". Next: " + next + ".", most.sheet()));
        }
        Often often = mostOften(rows.stream().filter(this::isPayment).toList());
        if (often != null) {
            InsightAnswerFacts facts = facts();
            String payee = facts.payee(often.name());
            out.add(new Answer(InsightsQuestion.MOST_OFTEN, "Who did I pay most often?", often.words(),
                    facts.payments(payee, often.count()).rupees(payee, "total", often.total()).sheet()));
        }
        if (!refunds.isEmpty()) {
            InsightAnswerFacts facts = facts();
            for (Refund r : refunds) {
                String payee = facts.payee(r.payee() == null ? "a purchase" : r.payee());
                facts.rupees(payee, "came_back", r.arrived());
                if (r.outOf() != null) facts.rupees(payee, InsightAnswerFacts.PAID, r.outOf());
            }
            out.add(new Answer(InsightsQuestion.MONEY_BACK, "What came back?",
                    refunds.stream().map(r -> r.words().headline()).collect(Collectors.joining(" ")), facts.sheet()));
        }
        return List.copyOf(out);
    }

    // ---- words and figures

    private String categoryName(UUID id) {
        Category c = id == null ? null : in.categories().get(id);
        return c == null || c.getName() == null ? "Uncategorized" : c.getName();
    }

    private String merchantName(UUID id, List<Transaction> payments) {
        return AdvancedReportService.merchantName(in.merchantNames().getOrDefault(id, "Unknown"), payments, in.givenNames());
    }

    /** What a list calls a payment: who was paid, else the bank's own line. */
    private String nameOf(Transaction t) {
        String payee = payeeOf(t);
        return payee != null ? payee : ReportService.spendLabel(t);
    }

    /** " to Sample Homes", or nothing: a sentence never offers a rail or a raw bank line as who was paid. */
    private String withPayee(String word, Transaction t) {
        String payee = payeeOf(t);
        return payee == null ? "" : word + payee;
    }

    private String payeeOf(Transaction t) {
        if (t.getMerchantId() != null && in.merchantNames().containsKey(t.getMerchantId())
                && !BankActivityCategory.namesBanksOwnCharge(t.getDescription())) {
            String name = merchantName(t.getMerchantId(), List.of(t));
            if (!MerchantNames.isRailPayment(name)) return name;
        }
        return t.getCounterpartyKey() == null ? null : in.givenNames().get(t.getCounterpartyKey());
    }

    /** A month as a sentence names it; with its year when it is a year or more from the page's month. */
    private String name(YearMonth m) {
        return m.format(Math.abs(java.time.temporal.ChronoUnit.MONTHS.between(m, month)) >= 12 ? MONTH_YEAR : MONTH);
    }

    private String day(LocalDate d) {
        return d.format(Math.abs(java.time.temporal.ChronoUnit.MONTHS.between(YearMonth.from(d), month)) >= 12 ? SHORT_DAY_YEAR : SHORT_DAY);
    }

    private static String payments(int n) { return n + (n == 1 ? " payment" : " payments"); }

    /** 19, 4.5, 0.7: one decimal only while the number is small enough for it to matter. */
    private static String count(double n) {
        BigDecimal v = BigDecimal.valueOf(n).setScale(n < 10 ? 1 : 0, RoundingMode.HALF_UP).stripTrailingZeros();
        return v.toPlainString();
    }

    private static String withoutStop(String sentence) {
        return sentence.substring(0, sentence.length() - 1);
    }

    private static <T> String joined(List<T> items, Function<T, String> text) {
        List<String> parts = items.stream().map(text).toList();
        if (parts.size() == 1) return parts.get(0);
        return String.join("; ", parts.subList(0, parts.size() - 1)) + " and " + parts.get(parts.size() - 1);
    }

    private BigDecimal spent(List<Transaction> list) {
        return sum(list.stream().map(in.netting()::spendAmount).toList());
    }

    private static BigDecimal largest(List<BigDecimal> amounts) {
        return amounts.stream().max(Comparator.naturalOrder()).orElse(BigDecimal.ZERO);
    }

    private static BigDecimal sum(Collection<BigDecimal> amounts) {
        return amounts.stream().reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal rupees(BigDecimal v) {
        return v.setScale(0, RoundingMode.HALF_UP);
    }
}
