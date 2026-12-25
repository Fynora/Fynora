package com.finora.service;

import com.finora.repository.AccountRepository;
import com.finora.service.FynCard.Row;
import com.finora.service.FynCard.Shape;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** "What do I have?": the balance the dashboard shows ({@link DashboardService#summarize}). */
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
        if (accountRepository.findByUserId(userId).isEmpty()) {
            return new FynLookupResult(true, "Add a statement and I can start checking.", null);
        }
        BigDecimal balance = dashboardService.summarize(userId).currentBalance();
        LocalDate through = coverageReader.balanceAsOf(userId);
        String period = through == null ? null : "As of " + FynDates.full(through);
        String sentence = "Your balance is " + FynRupees.of(balance)
                + (through == null ? "." : " as of " + FynDates.full(through) + ".");
        return new FynLookupResult(true, sentence, new FynCard("BALANCE", "Balance", period, Shape.ROWS, List.of(),
                List.of(), Row.of("Balance", balance, null), List.of(),
                new FynCoverage(FynCoverage.CoverageStatus.NOT_KNOWN, null, through, false), coverageReader.today(userId)));
    }
}
