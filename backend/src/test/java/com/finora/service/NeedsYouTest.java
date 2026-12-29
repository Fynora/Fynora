package com.finora.service;

import com.finora.dto.MonthReachDto;
import com.finora.dto.MonthReachDto.BehindAccount;
import com.finora.dto.NeedsYouActionDto;
import com.finora.dto.NeedsYouActionDto.Kind;
import com.finora.entity.Account;
import com.finora.entity.Budget;
import com.finora.entity.Category;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;

import static com.finora.dto.NeedsYouActionDto.Kind.BUDGET_REACHED;
import static com.finora.dto.NeedsYouActionDto.Kind.CARD_BILL;
import static com.finora.dto.NeedsYouActionDto.Kind.DUPLICATES;
import static com.finora.dto.NeedsYouActionDto.Kind.LOW_BALANCE;
import static com.finora.dto.NeedsYouActionDto.Kind.PAYMENTS_TO_SORT;
import static com.finora.dto.NeedsYouActionDto.Kind.STATEMENT;
import static org.assertj.core.api.Assertions.assertThat;

class NeedsYouTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 12, 12);

    private final List<Account> accounts = new ArrayList<>();
    private final Set<UUID> unknownOwed = new HashSet<>();
    private final List<Budget> budgets = new ArrayList<>();
    private final Map<UUID, BigDecimal> spent = new HashMap<>();
    private final Map<UUID, Category> categories = new HashMap<>();
    private BigDecimal limit = new BigDecimal("2000");
    private int toSort;
    private int duplicates;
    private MonthReachDto reach = reach(MonthReachDto.Code.REACHES_END);

    @Test
    void kindsComeInTheFixedOrderWhateverTheAccountsOrder() {
        everything();
        List<NeedsYouActionDto> first = list();
        assertThat(first).extracting(NeedsYouActionDto::kind).containsExactly(Kind.values());

        Random random = new Random(7);
        for (int i = 0; i < 50; i++) {
            Collections.shuffle(accounts, random);
            Collections.shuffle(budgets, random);
            assertThat(list()).isEqualTo(first);
        }
    }

    @Test
    void twoCardBillsShareOneRowLedByTheEarliest() {
        card("HDFC Card", "9000", 8 - 1);
        Account axis = card("Axis Card", "1200", 6);

        assertThat(list()).containsExactly(
                new NeedsYouActionDto(CARD_BILL, 2, "Axis Card", LocalDate.of(2026, 12, 18), new BigDecimal("1200"), axis.getId()));
    }

    @Test
    void onTheSameDayTheLargerBillLeads_thenTheName_andAnUnknownAmountComesLast() {
        Account unknown = card("A Card", "0", 3);
        unknownOwed.add(unknown.getId());
        card("C Card", "500", 3);
        card("B Card", "500", 3);

        assertThat(list().get(0).name()).isEqualTo("B Card");
        assertThat(list().get(0).count()).isEqualTo(3);
    }

    @Test
    void unknownAmountOwedLeavesTheAmountOut() {
        unknownOwed.add(card("HDFC Card", "0", 2).getId());

        assertThat(list()).singleElement().satisfies(a -> {
            assertThat(a.kind()).isEqualTo(CARD_BILL);
            assertThat(a.amount()).isNull();
        });
    }

    @Test
    void aCardWithNothingOwedIsNotABill() {
        card("Paid Card", "0.00", 2);
        card("In Credit Card", "-250", 2);

        assertThat(list()).isEmpty();
    }

    @Test
    void dueTodayAndInSevenDaysCountAndEightDoesNot() {
        card("Today", "100", 0);
        card("Seven", "100", 7);
        card("Eight", "100", 8);
        card("Yesterday", "100", -1);
        card("No date", "100", 0).setDueDate(null);

        assertThat(list()).singleElement().extracting(NeedsYouActionDto::count).isEqualTo(2);
    }

    @Test
    void lowBalanceLeadsWithTheLargestShortfall_andLeavesOutCardsInvestmentsAndTheExactLimit() {
        account("At limit", Account.Type.SAVINGS, "2000");
        account("Just under", Account.Type.SAVINGS, "1999.99");
        Account wallet = account("Wallet", Account.Type.WALLET, "150");
        account("Card", Account.Type.CREDIT_CARD, "10");
        account("Funds", Account.Type.INVESTMENT, "10");

        assertThat(list()).containsExactly(
                new NeedsYouActionDto(LOW_BALANCE, 2, "Wallet", null, new BigDecimal("150"), wallet.getId()));
        limit = null;
        assertThat(list()).isEmpty();
    }

    @Test
    void budgetsAtOrOverTheirLimitShareARow_ledByTheMostOver() {
        budget("Food", "5000", "5000");
        UUID travel = budget("Travel", "1000", "1600");
        budget("Rent", "30000", "29999.99");
        budget("No limit", "0", "10");

        assertThat(list()).containsExactly(
                new NeedsYouActionDto(BUDGET_REACHED, 2, "Travel", null, new BigDecimal("600"), travel));
    }

    @Test
    void countsWithoutAnAccountCarryNothingElse() {
        toSort = 4;
        duplicates = 2;

        assertThat(list()).containsExactly(
                new NeedsYouActionDto(PAYMENTS_TO_SORT, 4, null, null, null, null),
                new NeedsYouActionDto(DUPLICATES, 2, null, null, null, null));
    }

    @Test
    void aStatementRowNamesTheAccountThatStopsFirst_andAGapAloneCountsOne() {
        BehindAccount hdfc = new BehindAccount(UUID.randomUUID(), "HDFC Card", LocalDate.of(2026, 11, 11));
        BehindAccount icici = new BehindAccount(UUID.randomUUID(), "ICICI Bank", LocalDate.of(2026, 11, 20));
        reach = reach(MonthReachDto.Code.STATEMENTS_MISSING, hdfc, icici);
        assertThat(list()).containsExactly(
                new NeedsYouActionDto(STATEMENT, 2, "HDFC Card", LocalDate.of(2026, 11, 11), null, hdfc.accountId()));

        reach = reach(MonthReachDto.Code.STATEMENTS_MISSING);
        assertThat(list()).containsExactly(new NeedsYouActionDto(STATEMENT, 1, null, null, null, null));
    }

    @Test
    void whileTheMonthIsGoingOnlyAnAccountThatMissedTheWholeMonthBeforeItNeedsAStatement() {
        BehindAccount thisMonth = new BehindAccount(UUID.randomUUID(), "HDFC Card", LocalDate.of(2026, 12, 8));
        BehindAccount lastMonth = new BehindAccount(UUID.randomUUID(), "Axis Card", LocalDate.of(2026, 11, 11));
        reach = reach(MonthReachDto.Code.ONGOING, thisMonth);
        assertThat(list()).isEmpty();

        reach = reach(MonthReachDto.Code.ONGOING, lastMonth, thisMonth);
        assertThat(list()).singleElement().satisfies(a -> {
            assertThat(a.count()).isEqualTo(1);
            assertThat(a.name()).isEqualTo("Axis Card");
        });
    }

    /** A sum that started from nothing is not a low balance. */
    @Test
    void anUnknownBalanceIsNeverLow() {
        unknownOwed.add(account("Sample Wallet", Account.Type.WALLET, "0").getId());
        assertThat(list()).isEmpty();

        Account low = account("Sample Savings", Account.Type.SAVINGS, "150");
        assertThat(list()).containsExactly(
                new NeedsYouActionDto(LOW_BALANCE, 1, "Sample Savings", null, new BigDecimal("150"), low.getId()));
    }

    @Test
    void nothingToDoIsAnEmptyList() {
        assertThat(list()).isEmpty();
        reach = null;
        assertThat(list()).isEmpty();
    }

    // ---- helpers ----

    private List<NeedsYouActionDto> list() {
        return NeedsYou.list(TODAY, accounts, unknownOwed, limit, budgets, spent, categories, toSort, duplicates, reach);
    }

    private void everything() {
        card("HDFC Card", "9000", 3);
        card("Axis Card", "9000", 3);
        account("Wallet", Account.Type.WALLET, "150");
        account("Second Wallet", Account.Type.WALLET, "150");
        budget("Travel", "1000", "1600");
        budget("Food", "1000", "1600");
        toSort = 1;
        duplicates = 1;
        reach = reach(MonthReachDto.Code.STATEMENTS_MISSING);
    }

    private static MonthReachDto reach(MonthReachDto.Code code, BehindAccount... behind) {
        LocalDate through = code == MonthReachDto.Code.ONGOING ? TODAY : LocalDate.of(2026, 11, 30);
        return new MonthReachDto(code, through.withDayOfMonth(1), through, 2, List.of(behind), List.of());
    }

    private Account card(String name, String owed, int dueInDays) {
        Account a = account(name, Account.Type.CREDIT_CARD, owed);
        a.setDueDate(TODAY.plusDays(dueInDays));
        return a;
    }

    private Account account(String name, Account.Type type, String balance) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setName(name);
        a.setAccountType(type);
        a.setBalance(new BigDecimal(balance));
        accounts.add(a);
        return a;
    }

    private UUID budget(String name, String monthlyLimit, String spentSoFar) {
        Category c = new Category();
        UUID id = UUID.randomUUID();
        ReflectionTestUtils.setField(c, "id", id);
        c.setName(name);
        categories.put(id, c);
        Budget b = new Budget();
        b.setCategoryId(id);
        b.setMonthlyLimit(new BigDecimal(monthlyLimit));
        budgets.add(b);
        spent.put(id, new BigDecimal(spentSoFar));
        return id;
    }
}
