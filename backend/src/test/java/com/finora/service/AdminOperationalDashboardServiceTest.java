package com.finora.service;

import com.finora.dto.AdminDtos.ActivationFunnelDto;
import com.finora.dto.AdminDtos.ActivityTrendPointDto;
import com.finora.dto.AdminDtos.OperationalDashboardDto;
import com.finora.dto.HealthDtos.PlatformHealthDto;
import com.finora.dto.HealthDtos.ProviderStatusDto;
import com.finora.entity.HeldStatement;
import com.finora.entity.ImportJob;
import com.finora.repository.HeldStatementRepository;
import com.finora.repository.ImportJobRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Collection;
import java.util.EnumSet;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Mocked unit test, same pattern as WorkspaceDashboardServiceTest. Proves the alerts panel is
 *  derived purely from the health registry (not a second, independent alerting path) and that each
 *  figure comes from the right customer-only count and window (the counts themselves are proved
 *  against Postgres in DashboardCustomerCountsIT). */
class AdminOperationalDashboardServiceTest {

    private DashboardCustomerCounts customerCounts;
    private AdminHealthRegistryService healthRegistryService;
    private HeldStatementRepository heldStatementRepository;
    private ImportJobRepository importJobRepository;
    private com.finora.observability.jobs.BackgroundJobsService backgroundJobsService;
    private AdminOperationalDashboardService service;

    @BeforeEach
    void setUp() {
        customerCounts = mock(DashboardCustomerCounts.class);
        backgroundJobsService = mock(com.finora.observability.jobs.BackgroundJobsService.class);
        healthRegistryService = mock(AdminHealthRegistryService.class);
        heldStatementRepository = mock(HeldStatementRepository.class);
        importJobRepository = mock(ImportJobRepository.class);
        service = new AdminOperationalDashboardService(customerCounts, healthRegistryService,
                heldStatementRepository, importJobRepository, backgroundJobsService);

        when(importJobRepository.summarizeOverdueHolds(any(), any(), any())).thenReturn(new Summary(0, null));
    }

    /** A plain implementation, not a mock: a projection mock stubbed inside another stubbing is
     *  Mockito's UnfinishedStubbing trap. */
    private record Summary(long count, Instant oldest) implements ImportJobRepository.OverdueHoldSummary {
        @Override public long getCount() { return count; }
        @Override public Instant getOldest() { return oldest; }
    }

