package com.finora.service;

import com.finora.entity.Account;
import com.finora.exception.ApiException;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.StatementImportRepository.StatementMetadata;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * Covers the two Phase 1 call sites (docs/proposals/statement-continuity-and-coverage-integrity-
 * proposal.md §0.14) -- the user-facing path, which must enforce ownership via {@link
 * com.finora.security.OwnershipGuard}, and the admin path, which looks up by accountId alone and
 * derives the target userId from the account row itself. The analyzer's own logic is covered
 * exhaustively in StatementCoverageAnalyzerTest; this class only covers the wiring around it.
 */
class AccountCoverageServiceTest {

    private AccountRepository accountRepository;
    private StatementImportRepository statementImportRepository;
    private AccountCoverageService service;

    private final UUID userId = UUID.randomUUID();
    private final UUID accountId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        accountRepository = mock(AccountRepository.class);
        statementImportRepository = mock(StatementImportRepository.class);
        service = new AccountCoverageService(accountRepository, statementImportRepository,
                mock(com.finora.integrations.setu.AccountAggregatorLinkRepository.class),
                new com.finora.integrations.setu.AccountAggregatorLinkStalenessService(24),
                mock(com.finora.repository.TransactionRepository.class),
                mock(com.finora.repository.UserRepository.class));
    }

    private Account account(UUID id, UUID ownerId) {
        Account account = new Account();
        ReflectionTestUtils.setField(account, "id", id);
        account.setUserId(ownerId);
        return account;
    }

    private StatementMetadata metadata(UUID statementId, LocalDate start, LocalDate end,
                                        BigDecimal opening, BigDecimal closing) {
        StatementMetadata m = mock(StatementMetadata.class);
        when(m.getId()).thenReturn(statementId);
        when(m.getStatementPeriodStart()).thenReturn(start);
        when(m.getStatementPeriodEnd()).thenReturn(end);
        when(m.getOpeningBalance()).thenReturn(opening);
        when(m.getClosingBalance()).thenReturn(closing);
        return m;
    }

    @Test
    void forAccount_returnsCoverage_whenTheAccountBelongsToTheCaller() {
        // Built as locals BEFORE the outer when(...).thenReturn(...) call -- a mocked projection's
        // own when(...) calls inside that same statement trip Mockito's UnfinishedStubbingException
        // (this codebase's own established trap, see StatementCoverageAnalyzerTest's sibling tests
        // for the pattern this avoids).
        StatementMetadata may = metadata(UUID.randomUUID(), LocalDate.of(2026, 5, 1), LocalDate.of(2026, 5, 31),
                new BigDecimal("1000"), new BigDecimal("2000"));
        StatementMetadata july = metadata(UUID.randomUUID(), LocalDate.of(2026, 7, 1), LocalDate.of(2026, 7, 31),
                new BigDecimal("2500"), new BigDecimal("3000"));

        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, userId)));
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountId))
                .thenReturn(List.of(may, july));

        var dto = service.forAccount(userId, accountId);

        assertThat(dto.accountId()).isEqualTo(accountId);
        assertThat(dto.hasGaps()).isTrue();
        assertThat(dto.gaps()).hasSize(1);
        assertThat(dto.gaps().get(0).gapStart()).isEqualTo(LocalDate.of(2026, 6, 1));
        assertThat(dto.gaps().get(0).balanceBefore()).isEqualByComparingTo("2000");
        assertThat(dto.gaps().get(0).balanceAfter()).isEqualByComparingTo("2500");
    }

    /** Staff check where statements are missing; the customer's balances are not needed for that. */
    @Test
    void theAdminView_neverCarriesTheBalancesAroundAGap() {
        StatementMetadata may = metadata(UUID.randomUUID(), LocalDate.of(2026, 5, 1), LocalDate.of(2026, 5, 31),
                new BigDecimal("1000"), new BigDecimal("2000"));
        StatementMetadata july = metadata(UUID.randomUUID(), LocalDate.of(2026, 7, 1), LocalDate.of(2026, 7, 31),
                new BigDecimal("2500"), new BigDecimal("3000"));
        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, userId)));
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountId))
                .thenReturn(List.of(may, july));

        var gap = service.forAccountAsAdmin(accountId).gaps().get(0);

        assertThat(gap.delta()).isEqualByComparingTo("500");
        assertThat(gap.balanceBefore()).isNull();
        assertThat(gap.balanceAfter()).isNull();
    }

    private StatementImportRepository.UndatedRange undated(UUID statementId, LocalDate first, LocalDate last) {
        StatementImportRepository.UndatedRange r = mock(StatementImportRepository.UndatedRange.class);
        when(r.getStatementImportId()).thenReturn(statementId);
        when(r.getFirstDate()).thenReturn(first);
        when(r.getLastDate()).thenReturn(last);
        return r;
    }

    /** A CSV statement prints no period. The app's months view counts it by its own transactions'
     *  dates, and says so: the segment is marked approximate. Printed ones are not. */
    @Test
    void forAccount_countsAnUndatedStatementByItsTransactionDates_markedApproximate() {
        UUID septemberId = UUID.randomUUID();
        UUID octoberCsvId = UUID.randomUUID();
        StatementMetadata september = metadata(septemberId, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 30),
                new BigDecimal("1000"), new BigDecimal("2000"));
        StatementImportRepository.UndatedRange octoberCsv =
                undated(octoberCsvId, LocalDate.of(2026, 10, 5), LocalDate.of(2026, 10, 15));

        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, userId)));
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountId))
                .thenReturn(List.of(september));
        when(statementImportRepository.findUndatedStatementRanges(
                org.mockito.ArgumentMatchers.eq(userId), org.mockito.ArgumentMatchers.eq(accountId),
                org.mockito.ArgumentMatchers.any(LocalDate.class)))
                .thenReturn(List.of(octoberCsv));

        var dto = service.forAccount(userId, accountId);

        assertThat(dto.segments()).hasSize(2);
        var sep = dto.segments().stream().filter(s -> s.statementImportId().equals(septemberId)).findFirst().orElseThrow();
        var oct = dto.segments().stream().filter(s -> s.statementImportId().equals(octoberCsvId)).findFirst().orElseThrow();
        assertThat(sep.approximate()).isFalse();
        assertThat(oct.approximate()).isTrue();
        assertThat(oct.periodStart()).isEqualTo(LocalDate.of(2026, 10, 5));
        assertThat(oct.periodEnd()).isEqualTo(LocalDate.of(2026, 10, 15));
    }

    /** The admin view is diagnostics: it shows only what statements printed, as before. */
    @Test
    void forAccountAsAdmin_leavesUndatedStatementsOut() {
        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, userId)));
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountId))
                .thenReturn(List.of());

        var dto = service.forAccountAsAdmin(accountId);

        assertThat(dto.segments()).isEmpty();
        org.mockito.Mockito.verify(statementImportRepository, org.mockito.Mockito.never())
                .findUndatedStatementRanges(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                        org.mockito.ArgumentMatchers.any());
    }

    @Test
    void forAccount_throws404_whenNoSuchAccountExists() {
        when(accountRepository.findById(accountId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.forAccount(userId, accountId))
                .isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus().value()).isEqualTo(404));
    }

    @Test
    void forAccount_throws403_whenTheAccountBelongsToSomeoneElse() {
        UUID someoneElse = UUID.randomUUID();
        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, someoneElse)));

        assertThatThrownBy(() -> service.forAccount(userId, accountId))
                .isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus().value()).isEqualTo(403));

        // The forbidden path must never fall through to fetching another user's statements.
        org.mockito.Mockito.verifyNoInteractions(statementImportRepository);
    }

    @Test
    void forAccountAsAdmin_looksUpByAccountIdAlone_andDerivesTheOwnerFromTheAccountRow() {
        UUID theAccountsRealOwner = UUID.randomUUID();
        when(accountRepository.findById(accountId)).thenReturn(Optional.of(account(accountId, theAccountsRealOwner)));
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(theAccountsRealOwner, accountId))
                .thenReturn(List.of());

        var dto = service.forAccountAsAdmin(accountId);

        assertThat(dto.accountId()).isEqualTo(accountId);
        // No statements: unknown coverage, not complete.
        assertThat(dto.coverageStatus()).isEqualTo("NO_STATEMENTS");
    }

    @Test
    void forAccountAsAdmin_throws404_whenNoSuchAccountExists() {
        when(accountRepository.findById(accountId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.forAccountAsAdmin(accountId))
                .isInstanceOf(ApiException.class)
                .satisfies(e -> assertThat(((ApiException) e).getStatus().value()).isEqualTo(404));
    }

    @Test
    void gapsForUser_returnsGapsFromEveryLiveAccount_notJustOne() {
        UUID accountA = UUID.randomUUID();
        UUID accountB = UUID.randomUUID();
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(
                account(accountA, userId), account(accountB, userId)));

        // Account A: Jan and Mar 2026, gap in Feb.
        StatementMetadata aJan = metadata(UUID.randomUUID(), LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31), null, null);
        StatementMetadata aMar = metadata(UUID.randomUUID(), LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 31), null, null);
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountA))
                .thenReturn(List.of(aJan, aMar));

        // Account B: fully continuous, no gap.
        StatementMetadata bJan = metadata(UUID.randomUUID(), LocalDate.of(2026, 1, 1), LocalDate.of(2026, 2, 28), null, null);
        when(statementImportRepository.findMetadataWithPeriodByUserIdAndAccountId(userId, accountB))
                .thenReturn(List.of(bJan));

        List<AccountCoverageService.DateRange> gaps = service.gapsForUser(userId);

        assertThat(gaps).containsExactly(
                new AccountCoverageService.DateRange(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 2, 28)));
    }

    @Test
    void gapsForUser_returnsEmpty_whenTheUserHasNoLiveAccounts() {
        when(accountRepository.findByUserId(userId)).thenReturn(List.of());

        assertThat(service.gapsForUser(userId)).isEmpty();
    }

    @Test
    void printedCoverage_readsEveryAccountsPeriodsInOneQuery_andFindsTheHolesBetweenThem() {
        UUID accountA = UUID.randomUUID();
        UUID accountB = UUID.randomUUID();
        // A: January and March, so February is a hole. B starts later, which is not a hole.
        when(statementImportRepository.findPrintedPeriods(userId, List.of(accountA, accountB))).thenReturn(List.of(
                period(accountA, "2026-01-01", "2026-01-31"), period(accountB, "2026-02-01", "2026-03-31"),
                period(accountA, "2026-03-01", "2026-03-31")));

        AccountCoverageService.PrintedCoverage coverage = service.printedCoverage(userId, List.of(accountA, accountB));

        assertThat(coverage.periods().get(accountA)).containsExactly(
                new AccountCoverageService.PrintedSpan(LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 31)),
                new AccountCoverageService.PrintedSpan(LocalDate.of(2026, 3, 1), LocalDate.of(2026, 3, 31)));
        assertThat(coverage.gaps()).containsExactly(
                new AccountCoverageService.DateRange(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 2, 28)));
    }

    @Test
    void printedCoverage_isEmpty_whenTheUserHasNoLiveAccounts() {
        AccountCoverageService.PrintedCoverage coverage = service.printedCoverage(userId, List.of());

        assertThat(coverage.periods()).isEmpty();
        assertThat(coverage.gaps()).isEmpty();
    }

    private static StatementImportRepository.PrintedPeriod period(UUID accountId, String start, String end) {
        return new StatementImportRepository.PrintedPeriod() {
            @Override public UUID getAccountId() { return accountId; }
            @Override public LocalDate getPeriodStart() { return LocalDate.parse(start); }
            @Override public LocalDate getPeriodEnd() { return LocalDate.parse(end); }
        };
    }

    @Test
    void printedPeriodCovers_asksForAFileHeldSinceTheLastDayBegan_inTheUsersZone() {
        // Midnight on 30 November in India.
        java.time.Instant lastDayBegan = java.time.Instant.parse("2026-11-29T18:30:00Z");
        when(statementImportRepository.existsPrintedPeriodCovering(userId, List.of(accountId),
                LocalDate.of(2026, 11, 27), LocalDate.of(2026, 11, 30), lastDayBegan)).thenReturn(true);

        assertThat(service.printedPeriodCovers(userId, List.of(accountId),
                LocalDate.of(2026, 11, 27), LocalDate.of(2026, 11, 30), true)).isTrue();
    }

    @Test
    void printedPeriodCovers_asksNothingAboutTheImport_whenNotTold() {
        when(statementImportRepository.existsPrintedPeriodCovering(userId, List.of(accountId),
                LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 3), null)).thenReturn(true);

        assertThat(service.printedPeriodCovers(userId, List.of(accountId),
                LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 3), false)).isTrue();
    }

    @Test
    void printedPeriodCovers_isFalseWithNoAccounts_andAsksNothing() {
        assertThat(service.printedPeriodCovers(userId, List.of(),
                LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 3), true)).isFalse();

        org.mockito.Mockito.verifyNoInteractions(statementImportRepository);
    }
}
