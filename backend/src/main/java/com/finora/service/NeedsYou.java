package com.finora.service;

import com.finora.dto.MonthReachDto;
import com.finora.dto.MonthReachDto.BehindAccount;
import com.finora.dto.NeedsYouActionDto;
import com.finora.dto.NeedsYouActionDto.Kind;
import com.finora.entity.Account;
import com.finora.entity.Budget;
import com.finora.entity.Category;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The dashboard's "Needs you" list: one row per kind, in a fixed order, so at most six and none can push another
 * out. The warnings are the ones {@code DashboardService.buildNotifications} writes as sentences, with one thing
 * left out: a card known to owe nothing is not a bill waiting to be paid.
 */
final class NeedsYou {

    private NeedsYou() {}

    private static final int CARD_BILL_DAYS = 7;

    /** One thing of a kind, before they are put in one row. */
    private record Item(String name, LocalDate date, BigDecimal amount, UUID targetId) {}

    private static final Comparator<Item> BY_NAME = Comparator
            .comparing(Item::name, Comparator.nullsLast(Comparator.naturalOrder()))
            .thenComparing(Item::targetId, Comparator.nullsLast(Comparator.naturalOrder()));

    /**
     * @param today             the customer's own date
     * @param unknownAmountOwed accounts and cards whose balance nothing ever stated
     * @param spentThisMonth    this calendar month's spending by category, what a budget is held against
     * @param reach             the reporting month's statements; null when there is no such month
     */
    static List<NeedsYouActionDto> list(LocalDate today, List<Account> accounts, Set<UUID> unknownAmountOwed,
                                        BigDecimal lowBalanceThreshold, List<Budget> budgets,
                                        Map<UUID, BigDecimal> spentThisMonth, Map<UUID, Category> categoriesById,
                                        int paymentsToSort, int duplicates, MonthReachDto reach) {
        List<NeedsYouActionDto> out = new ArrayList<>();
        addRow(out, Kind.CARD_BILL, cardBills(today, accounts, unknownAmountOwed));
        addRow(out, Kind.LOW_BALANCE, lowBalances(accounts, unknownAmountOwed, lowBalanceThreshold));
        addRow(out, Kind.BUDGET_REACHED, budgetsReached(budgets, spentThisMonth, categoriesById));
        if (paymentsToSort > 0) out.add(countOnly(Kind.PAYMENTS_TO_SORT, paymentsToSort));
        if (duplicates > 0) out.add(countOnly(Kind.DUPLICATES, duplicates));
        List<Item> statements = statements(reach);
        addRow(out, Kind.STATEMENT, statements);
        // A hole between two statements names no account, and is still one thing to import.
        if (statements.isEmpty() && reach != null && reach.code() == MonthReachDto.Code.STATEMENTS_MISSING) {
            out.add(countOnly(Kind.STATEMENT, 1));
        }
        return List.copyOf(out);
    }

    private static List<Item> cardBills(LocalDate today, List<Account> accounts, Set<UUID> unknownAmountOwed) {
        return accounts.stream()
                .filter(a -> a.getAccountType() == Account.Type.CREDIT_CARD && a.getDueDate() != null
                        && !a.getDueDate().isBefore(today) && !a.getDueDate().isAfter(today.plusDays(CARD_BILL_DAYS)))
                .map(a -> new Item(a.getName(), a.getDueDate(), unknownAmountOwed.contains(a.getId()) ? null : a.getBalance(), a.getId()))
                .filter(i -> i.amount() == null || i.amount().signum() > 0)
                .sorted(Comparator.comparing(Item::date)
                        .thenComparing(Item::amount, Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(BY_NAME))
                .toList();
    }

    private static List<Item> lowBalances(List<Account> accounts, Set<UUID> unknown, BigDecimal threshold) {
        if (threshold == null) return List.of();
        return accounts.stream()
                .filter(a -> (a.getAccountType() == Account.Type.SAVINGS || a.getAccountType() == Account.Type.WALLET)
                        && !unknown.contains(a.getId()) && a.getBalance().compareTo(threshold) < 0)
                .map(a -> new Item(a.getName(), null, a.getBalance(), a.getId()))
                // One limit for every account, so the lowest balance is the largest shortfall.
                .sorted(Comparator.comparing(Item::amount).thenComparing(BY_NAME))
                .toList();
    }

    private static List<Item> budgetsReached(List<Budget> budgets, Map<UUID, BigDecimal> spentThisMonth,
                                             Map<UUID, Category> categoriesById) {
        return budgets.stream()
                .filter(b -> b.getMonthlyLimit() != null && b.getMonthlyLimit().signum() > 0)
                .map(b -> new Item(nameOf(categoriesById.get(b.getCategoryId())), null,
                        spentThisMonth.getOrDefault(b.getCategoryId(), BigDecimal.ZERO).subtract(b.getMonthlyLimit()),
                        b.getCategoryId()))
                .filter(i -> i.amount().signum() >= 0)
                .sorted(Comparator.comparing(Item::amount, Comparator.reverseOrder()).thenComparing(BY_NAME))
                .toList();
    }

    /** {@code behind} is already earliest first. While the month is going its own statements are not out yet, so only
     *  an account that stops before the month began is missing one. */
    private static List<Item> statements(MonthReachDto reach) {
        if (reach == null) return List.of();
        return reach.behind().stream()
                .filter(b -> reach.code() != MonthReachDto.Code.ONGOING || stopsBeforeTheMonth(b, reach))
                .map(b -> new Item(b.name(), b.through(), null, b.accountId()))
                .toList();
    }

    private static boolean stopsBeforeTheMonth(BehindAccount account, MonthReachDto reach) {
        return reach.through() != null && YearMonth.from(account.through()).isBefore(YearMonth.from(reach.through()));
    }

    private static void addRow(List<NeedsYouActionDto> out, Kind kind, List<Item> items) {
        if (items.isEmpty()) return;
        Item lead = items.get(0);
        out.add(new NeedsYouActionDto(kind, items.size(), lead.name(), lead.date(), lead.amount(), lead.targetId()));
    }

    private static NeedsYouActionDto countOnly(Kind kind, int count) {
        return new NeedsYouActionDto(kind, count, null, null, null, null);
    }

    private static String nameOf(Category category) {
        return category == null ? null : category.getName();
    }
}
