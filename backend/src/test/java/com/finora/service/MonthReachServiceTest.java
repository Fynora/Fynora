package com.finora.service;

import com.finora.dto.MonthReachDto;
import com.finora.dto.MonthReachDto.BehindAccount;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.AccountCoverageService.DateRange;
import com.finora.service.AccountCoverageService.PrintedCoverage;
import com.finora.service.AccountCoverageService.PrintedSpan;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static com.finora.dto.MonthReachDto.Code.ONGOING;
import static com.finora.dto.MonthReachDto.Code.REACHES_END;
import static com.finora.dto.MonthReachDto.Code.STATEMENTS_MISSING;
import static com.finora.dto.MonthReachDto.Code.UNKNOWN;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MonthReachServiceTest {

    private static final YearMonth MARCH = YearMonth.of(2026, 3);
    private static final YearMonth OCTOBER = YearMonth.of(2026, 10);
    private static final YearMonth NOVEMBER = YearMonth.of(2026, 11);
    private static final YearMonth DECEMBER = YearMonth.of(2026, 12);

    private final UUID userId = UUID.randomUUID();
    private final AccountCoverageService coverage = mock(AccountCoverageService.class);
    private final AccountRepository accounts = mock(AccountRepository.class);
    private final TransactionRepository transactions = mock(TransactionRepository.class);
    private final UserRepository users = mock(UserRepository.class);

    private final List<Account> live = new ArrayList<>();
    private final Map<UUID, List<PrintedSpan>> periods = new HashMap<>();
    private final List<DateRange> gaps = new ArrayList<>();
    private final Map<UUID, LocalDate> linkedEnds = new HashMap<>();
    private final Map<UUID, LocalDate> firstRow = new HashMap<>();
    private final Map<UUID, LocalDate> lastRow = new HashMap<>();
    private final List<UUID> activeLately = new ArrayList<>();
    private LocalDate earliest = LocalDate.of(2026, 1, 1);
    private LocalDate latest = LocalDate.of(2026, 11, 28);
    private Instant now = Instant.parse("2026-12-12T06:00:00Z");

    private Account bank;
    private Account card;

    @BeforeEach
    void setUp() {
        bank = account("ICICI Bank");
        card = account("HDFC Card");
        User user = new User();
        user.setTimezone("Asia/Kolkata");
        when(users.findById(userId)).thenReturn(Optional.of(user));
    }

    @Test
    void statementToThe30thWithItsLastPaymentOnThe28thReachesTheEnd() {
        printed(bank, "2026-01-01", "2026-11-30");
        rows(bank, "2026-11-02", "2026-11-28");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach).isEqualTo(new MonthReachDto(REACHES_END, date("2026-11-01"), date("2026-11-30"), 1, List.of(), List.of()));
    }

    @Test
    @DisplayName("00:30 on 1 December in India is still 30 November in UTC, and December is the month that is not over")
    void halfPastMidnightInIndiaIsAlreadyTheNewMonth() {
        now = Instant.parse("2026-11-30T19:00:00Z");
        printed(bank, "2026-01-01", "2026-11-30");
        rows(bank, "2026-11-02", "2026-11-28");

        assertThat(reach(NOVEMBER).code()).isEqualTo(REACHES_END);
        assertThat(reach(DECEMBER).code()).isEqualTo(ONGOING);

        now = Instant.parse("2026-11-30T18:00:00Z");
        assertThat(reach(NOVEMBER).code()).isEqualTo(ONGOING);
    }

    @Test
    void oneShortAccountIsNamedWithItsOwnDate() {
        printed(bank, "2026-01-01", "2026-11-30");
        printed(card, "2026-01-12", "2026-11-11");
        rows(bank, "2026-11-02", "2026-11-28");
        rows(card, "2026-11-01", "2026-11-10");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach.through()).isEqualTo("2026-11-30");
        assertThat(reach.behind()).containsExactly(new BehindAccount(card.getId(), "HDFC Card", date("2026-11-11")));
        assertThat(reach.trackedAccounts()).isEqualTo(2);
    }

    @Test
    void severalShortAccountsAreAllListedEarliestFirstThenByName() {
        Account axis = account("Axis Card");
        printed(bank, "2026-01-01", "2026-11-20");
        printed(card, "2026-01-12", "2026-11-11");
        printed(axis, "2026-01-12", "2026-11-11");
        rows(bank, "2026-11-02", "2026-11-19");
        rows(card, "2026-11-01", "2026-11-10");
        rows(axis, "2026-11-01", "2026-11-10");

        assertThat(reach(NOVEMBER).behind()).extracting(BehindAccount::name).containsExactly("Axis Card", "HDFC Card", "ICICI Bank");
    }

    @Test
    void anAccountUsedLastMonthThatHasNothingThisMonthIsBehind() {
        printed(bank, "2026-01-01", "2026-11-30");
        printed(card, "2026-01-12", "2026-10-11");
        rows(bank, "2026-11-02", "2026-11-28");
        activeLately.add(card.getId());

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach.behind()).extracting(BehindAccount::through).containsExactly(date("2026-10-11"));
        assertThat(reach.trackedAccounts()).isEqualTo(2);
    }

    @Test
    void cashWalletMakesTheMonthUnknown() {
        Account cash = account("Cash Wallet");
        printed(bank, "2026-01-01", "2026-11-30");
        rows(bank, "2026-11-02", "2026-11-28");
        rows(cash, "2026-11-05", "2026-11-09");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(UNKNOWN);
        assertThat(reach.unchecked()).containsExactly("Cash Wallet");
        assertThat(reach.trackedAccounts()).isEqualTo(2);
    }

    @Test
    void aCustomerWithOnlyCsvFilesIsUnknownNotMissing() {
        earliest = date("2026-11-04");
        rows(bank, "2026-11-04", "2026-11-28");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(UNKNOWN);
        assertThat(reach.through()).isEqualTo("2026-11-28");
    }

    @Test
    void missingBeatsUnknown() {
        Account cash = account("Cash Wallet");
        printed(card, "2026-01-12", "2026-11-11");
        rows(card, "2026-11-01", "2026-11-10");
        rows(cash, "2026-11-05", "2026-11-09");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach.unchecked()).containsExactly("Cash Wallet");
    }

    @Test
    void aHoleBetweenStatementsIsMissingInAnyMonth() {
        printed(bank, "2026-01-01", "2026-03-10");
        printed(bank, "2026-03-20", "2026-11-30");
        gaps.add(new DateRange(date("2026-03-11"), date("2026-03-19")));
        rows(bank, "2026-03-02", "2026-03-28");

        assertThat(reach(MARCH).code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach(MARCH).behind()).isEmpty();
    }

    @Test
    void linkedAccountThatSyncsIsNotUnknown() {
        bank.setPrimarySource(Account.PrimarySource.ACCOUNT_AGGREGATOR);
        rows(bank, "2026-11-02", "2026-11-28");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(REACHES_END);
        assertThat(reach.through()).isEqualTo("2026-11-30");
        assertThat(reach.unchecked()).isEmpty();
    }

    @Test
    void linkedAccountThatStoppedSyncingIsBehind() {
        bank.setPrimarySource(Account.PrimarySource.ACCOUNT_AGGREGATOR);
        linkedEnds.put(bank.getId(), date("2026-11-14"));
        rows(bank, "2026-11-02", "2026-11-13");

        MonthReachDto reach = reach(NOVEMBER);

        assertThat(reach.code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach.through()).isEqualTo("2026-11-13");
        assertThat(reach.behind()).containsExactly(new BehindAccount(bank.getId(), "ICICI Bank", date("2026-11-14")));
        assertThat(reach.unchecked()).isEmpty();
    }

    @Test
    void closedCardDoesNotBlockAMonthFromMarch() {
        printed(bank, "2026-01-01", "2026-11-30");
        printed(card, "2026-01-12", "2026-03-11");
        rows(bank, "2026-03-02", "2026-03-28");
        rows(card, "2026-03-01", "2026-03-10");

        MonthReachDto reach = reach(MARCH);

        assertThat(reach.code()).isEqualTo(REACHES_END);
        assertThat(reach.behind()).isEmpty();
        verify(transactions, times(0)).findAccountIdsWithTransactionsBetween(any(), any(), any(), any());
    }

    @Test
    void firstMonthStartingOnThe12thIsMissing() {
        earliest = date("2026-03-14");
        printed(card, "2026-03-12", "2026-11-30");
        rows(card, "2026-03-14", "2026-03-28");

        MonthReachDto reach = reach(MARCH);

        assertThat(reach.code()).isEqualTo(STATEMENTS_MISSING);
        assertThat(reach.from()).isEqualTo("2026-03-12");
        assertThat(reach(YearMonth.of(2026, 4)).code()).isEqualTo(REACHES_END);
    }

    @Test
    void firstMonthStartingOnThe1stReachesTheEndWhateverDayTheFirstPaymentWas() {
        earliest = date("2026-03-14");
        printed(bank, "2026-03-01", "2026-11-30");
        rows(bank, "2026-03-14", "2026-03-28");

        assertThat(reach(MARCH).code()).isEqualTo(REACHES_END);
    }

    @Test
    void aMonthThatIsNotOverNamesOnlyTheAccountThatStopsBeforeTheOthers() {
        latest = date("2026-12-12");
        printed(bank, "2026-01-01", "2026-12-12");
        printed(card, "2026-01-09", "2026-12-08");
        rows(bank, "2026-12-01", "2026-12-12");
        rows(card, "2026-12-02", "2026-12-07");

        MonthReachDto reach = reach(DECEMBER);

        assertThat(reach).isEqualTo(new MonthReachDto(ONGOING, date("2026-12-01"), date("2026-12-12"), 2,
                List.of(new BehindAccount(card.getId(), "HDFC Card", date("2026-12-08"))), List.of()));
    }

    @Test
    void aPeriodPrintedToAFutureDaySaysNothingAboutDaysNotLivedYet() {
        latest = date("2026-12-10");
        printed(bank, "2026-01-01", "2026-12-31");
        rows(bank, "2026-12-01", "2026-12-10");

        assertThat(reach(DECEMBER).through()).isEqualTo("2026-12-10");
    }

    @Test
    void aQuietMonthWithAStatementReachesTheEnd() {
        printed(bank, "2026-01-01", "2026-11-30");

        assertThat(reach(OCTOBER)).isEqualTo(
                new MonthReachDto(REACHES_END, date("2026-10-01"), date("2026-10-31"), 1, List.of(), List.of()));
    }

    @Test
    void aMonthNoStatementTouchesIsMissing() {
        printed(bank, "2026-05-01", "2026-11-30");
        earliest = date("2026-05-02");

        assertThat(reach(MARCH)).isEqualTo(new MonthReachDto(STATEMENTS_MISSING, null, null, 0, List.of(), List.of()));
    }

    @Test
    void aQuietMonthOfALinkedAccountIsCovered_butAMonthBeforeItsHistoryIsNot() {
        bank.setPrimarySource(Account.PrimarySource.ACCOUNT_AGGREGATOR);
        earliest = date("2026-05-02");

        assertThat(reach(OCTOBER)).isEqualTo(
                new MonthReachDto(REACHES_END, date("2026-10-01"), date("2026-10-31"), 1, List.of(), List.of()));
        assertThat(reach(MARCH).code()).isEqualTo(STATEMENTS_MISSING);
    }

    @Test
    void anAccountBehindWithHandEnteredRowsIsNamedOnce() {
        printed(bank, "2026-01-01", "2026-11-30");
        printed(card, "2026-01-12", "2026-10-11");
        rows(bank, "2026-11-02", "2026-11-28");
        rows(card, "2026-11-05", "2026-11-05");

        assertThat(reach(NOVEMBER).behind()).hasSize(1);
        assertThat(reach(NOVEMBER).unchecked()).isEmpty();
    }

    @Test
    void noAccountsLeftGivesZeroTrackedAndNoDates() {
        live.clear();
        earliest = null;
        latest = null;

        assertThat(reach(NOVEMBER)).isEqualTo(new MonthReachDto(STATEMENTS_MISSING, null, null, 0, List.of(), List.of()));
        assertThat(reach(DECEMBER).code()).isEqualTo(ONGOING);
    }

    // ---- helpers ----

    private MonthReachDto reach(YearMonth month) {
        when(accounts.findByUserId(userId)).thenReturn(live);
        when(coverage.printedCoverage(eq(userId), any())).thenReturn(new PrintedCoverage(periods, gaps));
        Map<UUID, LocalDate> ends = new HashMap<>(linkedEnds);
        periods.forEach((id, spans) -> ends.put(id, spans.stream().map(PrintedSpan::end).max(LocalDate::compareTo).orElseThrow()));
        when(coverage.latestCoverageEnds(userId)).thenReturn(ends);
        when(transactions.findEarliestTxnDate(eq(userId), any(), any())).thenReturn(earliest);
        when(transactions.findLatestTxnDate(eq(userId), any(), any())).thenReturn(latest);
        when(transactions.findAccountIdsWithTransactionsBetween(eq(userId), any(), any(), any())).thenReturn(activeLately);
        MonthReachService service = new MonthReachService(coverage, accounts, transactions, users, Clock.fixed(now, ZoneOffset.UTC));
        return service.forMonth(service.factsFor(userId), month, inMonth(firstRow, month), inMonth(lastRow, month));
    }

    private static Map<UUID, LocalDate> inMonth(Map<UUID, LocalDate> rows, YearMonth month) {
        Map<UUID, LocalDate> out = new HashMap<>();
        rows.forEach((id, d) -> { if (YearMonth.from(d).equals(month)) out.put(id, d); });
        return out;
    }

    private Account account(String name) {
        Account a = new Account();
        ReflectionTestUtils.setField(a, "id", UUID.randomUUID());
        a.setUserId(userId);
        a.setName(name);
        live.add(a);
        return a;
    }

    private void printed(Account a, String from, String to) {
        periods.computeIfAbsent(a.getId(), k -> new ArrayList<>()).addAll(Arrays.asList(new PrintedSpan(date(from), date(to))));
    }

    private void rows(Account a, String first, String last) {
        firstRow.put(a.getId(), date(first));
        lastRow.put(a.getId(), date(last));
    }

    private static LocalDate date(String d) { return LocalDate.parse(d); }
}
