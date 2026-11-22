package com.finora.service;

import com.finora.dto.AdminDtos;
import com.finora.dto.AdminDtos.OperationalDashboardDto;
import com.finora.dto.AdminDtos.NeedsAttentionDto;
import com.finora.dto.AdminDtos.PreviousDayDto;
import com.finora.dto.AdminDtos.ActivationFunnelDto;
import com.finora.dto.AdminDtos.ActivityTrendPointDto;
import com.finora.dto.HealthDtos.AlertDto;
import com.finora.dto.HealthDtos.PlatformHealthDto;
import com.finora.entity.HeldStatement;
import com.finora.entity.ImportJob;
import com.finora.health.HealthStatus;
import com.finora.repository.HeldStatementRepository;
import com.finora.repository.ImportJobRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;

/**
 * "Is Finora healthy?" -- the Operational Dashboard's single aggregation point, meant to be the
 * admin portal's actual home screen rather than a launchpad into other pages. Every count here is
 * a real, live query against existing tables (same "cheap live aggregate" discipline as
 * AdminStatsService) -- see OperationalDashboardDto's own doc comment for what's real vs. an
 * honest substitute (importsWithSkippedRowsToday instead of a fabricated "failed imports").
 * health/alerts are entirely delegated to AdminHealthRegistryService, which is itself built on
 * the extensible HealthProvider registry -- this class never hardcodes which systems exist.
 *
 * <p>Every count of people, imports or transactions comes from {@link DashboardCustomerCounts}, so
 * staff accounts and accounts marked internal are left out, the same rule Activation uses. The
 * hold and background-job counts are not about people and stay platform-wide.
 */
@Service
public class AdminOperationalDashboardService {

    private static final Logger log = LoggerFactory.getLogger(AdminOperationalDashboardService.class);

    private static final int INACTIVITY_WINDOW_DAYS = 7;

    private final DashboardCustomerCounts customerCounts;
    private final AdminHealthRegistryService healthRegistryService;
    private final HeldStatementRepository heldStatementRepository;
    private final ImportJobRepository importJobRepository;
    private final com.finora.observability.jobs.BackgroundJobsService backgroundJobsService;

    public AdminOperationalDashboardService(DashboardCustomerCounts customerCounts,
                                             AdminHealthRegistryService healthRegistryService,
                                             HeldStatementRepository heldStatementRepository,
                                             ImportJobRepository importJobRepository,
                                             com.finora.observability.jobs.BackgroundJobsService backgroundJobsService) {
        this.customerCounts = customerCounts;
        this.healthRegistryService = healthRegistryService;
        this.heldStatementRepository = heldStatementRepository;
        this.importJobRepository = importJobRepository;
        this.backgroundJobsService = backgroundJobsService;
    }

    /**
     * Never lets the background-jobs count take the whole dashboard down: this screen is how an
     * admin learns anything is wrong. A failure here reads as none and is logged; the Background
     * jobs page itself shows the error.
     */
    private long backgroundJobsNeedingAttention() {
        try {
            return backgroundJobsService.countNeedingAttention();
        } catch (RuntimeException e) {
            log.warn("Could not count background jobs needing attention for the dashboard", e);
            return 0;
        }
    }

    /** The zone every platform-wide "today"/"this month" tile is bucketed by. Configurable rather
     *  than hardcoded so a deployment serving a different market can say so, and defaulted to the
     *  one this platform actually targets rather than to UTC or to the container's arbitrary
     *  system zone. An unparseable value falls back to the default rather than failing the whole
     *  dashboard -- the same safe-fallback shape UserZone uses for a user's own zone. */
    @Value("${app.platform.reporting-zone:Asia/Kolkata}")
    private String reportingZoneId;

    private ZoneId platformReportingZone() {
        try {
            return ZoneId.of(reportingZoneId);
        } catch (Exception e) {
            log.warn("app.platform.reporting-zone is not a recognized zone id ({}) -- falling back "
                    + "to Asia/Kolkata for platform-wide 'today' tiles.", reportingZoneId);
            return ZoneId.of("Asia/Kolkata");
        }
    }

