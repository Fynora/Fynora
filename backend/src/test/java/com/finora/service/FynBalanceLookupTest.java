package com.finora.service;

import com.finora.dto.DashboardSummaryDto;
import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class FynBalanceLookupTest {

    private final UUID userId = UUID.randomUUID();
    private final DashboardService dashboard = mock(DashboardService.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final FynCoverageReader coverage = mock(FynCoverageReader.class);
    private final FynBalanceLookup lookup = new FynBalanceLookup(dashboard, accounts, coverage);

    @BeforeEach
    void setUp() {
        when(accounts.findByUserId(userId)).thenReturn(List.of(new Account()));
        when(coverage.today(userId)).thenReturn(LocalDate.of(2026, 12, 25));
        when(coverage.balanceAsOf(userId)).thenReturn(LocalDate.of(2026, 12, 20));
    }

    @Test
    void saysTheDashboardsBalance_andTheDayItIsFrom() {
        balance("152340.40");

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your balance is ₹1,52,340 as of 20 December 2026.");
        assertThat(result.card().total().amount()).isEqualByComparingTo("152340.40");
        assertThat(result.card().period()).isEqualTo("As of 20 December 2026");
        assertThat(result.card().coverage().through()).isEqualTo(LocalDate.of(2026, 12, 20));
    }

    @Test
    void leavesTheDateOutWhenNoneIsKnown() {
        when(coverage.balanceAsOf(userId)).thenReturn(null);
        balance("500");

        assertThat(lookup.answer(userId).sentence()).isEqualTo("Your balance is ₹500.");
        assertThat(lookup.answer(userId).card().period()).isNull();
    }

    @Test
    void aBalanceBelowZeroKeepsItsSign() {
        balance("-1200");
        assertThat(lookup.answer(userId).sentence()).startsWith("Your balance is -₹1,200 as of");

        balance("-0.20");
        assertThat(lookup.answer(userId).sentence()).startsWith("Your balance is ₹0 as of");
    }

    @Test
    void noAccounts() {
        when(accounts.findByUserId(userId)).thenReturn(List.of());

        assertThat(lookup.answer(userId))
                .isEqualTo(new FynLookupResult(true, "Add a statement and I can start checking.", null));
        verifyNoInteractions(dashboard);
    }

    private void balance(String amount) {
        DashboardSummaryDto summary = mock(DashboardSummaryDto.class);
        when(summary.currentBalance()).thenReturn(new BigDecimal(amount));
        when(dashboard.summarize(userId)).thenReturn(summary);
    }
}
