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
import java.util.UUID;
import java.util.stream.Collectors;

/** "What do I have?": the balance the dashboard shows ({@link DashboardService#summarize}), which is bank
 *  accounts and wallets, and the accounts it is made of. Cards and investments are not in it. */
@Service
public class FynBalanceLookup {

    private final DashboardService dashboardService;
    private final AccountRepository accountRepository;
    private final FynCoverageReader coverageReader;

    public FynBalanceLookup(DashboardService dashboardService, AccountRepository accountRepository,
                            FynCoverageReader coverageReader) {
        this.dashboardService = dashboardService;
        this.accountRepository = accountRepository;
        this.coverageReader = coverageReader;
    }

    @Transactional(readOnly = true)
    public FynLookupResult answer(UUID userId) {
        List<Account> accounts = accountRepository.findByUserId(userId);
        if (accounts.isEmpty()) return new FynLookupResult(true, "Add a statement to ask me about your spending, budgets and balance.", null);
        List<Account> counted = accounts.stream()
                .filter(FynBalanceLookup::counts)
                .sorted(Comparator.comparing(Account::getBalance, Comparator.reverseOrder())
                        .thenComparing(a -> FynCoverageReader.nameOf(a.getName())))
                .toList();
        if (counted.isEmpty()) {
            // The dashboard's figure is ₹0 here, which would read as an empty bank account.
            return new FynLookupResult(true, "You don't have a bank account or wallet in Fynora yet, so there's no balance to show.", null);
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
        String missing = counted.stream().filter(a -> !AmountOwedRule.balanceStated(a))
                .map(a -> "No statement shows a balance for your " + FynCoverageReader.nameOf(a.getName())
                        + ". Its figure is money in minus money out, using the payments Fynora has.").collect(Collectors.joining(" "));
        return new FynLookupResult(true, sentence, new FynCard("BALANCE", "Balance", asOf(through), Shape.ROWS, rows,
                List.of(), Row.of("Balance", balance, null), List.of(),
                new FynCoverage(FynCoverage.CoverageStatus.NOT_KNOWN, missing.isEmpty() ? null : missing, through, false), coverageReader.today(userId)));
    }

    /** Whether an account is in the balance at all: bank accounts and wallets. */
    static boolean counts(Account a) {
        return a.getAccountType() == Account.Type.SAVINGS || a.getAccountType() == Account.Type.WALLET;
    }

    private static String asOf(LocalDate day) {
        return day == null ? null : "As of " + FynDates.full(day);
    }
}