    @Transactional(readOnly = true)
    public OperationalDashboardDto overview() {
        // Midnight in the PLATFORM's reporting zone, not "last 24 rolling hours" -- so an admin
        // comparing this tile against yesterday's same tile at any time of day is comparing like
        // periods.
        //
        // This used to hardcode ZoneOffset.UTC, justified as matching "how every other 'today'
        // concept in this codebase treats calendar days". That justification stopped being true:
        // NetWorthService, BudgetService, GoalService, AnalyticsService and DashboardService were
        // each changed to resolve calendar boundaries against the USER's timezone through the
        // shared UserZone helper, precisely because a fixed zone produced wrong day and month
        // attribution -- AnalyticsService's own comment notes that "for the first 5.5 hours of an
        // IST month it names the previous month". A platform-wide aggregate genuinely has no one
        // user's zone to adopt, so a fixed zone is still right here; what was wrong is that the
        // fixed zone was not the deployment's. On an India-targeted platform, UTC midnight meant
        // "active users today" and "imports today" reset at 05:30 IST and the first five and a
        // half hours of each working day were attributed to yesterday.
        ZoneId zone = platformReportingZone();
        LocalDate today = LocalDate.now(zone);
        Instant startOfToday = today.atStartOfDay(zone).toInstant();
        Instant startOfTomorrow = today.plusDays(1).atStartOfDay(zone).toInstant();
        Instant startOfYesterday = today.minusDays(1).atStartOfDay(zone).toInstant();

        long totalUsers = customerCounts.customers();
        // Days the app was actually used (user_activity_days, V249), not USER_LOGIN audit rows: a
        // session stays signed in for weeks, so counting logins showed "Active today 0" on days
        // people were importing statements.
        long activeUsersToday = customerCounts.activeCustomersOn(today);
        // Half-open day windows, so a row at exactly midnight belongs to one day only.
        long transactionsToday = customerCounts.customerTransactionsCreatedBetween(startOfToday, startOfTomorrow);
        long importsToday = customerCounts.customerImportsBetween(startOfToday, startOfTomorrow);
        long importsWithSkippedRowsToday =
                customerCounts.customerImportsWithSkippedRowsBetween(startOfToday, startOfTomorrow);

        // Same four "today" tiles, one calendar day earlier -- backs each tile's "vs yesterday"
        // delta. totalUsers deliberately has no sibling here; see PreviousDayDto's own doc comment.
        PreviousDayDto previousDay = new PreviousDayDto(
                customerCounts.activeCustomersOn(today.minusDays(1)),
                customerCounts.customerTransactionsCreatedBetween(startOfYesterday, startOfToday),
                customerCounts.customerImportsBetween(startOfYesterday, startOfToday),
                customerCounts.customerImportsWithSkippedRowsBetween(startOfYesterday, startOfToday));

        PlatformHealthDto health = healthRegistryService.platformHealth();
        List<AlertDto> alerts = alertsFrom(health);

        NeedsAttentionDto needsAttention = new NeedsAttentionDto(
                importsWithSkippedRowsToday,
                customerCounts.customersLockedOutAt(Instant.now()),
                customerCounts.customerTransactionsNeedingCategoryReview(),
                customerCounts.customerTransactionsFlaggedDuplicate(),
                // Undecided, not "status HELD": an assigned or investigating hold is still a user
                // waiting. complementOf rather than a list, so a future Status is counted until
                // someone decides it is a resolution -- the direction that keeps a hold visible.
                heldStatementRepository.countByStatusIn(EnumSet.complementOf(
                        EnumSet.copyOf(HeldStatement.Status.RESOLVED)))
                        + importJobRepository.countByStatusAndHeldStatementIdIsNull(
                                ImportJob.Status.HELD_FOR_TRUST_REVIEW),
                importJobRepository.countByStatus(ImportJob.Status.HELD_FOR_REVIEW),
                overdue(ImportJob.Status.HELD_FOR_TRUST_REVIEW),
                overdue(ImportJob.Status.HELD_FOR_REVIEW),
                backgroundJobsNeedingAttention(),
                customerCounts.suspectedStoreReviewRobots());

        // Insights row -- inverse of activeUsersToday's own source, walked back INACTIVITY_WINDOW_DAYS.
        // The account must predate the cutoff, otherwise a signup from an hour ago counts as
        // "inactive" (see DashboardCustomerCounts.customersInactiveSince).
        LocalDate inactivityCutoffDay = today.minusDays(INACTIVITY_WINDOW_DAYS);
        long inactiveUsersLast7Days = customerCounts.customersInactiveSince(
                inactivityCutoffDay, inactivityCutoffDay.atStartOfDay(zone).toInstant());

        return new OperationalDashboardDto(totalUsers, activeUsersToday, transactionsToday, importsToday,
                importsWithSkippedRowsToday, inactiveUsersLast7Days, previousDay, needsAttention, health, alerts);
    }

