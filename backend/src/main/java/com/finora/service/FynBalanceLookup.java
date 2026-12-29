package com.finora.service;

import com.finora.accounts.AmountOwedRule;
import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** "What do I have?": the balance the dashboard shows ({@link DashboardService#summarize}), which is bank
 *  accounts and wallets, and the accounts it is made of. Cards and investments are not in it. */
@Service
public class FynBalanceLookup {

    private final DashboardService dashboardService;
    private final AccountRepository accountRepository;
    private final FynCoverageReader coverageReader;
    private final AmountOwedRule amountOwedRule;

    public FynBalanceLookup(DashboardService dashboardService, AccountRepository accountRepository,
                            FynCoverageReader coverageReader, AmountOwedRule amountOwedRule) {
        this.amountOwedRule = amountOwedRule;
        this.dashboardService = dashboardService;
        this.accountRepository = accountRepository;
        this.coverageReader = coverageReader;
    }

    @Transactional(readOnly = true)
    public FynLookupResult answer(UUID userId) {
        List<Account> accounts = accountRepository.findByUserId(userId);
        if (accounts.isEmpty()) return new FynLookupResult(true, "Add a statement to ask me about your spending, budgets and balance.", null);
        List<Account> held = accounts.stream()
                .filter(FynBalanceLookup::counts)
                .sorted(Comparator.comparing(Account::getBalance, Comparator.reverseOrder())
                        .thenComparing(a -> FynCoverageReader.nameOf(a.getName())))
                .toList();
        if (held.isEmpty()) {
            // The dashboard's figure is ₹0 here, which would read as an empty bank account.
            return new FynLookupResult(true, "You don't have a bank account or wallet in Fynora yet, so there's no balance to show.", null);
        }
        Set<UUID> unknown = amountOwedRule.unknownBalanceIds(userId, held);
        List<Account> counted = held.stream().filter(a -> !unknown.contains(a.getId())).toList();
        if (counted.isEmpty()) {
            return new FynLookupResult(true,
                    "I don't know your balance yet. No statement has shown one, and none has been entered.", null);
        }

        BigDecimal balance = dashboardService.summarize(userId).currentBalance();
        Map<UUID, LocalDate> dates = coverageReader.balanceDates(userId, counted);
        // One day for the sum only when every account in it was last seen on that day.
        LocalDate first = dates.get(counted.get(0).getId());
        boolean sameDay = counted.stream().allMatch(a -> Objects.equals(dates.get(a.getId()), first));
        LocalDate through = sameDay ? first : null;

        String sentence = "Your balance is " + FynRupees.of(balance) + (!sameDay ? ". This uses the latest balance from each account."
                : through == null ? "." : " as of " + FynDates.full(through) + ".");
        List<Row> rows = counted.stream().map(a -> new Row(FynCoverageReader.nameOf(a.getName()), a.getBalance(), null, null,
                asOf(dates.get(a.getId())), false)).toList();
        // Told as what is missing, not as a note on the card: it has to be read even where no card is shown.
        String missing = notCounted(held.stream().filter(a -> unknown.contains(a.getId()))
                .map(a -> FynCoverageReader.nameOf(a.getName())).sorted().toList());
        return new FynLookupResult(true, sentence, new FynCard("BALANCE", "Balance", asOf(through), Shape.ROWS, rows,
                List.of(), Row.of("Balance", balance, null), List.of(),
                new FynCoverage(FynCoverage.CoverageStatus.NOT_KNOWN, missing, through, false), coverageReader.today(userId)));
    }

    /** Names the accounts the total leaves out, or null when it leaves out none. */
    private static String notCounted(List<String> names) {
        if (names.isEmpty()) return null;
        if (names.size() == 1) return "The balance of " + names.get(0) + " isn't known, so it isn't in this.";
        String last = names.get(names.size() - 1);
        return "The balances of " + String.join(", ", names.subList(0, names.size() - 1)) + " and " + last
                + " aren't known, so they aren't in this.";
    }

    /** Whether an account is in the balance at all: bank accounts and wallets. */
    static boolean counts(Account a) {
        return a.getAccountType() == Account.Type.SAVINGS || a.getAccountType() == Account.Type.WALLET;
    }

    private static String asOf(LocalDate day) {
        return day == null ? null : "As of " + FynDates.full(day);
    }
}
