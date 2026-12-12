package com.finora.service;

import com.finora.dto.MoneyFlowDto;
import com.finora.dto.MonthReachDto;
import com.finora.entity.Category;
import com.finora.entity.Transaction;
import com.finora.util.CounterpartyIdentity;
import com.finora.util.PayeeJoins;

import java.math.BigDecimal;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** One month's transactions to its {@link MoneyFlowDto}. The totals are {@link ReportService#totalsOf}'s. */
final class MoneyFlowBuilder {

    private static final String UNCATEGORIZED = "Uncategorized";

    private MoneyFlowBuilder() {}

    /**
     * @param reportable the month's rows, already through {@code ReportRows.reportable}
     * @param refunds    the netting every report uses; this month's unlinked refunds are added here
     */
    static MoneyFlowDto build(YearMonth month, List<Transaction> reportable, RefundNetting refunds, FlowTotals.Context flow,
                              PayeeJoins joins, Map<UUID, Category> categoriesById, MonthReachDto reach) {
        ReportService.RangeTotals totals = ReportService.totalsOf(reportable, refunds, flow);
        List<Transaction> counted = RefundNetting.excludingInvestmentTransfers(reportable);
        RefundNetting spend = refunds.withUnlinkedOffsets(reportable, flow);
        BigDecimal invested = reportable.stream()
                .filter(t -> t.getReconciliationStatus() == Transaction.ReconciliationStatus.INVESTMENT_TRANSFER
                        && t.getTxnType() == Transaction.Type.EXPENSE)
                .map(refunds::reportableAmount).reduce(BigDecimal.ZERO, BigDecimal::add);

        MoneyFlowMath.Shown shown = MoneyFlowMath.shown(totals.income(), totals.expense(), totals.unresolvedInflow(), invested);
        return new MoneyFlowDto(month.toString(),
                MoneyFlowMath.result(shown, answerCouldMoveCounted(counted, flow, joins)), reach,
                totals.income(), totals.expense(), totals.income().subtract(totals.expense()),
                totals.unresolvedInflow(), totals.unresolvedInflowCount(), totals.unresolvedTopReason(),
                invested, shown, categories(counted, spend, categoriesById, shown.expense()));
    }

    /**
     * What a stretch of time came to, for the places that say it in words without the rest of a
     * {@link MoneyFlowDto}: Advanced Reports, whose periods span months, and the health score.
     *
     * @param counted the stretch's rows, investments left out
     */
    static MoneyFlowMath.MoneyFlowResult resultOf(BigDecimal income, BigDecimal expense, BigDecimal uncounted,
                                                  Collection<Transaction> counted, FlowTotals.Context flow, PayeeJoins joins) {
        return MoneyFlowMath.result(MoneyFlowMath.shown(income, expense, uncounted, BigDecimal.ZERO),
                answerCouldMoveCounted(counted, flow, joins));
    }

    /**
     * Whether saying what some uncounted money was could also change money already counted. "Tell us what it
     * is" answers for a sender, every joined spelling of them, so it can when one sender has both: money
     * waiting, and money here that has no answer of its own. Then "at least" would be a promise the next
     * answer breaks. A key that names no one person is never answered for a sender.
     */
    static boolean answerCouldMoveCounted(Collection<Transaction> rows, FlowTotals.Context flow, PayeeJoins joins) {
        Set<String> waiting = new HashSet<>();
        Set<String> movable = new HashSet<>();
        for (Transaction t : rows) {
            if (t.getTxnType() == Transaction.Type.EXPENSE || !CounterpartyIdentity.identifiesOnePayee(t.getCounterpartyKey())) continue;
            String sender = joins.mainOf(t.getCounterpartyKey());
            if (FlowTotals.isUnresolvedInflow(t, flow)) waiting.add(sender);
            else if (t.getInflowKindId() == null) movable.add(sender);
        }
        waiting.retainAll(movable);
        return !waiting.isEmpty();
    }

    private static List<MoneyFlowDto.Category> categories(List<Transaction> counted, RefundNetting spend,
                                                          Map<UUID, Category> categoriesById, long shownExpense) {
        Map<UUID, BigDecimal> paidById = new HashMap<>();
        for (Transaction t : counted) {
            if (t.getTxnType() != Transaction.Type.EXPENSE || t.getAmount() == null) continue;
            paidById.merge(t.getCategoryId(), t.getAmount(), BigDecimal::add);
        }
        // Floored per stored category first, as the total is, and only then are the categories that no longer
        // exist put together: a refund in one must not cancel spending in another.
        Map<UUID, BigDecimal> amounts = new HashMap<>();
        Map<UUID, BigDecimal> paid = new HashMap<>();
        spend.spendByCategoryId(counted).forEach((id, amount) -> {
            if (amount.signum() <= 0) return;
            UUID known = categoriesById.containsKey(id) ? id : null;
            amounts.merge(known, amount, BigDecimal::add);
            paid.merge(known, paidById.getOrDefault(id, BigDecimal.ZERO), BigDecimal::add);
        });
        List<Map.Entry<UUID, BigDecimal>> ordered = new ArrayList<>(amounts.entrySet());
        Comparator<Map.Entry<UUID, BigDecimal>> largestFirst = Map.Entry.comparingByValue(Comparator.reverseOrder());
        ordered.sort(largestFirst
                .thenComparing(e -> nameOf(e.getKey(), categoriesById))
                .thenComparing(Map.Entry::getKey, Comparator.nullsLast(Comparator.naturalOrder())));
        List<Long> shown = MoneyFlowMath.shownParts(ordered.stream().map(Map.Entry::getValue).toList(), shownExpense);

        List<MoneyFlowDto.Category> out = new ArrayList<>();
        for (int i = 0; i < ordered.size(); i++) {
            UUID id = ordered.get(i).getKey();
            BigDecimal amount = ordered.get(i).getValue();
            BigDecimal givenBack = paid.get(id).subtract(amount);
            out.add(new MoneyFlowDto.Category(id, nameOf(id, categoriesById), amount, shown.get(i), givenBack,
                    MoneyFlowMath.rupees(givenBack)));
        }
        return List.copyOf(out);
    }

    private static String nameOf(UUID id, Map<UUID, Category> categoriesById) {
        Category c = id == null ? null : categoriesById.get(id);
        return c == null || c.getName() == null ? UNCATEGORIZED : c.getName();
    }
}