    /** D-27 PR3-D. See {@link ActivationFunnelDto}'s own class doc for exactly what "reached" and
     *  "simple snapshot" mean here. "Signed up" is {@link DashboardCustomerCounts#customers()}, the
     *  same figure as {@link #overview()}'s totalUsers tile, so the two never disagree. */
    @Transactional(readOnly = true)
    public ActivationFunnelDto activationFunnel() {
        return new ActivationFunnelDto(
                customerCounts.customers(),
                customerCounts.customersEverImported(),
                customerCounts.customersEverBudgeted(),
                customerCounts.customersEverSetGoal());
    }

    /**
     * Platform Activity chart: signups/imports/transactions for each of the last {@code days}
     * calendar days in the platform reporting zone, oldest first, today included.
     *
     * <p>One grouped query per figure over {@code [start of the first day, start of tomorrow)} --
     * three queries whatever the range, not three per day -- grouped by reporting-zone day with the
     * same customer-only rules {@link #overview()} uses for "today". A grouped query returns no row
     * for a day with nothing, so the loop emits every day and fills those with zero.
     *
     * @param days how many days, today included; the controller allows 7 or 30
     */
    @Transactional(readOnly = true)
    public List<ActivityTrendPointDto> activityTrend(int days) {
        ZoneId zone = platformReportingZone();
        LocalDate today = LocalDate.now(zone);
        LocalDate first = today.minusDays(days - 1L);
        Instant from = first.atStartOfDay(zone).toInstant();
        Instant to = today.plusDays(1).atStartOfDay(zone).toInstant();

        Map<LocalDate, Long> signups = customerCounts.customersCreatedByDay(from, to, zone);
        Map<LocalDate, Long> imports = customerCounts.customerImportsByDay(from, to, zone);
        Map<LocalDate, Long> transactions = customerCounts.customerTransactionsByDay(from, to, zone);

        List<ActivityTrendPointDto> points = new ArrayList<>(days);
        for (LocalDate day = first; !day.isAfter(today); day = day.plusDays(1)) {
            points.add(new ActivityTrendPointDto(
                    day,
                    signups.getOrDefault(day, 0L),
                    imports.getOrDefault(day, 0L),
                    transactions.getOrDefault(day, 0L)));
        }
        return points;
    }

    /**
     * The Growth band's figures: the last {@code days} reporting-zone days, today included, against
     * the {@code days} days before them. Each period is one half-open window from the start of its
     * first day to the start of the day after its last.
     *
     * @param days 7 or 30 (the controller allows nothing else)
     */
    @Transactional(readOnly = true)
    public AdminDtos.GrowthDto growth(int days) {
        ZoneId zone = platformReportingZone();
        LocalDate today = LocalDate.now(zone);
        LocalDate currentFirst = today.minusDays(days - 1L);
        LocalDate previousFirst = currentFirst.minusDays(days);
        return new AdminDtos.GrowthDto(days,
                growthPeriod(currentFirst, today, zone),
                growthPeriod(previousFirst, currentFirst.minusDays(1), zone));
    }

    private AdminDtos.GrowthPeriodDto growthPeriod(LocalDate first, LocalDate last, ZoneId zone) {
        Instant from = first.atStartOfDay(zone).toInstant();
        Instant to = last.plusDays(1).atStartOfDay(zone).toInstant();
        return new AdminDtos.GrowthPeriodDto(first, last,
                customerCounts.customersCreatedBetween(from, to),
                customerCounts.customersFirstImportedBetween(from, to),
                customerCounts.customerImportsBetween(from, to));
    }

    /** Every DEGRADED or DOWN provider becomes exactly one alert -- deliberately not a separate
     *  alerting engine with its own thresholds/rules, so there's one place (HealthProvider.check())
     *  that decides what counts as a problem, not two that could disagree. OFF (switched off on
     *  purpose) is not a problem and raises none. */
    private List<AlertDto> alertsFrom(PlatformHealthDto health) {
        return health.providers().stream()
                .filter(p -> p.status().equals(HealthStatus.DOWN.name())
                        || p.status().equals(HealthStatus.DEGRADED.name()))
                .map(p -> new AlertDto(
                        p.status().equals(HealthStatus.DOWN.name()) ? "critical" : "warning",
                        p.name(),
                        p.detail()))
                .toList();
    }

    /** Holds of one status past the 48-hour promise, one per review -- see
     *  {@link ImportJobRepository#summarizeOverdueHolds}. */
    private AdminDtos.OverdueHoldsDto overdue(ImportJob.Status status) {
        ImportJobRepository.OverdueHoldSummary summary = importJobRepository.summarizeOverdueHolds(
                status, Instant.now().minus(ImportJob.HOLD_PROMISE), HeldStatement.Status.RESOLVED);
        return new AdminDtos.OverdueHoldsDto(summary.getCount(), summary.getOldest());
    }
}
