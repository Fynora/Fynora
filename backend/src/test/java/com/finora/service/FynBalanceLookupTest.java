package com.finora.service;

import com.finora.accounts.AmountOwedRule;
import com.finora.dto.DashboardSummaryDto;
import com.finora.entity.Account;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.service.FynCard.Row;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class FynBalanceLookupTest {

    private static final LocalDate DEC_20 = LocalDate.of(2026, 12, 20);

    private final UUID userId = UUID.randomUUID();
    private final DashboardService dashboard = mock(DashboardService.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final FynCoverageReader coverage = mock(FynCoverageReader.class);
    private final FynBalanceLookup lookup = new FynBalanceLookup(dashboard, accounts, coverage,
            new AmountOwedRule(mock(StatementImportRepository.class)));
    private final List<Account> held = new ArrayList<>();
    private final Map<UUID, LocalDate> dates = new HashMap<>();

    @BeforeEach
    void setUp() {
        when(accounts.findByUserId(userId)).thenReturn(held);
        when(coverage.today(userId)).thenReturn(LocalDate.of(2026, 12, 25));
        when(coverage.balanceDates(eq(userId), any())).thenReturn(dates);
    }

    @Test
    void saysTheDashboardsBalance_andTheDayItIsFrom() {
        account("Sample Savings", Account.Type.SAVINGS, "152340.40", DEC_20);
        balance("152340.40");

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your balance is ₹1,52,340 as of 20 December 2026.");
        assertThat(result.card().total().amount()).isEqualByComparingTo("152340.40");
        assertThat(result.card().period()).isEqualTo("As of 20 December 2026");
        assertThat(result.card().coverage().through()).isEqualTo(DEC_20);
        assertThat(result.card().rows()).containsExactly(
                new Row("Sample Savings", new BigDecimal("152340.40"), null, null, "As of 20 December 2026", false));
        assertThat(result.card().notes()).isEmpty();
    }

    /** A card or a fund is not in this balance, so the day its statement stops says nothing about it. */
    @Test
    void onlyTheAccountsInTheBalanceDateIt() {
        account("Sample Savings", Account.Type.SAVINGS, "500", DEC_20);
        account("Sample Card", Account.Type.CREDIT_CARD, "900", LocalDate.of(2025, 3, 11));
        account("Sample Fund", Account.Type.INVESTMENT, "700", LocalDate.of(2025, 1, 31));
        balance("500");

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your balance is ₹500 as of 20 December 2026.");
        assertThat(result.card().rows()).extracting(Row::label).containsExactly("Sample Savings");
    }

    /** No one day is true of the sum when each account was last seen on another. */
    @Test
    void accountsSeenOnDifferentDaysEachKeepTheirOwn() {
        account("Old Savings", Account.Type.SAVINGS, "100", LocalDate.of(2025, 3, 31));
        account("Sample Savings", Account.Type.SAVINGS, "500", DEC_20);
        account("Sample Wallet", Account.Type.WALLET, "50", null);
        balance("650");

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your balance is ₹650. This uses the latest balance from each account.");
        assertThat(result.card().period()).isNull();
        assertThat(result.card().coverage().through()).isNull();
        assertThat(result.card().rows()).extracting(Row::label)
                .containsExactly("Sample Savings", "Old Savings", "Sample Wallet");
        assertThat(result.card().rows()).extracting(Row::detail)
                .containsExactly("As of 20 December 2026", "As of 31 March 2025", null);
    }

    @Test
    void leavesTheDateOutWhenNoneIsKnown() {
        account("Sample Savings", Account.Type.SAVINGS, "500", null);
        balance("500");

        assertThat(lookup.answer(userId).sentence()).isEqualTo("Your balance is ₹500.");
        assertThat(lookup.answer(userId).card().period()).isNull();
    }

    /** With only a card, "₹0" would read as an empty bank account. */
    @Test
    void withNoBankAccountOrWalletThereIsNoBalanceToGive() {
        account("Sample Card", Account.Type.CREDIT_CARD, "900", DEC_20);

        assertThat(lookup.answer(userId)).isEqualTo(new FynLookupResult(true,
                "You don't have a bank account or wallet in Fynora yet, so there's no balance to show.", null));
        verifyNoInteractions(dashboard);
    }


    /** Left out of the total, so left out of the rows and the date too, and named. */
    @Test
    void anAccountWhoseBalanceIsNotKnownIsNamedAndNotCounted() {
        account("Sample Savings", Account.Type.SAVINGS, "500", DEC_20);
        account("Sample Wallet", Account.Type.WALLET, "-300", LocalDate.of(2025, 3, 31)).setBalanceTypedAt(null);
        balance("500");

        FynLookupResult result = lookup.answer(userId);

        assertThat(result.sentence()).isEqualTo("Your balance is ₹500 as of 20 December 2026.");
        assertThat(result.card().rows()).extracting(Row::label).containsExactly("Sample Savings");
        assertThat(result.card().coverage().note())
                .isEqualTo("The balance of Sample Wallet isn't known, so it isn't in this.");
    }

    @Test
    void severalUnknownAccountsAreNamedTogether() {
        account("Sample Savings", Account.Type.SAVINGS, "500", DEC_20);
        account("Old Wallet", Account.Type.WALLET, "0", null).setBalanceTypedAt(null);
        account("Sample Wallet", Account.Type.WALLET, "0", null).setBalanceTypedAt(null);
        balance("500");

        assertThat(lookup.answer(userId).card().coverage().note())
                .isEqualTo("The balances of Old Wallet and Sample Wallet aren't known, so they aren't in this.");
    }

    /** "₹0" would read as an empty bank account. */
    @Test
    void whenNoBalanceIsKnownItSaysSoAndGivesNoAmount() {
        account("Sample Savings", Account.Type.SAVINGS, "-300", DEC_20).setBalanceTypedAt(null);

        assertThat(lookup.answer(userId)).isEqualTo(new FynLookupResult(true,
                "I don't know your balance yet. No statement has shown one, and none has been entered.", null));
        verifyNoInteractions(dashboard);
    }

    @Test
    void aBalanceBelowZeroKeepsItsSign() {
        account("Sample Savings", Account.Type.SAVINGS, "-1200", DEC_20);
        balance("-1200");
        assertThat(lookup.answer(userId).sentence()).startsWith("Your balance is -₹1,200 as of");

        balance("-0.20");
        assertThat(lookup.answer(userId).sentence()).startsWith("Your balance is ₹0 as of");
    }

    @Test
    void noAccounts() {
        assertThat(lookup.answer(userId))
                .isEqualTo(new FynLookupResult(true, "Add a statement to ask me about your spending, budgets and balance.", null));
        verifyNoInteractions(dashboard);
    }

    private Account account(String name, Account.Type type, String amount, LocalDate seen) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(new BigDecimal(amount));
        a.setBalanceTypedAt(Instant.EPOCH);
        held.add(a);
        if (seen != null) dates.put(a.getId(), seen);
        return a;
    }

    private void balance(String amount) {
        DashboardSummaryDto summary = mock(DashboardSummaryDto.class);
        when(summary.currentBalance()).thenReturn(new BigDecimal(amount));
        when(dashboard.summarize(userId)).thenReturn(summary);
    }
}