    /** Gate 1 spec §4: overdue holds, per kind, with their oldest -- so each row links to its queue. */
    @Test
    void overview_reportsOverdueHoldsPerKindWithTheOldest() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        Instant oldestTrust = Instant.parse("2026-10-05T08:00:00Z");
        when(importJobRepository.summarizeOverdueHolds(eq(ImportJob.Status.HELD_FOR_TRUST_REVIEW), any(), any()))
                .thenReturn(new Summary(2, oldestTrust));
        when(importJobRepository.summarizeOverdueHolds(eq(ImportJob.Status.HELD_FOR_REVIEW), any(), any()))
                .thenReturn(new Summary(0, null));
        Instant before = Instant.now();

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().trustHoldsOverdue().count()).isEqualTo(2L);
        assertThat(dto.needsAttention().trustHoldsOverdue().oldestHeldSince()).isEqualTo(oldestTrust);
        assertThat(dto.needsAttention().importHoldsOverdue().count()).isZero();
        assertThat(dto.needsAttention().importHoldsOverdue().oldestHeldSince()).isNull();

        ArgumentCaptor<Instant> cutoff = ArgumentCaptor.forClass(Instant.class);
        verify(importJobRepository).summarizeOverdueHolds(eq(ImportJob.Status.HELD_FOR_TRUST_REVIEW),
                cutoff.capture(), eq(HeldStatement.Status.RESOLVED));
        // 48 hours before "now", taken during the call.
        assertThat(cutoff.getValue()).isBetween(before.minus(ImportJob.HOLD_PROMISE),
                Instant.now().minus(ImportJob.HOLD_PROMISE));
    }

    @Test
    void overview_countsBrokenBackgroundJobs() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        when(backgroundJobsService.countNeedingAttention()).thenReturn(2L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().backgroundJobsNeedingAttention()).isEqualTo(2L);
    }

    @Test
    void overview_countsSuspectedStoreReviewRobots() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        when(customerCounts.suspectedStoreReviewRobots()).thenReturn(3L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().suspectedStoreReviewRobots()).isEqualTo(3L);
    }

    /** The dashboard is how an admin learns anything is wrong; the jobs count failing must not blank it. */
    @Test
    void overview_stillLoadsWhenTheBackgroundJobsCountFails() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        when(backgroundJobsService.countNeedingAttention()).thenThrow(new IllegalStateException("table unreadable"));

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().backgroundJobsNeedingAttention()).isZero();
    }

    @Test
    void overview_populatesNeedsAttentionFromTheCustomerCounts() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        when(customerCounts.customerImportsWithSkippedRowsBetween(any(), any())).thenReturn(3L);
        when(customerCounts.customersLockedOutAt(any())).thenReturn(2L);
        when(customerCounts.customerTransactionsNeedingCategoryReview()).thenReturn(14L);
        when(customerCounts.customerTransactionsFlaggedDuplicate()).thenReturn(5L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().importsWithSkippedRowsToday()).isEqualTo(3L);
        assertThat(dto.needsAttention().lockedAccounts()).isEqualTo(2L);
        assertThat(dto.needsAttention().transactionsNeedingCategoryReview()).isEqualTo(14L);
        assertThat(dto.needsAttention().transactionsFlaggedAsDuplicates()).isEqualTo(5L);
    }

    /**
     * Every user waiting on a reviewer is counted: undecided review records (whatever stage the
     * reviewer has them at) plus trust holds the worker opened with no record, and separately the
     * parser-gap holds. In October 2026 holds sat 3-6 days with nothing in the portal pointing at
     * them; this is that pointer.
     */
    @Test
    @SuppressWarnings("unchecked")
    void overview_countsEveryUndecidedHoldInNeedsAttention() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        when(heldStatementRepository.countByStatusIn(any())).thenReturn(3L);
        when(importJobRepository.countByStatusAndHeldStatementIdIsNull(ImportJob.Status.HELD_FOR_TRUST_REVIEW))
                .thenReturn(1L);
        when(importJobRepository.countByStatus(ImportJob.Status.HELD_FOR_REVIEW)).thenReturn(2L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.needsAttention().statementsHeldForTrustReview()).isEqualTo(4L);
        assertThat(dto.needsAttention().importsHeldForReview()).isEqualTo(2L);

        ArgumentCaptor<Collection<HeldStatement.Status>> statuses = ArgumentCaptor.forClass(Collection.class);
        verify(heldStatementRepository).countByStatusIn(statuses.capture());
        // Assigned and investigating holds are still a user waiting; only a decision ends the wait.
        assertThat(statuses.getValue()).containsExactlyInAnyOrderElementsOf(
                EnumSet.of(HeldStatement.Status.HELD, HeldStatement.Status.ASSIGNED,
                        HeldStatement.Status.INVESTIGATING, HeldStatement.Status.READY_FOR_IMPORT));
    }

    @Test
    void overview_populatesPreviousDayFromYesterdaysWindow_andTodayFromTodays() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        ZoneId zone = ZoneId.of("Asia/Kolkata");
        LocalDate today = LocalDate.now(zone);
        Instant startOfToday = today.atStartOfDay(zone).toInstant();
        Instant startOfTomorrow = today.plusDays(1).atStartOfDay(zone).toInstant();
        Instant startOfYesterday = today.minusDays(1).atStartOfDay(zone).toInstant();
        when(customerCounts.activeCustomersOn(today.minusDays(1))).thenReturn(7L);
        when(customerCounts.customerTransactionsCreatedBetween(startOfYesterday, startOfToday)).thenReturn(41L);
        when(customerCounts.customerImportsBetween(startOfYesterday, startOfToday)).thenReturn(9L);
        when(customerCounts.customerImportsWithSkippedRowsBetween(startOfYesterday, startOfToday)).thenReturn(2L);
        // Today's counts differ from yesterday's, proving previousDay isn't re-reporting today's
        // figures under a new name.
        when(customerCounts.activeCustomersOn(today)).thenReturn(99L);
        when(customerCounts.customerTransactionsCreatedBetween(startOfToday, startOfTomorrow)).thenReturn(98L);
        when(customerCounts.customerImportsBetween(startOfToday, startOfTomorrow)).thenReturn(97L);
        when(customerCounts.customerImportsWithSkippedRowsBetween(startOfToday, startOfTomorrow)).thenReturn(96L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.previousDay().activeUsers()).isEqualTo(7L);
        assertThat(dto.previousDay().transactions()).isEqualTo(41L);
        assertThat(dto.previousDay().imports()).isEqualTo(9L);
        assertThat(dto.previousDay().importsWithSkippedRows()).isEqualTo(2L);
        assertThat(dto.activeUsersToday()).isEqualTo(99L);
        assertThat(dto.transactionsToday()).isEqualTo(98L);
        assertThat(dto.importsToday()).isEqualTo(97L);
        assertThat(dto.importsWithSkippedRowsToday()).isEqualTo(96L);
        assertThat(dto.needsAttention().importsWithSkippedRowsToday()).isEqualTo(96L);
    }

    @Test
    void overview_populatesInactiveUsersLast7Days_fromTheInverseOfActiveUsersQuery() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));
        LocalDate cutoff = LocalDate.now(ZoneId.of("Asia/Kolkata")).minusDays(7);
        when(customerCounts.customersInactiveSince(eq(cutoff), any())).thenReturn(17L);

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.inactiveUsersLast7Days()).isEqualTo(17L);
    }

    @Test
    void overview_producesNoAlerts_whenEveryHealthProviderIsUp() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of(
                new ProviderStatusDto("Database", "Platform", "UP", "all good")
        )));

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.alerts()).isEmpty();
    }

    @Test
    void overview_raisesNoAlertForAProviderSwitchedOffOnPurpose() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of(
                new ProviderStatusDto("Database", "Platform", "UP", "all good"),
                new ProviderStatusDto("Gmail Sync", "Integrations", "OFF", "Paused on purpose")
        )));

        assertThat(service.overview().alerts()).isEmpty();
    }

    @Test
    void overview_turnsEveryNonUpProviderIntoExactlyOneAlert() {
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("DOWN", List.of(
                new ProviderStatusDto("Database", "Platform", "UP", "all good"),
                new ProviderStatusDto("Financial Intelligence Engine", "Financial Intelligence", "DOWN", "2 dangling pointers"),
                new ProviderStatusDto("Statement Import Pipeline", "Financial Intelligence", "DEGRADED", "high skip rate")
        )));

        OperationalDashboardDto dto = service.overview();

        assertThat(dto.alerts()).hasSize(2);
        assertThat(dto.alerts()).anySatisfy(a -> {
            assertThat(a.title()).isEqualTo("Financial Intelligence Engine");
            assertThat(a.severity()).isEqualTo("critical");
        });
        assertThat(dto.alerts()).anySatisfy(a -> {
            assertThat(a.title()).isEqualTo("Statement Import Pipeline");
            assertThat(a.severity()).isEqualTo("warning");
        });
    }

    // D-27 PR3-D.
    @Test
    void activationFunnel_reportsEachStageFromItsOwnDistinctUserCount() {
        when(customerCounts.customers()).thenReturn(100L);
        when(customerCounts.customersEverImported()).thenReturn(72L);
        when(customerCounts.customersEverBudgeted()).thenReturn(33L);
        when(customerCounts.customersEverSetGoal()).thenReturn(21L);

        ActivationFunnelDto dto = service.activationFunnel();

        assertThat(dto.signedUp()).isEqualTo(100L);
        assertThat(dto.firstImport()).isEqualTo(72L);
        assertThat(dto.firstBudget()).isEqualTo(33L);
        assertThat(dto.firstGoal()).isEqualTo(21L);
    }

    @Test
    void activationFunnel_signedUpCount_agreesWithOverviewsOwnTotalUsers() {
        when(customerCounts.customers()).thenReturn(42L);
        when(healthRegistryService.platformHealth()).thenReturn(new PlatformHealthDto("UP", List.of()));

        assertThat(service.activationFunnel().signedUp()).isEqualTo(42L);
        assertThat(service.overview().totalUsers()).isEqualTo(42L);
    }

    @Test
    void activityTrend_returnsSevenPointsOldestFirst_endingToday() {
        List<ActivityTrendPointDto> points = service.activityTrend();

        assertThat(points).hasSize(7);
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Kolkata"));
        assertThat(points.get(6).date()).isEqualTo(today);
        for (int i = 0; i < 6; i++) {
            assertThat(points.get(i).date()).isEqualTo(points.get(i + 1).date().minusDays(1));
        }
    }

    @Test
    void activityTrend_populatesEachPointFromTheThreeCustomerCounts() {
        when(customerCounts.customersCreatedBetween(any(), any())).thenReturn(2L);
        when(customerCounts.customerImportsBetween(any(), any())).thenReturn(1L);
        when(customerCounts.customerTransactionsCreatedBetween(any(), any())).thenReturn(9L);

        List<ActivityTrendPointDto> points = service.activityTrend();

        assertThat(points).allSatisfy(p -> {
            assertThat(p.signups()).isEqualTo(2L);
            assertThat(p.imports()).isEqualTo(1L);
            assertThat(p.transactions()).isEqualTo(9L);
        });
    }

    @Test
    void activityTrend_queriesEachDayAsItsOwnContiguousNonOverlappingWindow() {
        ArgumentCaptor<Instant> startCaptor = ArgumentCaptor.forClass(Instant.class);
        ArgumentCaptor<Instant> endCaptor = ArgumentCaptor.forClass(Instant.class);

        service.activityTrend();

        verify(customerCounts, times(7)).customerTransactionsCreatedBetween(startCaptor.capture(), endCaptor.capture());
        List<Instant> starts = startCaptor.getAllValues();
        List<Instant> ends = endCaptor.getAllValues();

        for (int i = 0; i < 7; i++) {
            assertThat(ends.get(i)).isAfter(starts.get(i));
        }
        // Day i's end is exactly day i+1's start -- back-to-back calendar days, no gap and no
        // double-counted instant between them.
        for (int i = 0; i < 6; i++) {
            assertThat(ends.get(i)).isEqualTo(starts.get(i + 1));
        }
    }
}
