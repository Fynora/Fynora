package com.finora.observability.jobs;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.service.EmailLayout;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.util.EmailMasking;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Every 5 minutes: works out each job's state, sends the background-job emails it calls for, and
 * deletes failure records older than 30 days.
 *
 * <p>Runs on every backend instance. Each email is claimed with a conditional update first
 * ({@link BackgroundJobStore#claimEmail}), so two instances never send the same one; an email that
 * reached nobody gives its claim back and is tried again at the next check. Pruning always
 * runs; the emails only when {@code app.background-job-alerts.enabled} is true, except the trace
 * retention check-in's and the money jobs', which that switch does not hold back ({@link #emails}). This checker is a
 * recorded job too, and the page works out "overdue" itself, so a stuck checker still shows.
 */
@Component
public class BackgroundJobAlertChecker {

    private static final Logger log = LoggerFactory.getLogger(BackgroundJobAlertChecker.class);
    static final String RECIPIENT_PERMISSION = "PLATFORM_DIAGNOSTICS_VIEW";

    private final JobScheduleRegistry registry;
    private final BackgroundJobStore store;
    private final UserRepository userRepository;
    private final EmailProvider emailProvider;
    private final EmailProperties emailProperties;
    private final boolean alertsEnabled;
    private final boolean moneyJobAlertsEnabled;
    private final Clock clock;
    /** Money jobs that were overdue at this instance's previous check; see {@link #worthAMoneyJobEmail}. */
    private final Set<String> overdueAtLastCheck = ConcurrentHashMap.newKeySet();

    @Autowired
    public BackgroundJobAlertChecker(JobScheduleRegistry registry, BackgroundJobStore store,
                                     UserRepository userRepository, EmailProvider emailProvider,
                                     EmailProperties emailProperties,
                                     @Value("${app.background-job-alerts.enabled:false}") boolean alertsEnabled,
                                     @Value("${app.background-job-alerts.money-jobs-enabled:true}") boolean moneyJobAlertsEnabled) {
        this(registry, store, userRepository, emailProvider, emailProperties, alertsEnabled, moneyJobAlertsEnabled,
                Clock.systemUTC());
    }

    BackgroundJobAlertChecker(JobScheduleRegistry registry, BackgroundJobStore store, UserRepository userRepository,
                              EmailProvider emailProvider, EmailProperties emailProperties,
                              boolean alertsEnabled, boolean moneyJobAlertsEnabled, Clock clock) {
        this.registry = registry;
        this.store = store;
        this.userRepository = userRepository;
        this.emailProvider = emailProvider;
        this.emailProperties = emailProperties;
        this.alertsEnabled = alertsEnabled;
        this.moneyJobAlertsEnabled = moneyJobAlertsEnabled;
        this.clock = clock;
    }

    /** The same checker with the general emails switched on or off. */
    BackgroundJobAlertChecker withAlertsEnabled(boolean enabled) {
        return new BackgroundJobAlertChecker(registry, store, userRepository, emailProvider, emailProperties,
                enabled, moneyJobAlertsEnabled, clock);
    }

    /** The same checker with the money jobs' emails switched on or off. */
    BackgroundJobAlertChecker withMoneyJobAlertsEnabled(boolean enabled) {
        return new BackgroundJobAlertChecker(registry, store, userRepository, emailProvider, emailProperties,
                alertsEnabled, enabled, clock);
    }

    /** The same checker reading another clock. */
    BackgroundJobAlertChecker withClock(Clock other) {
        return new BackgroundJobAlertChecker(registry, store, userRepository, emailProvider, emailProperties,
                alertsEnabled, moneyJobAlertsEnabled, other);
    }

    @Scheduled(fixedDelayString = "${app.background-job-alerts.interval-ms:300000}",
               initialDelayString = "${app.background-job-alerts.initial-delay-ms:120000}")
    public void check() {
        Instant now = clock.instant();
        store.pruneFailuresBefore(now.minus(BackgroundJobsService.FAILURE_HISTORY));

        Map<String, BackgroundJobStatus> statuses = store.findAll().stream()
                .collect(Collectors.toMap(BackgroundJobStatus::jobKey, Function.identity()));
        List<User> recipients = null;
        for (JobSchedule schedule : registry.all()) {
            if (!emails(schedule)) continue;
            try {
                BackgroundJobStatus status = statuses.get(schedule.key());
                JobState state = OverdueRule.state(schedule, status, registry.appStartedAt(), now);
                Optional<AlertKind> kind = BackgroundJobAlertDecision.decide(state, status, now);
                boolean lateBefore = state == JobState.OVERDUE
                        ? !overdueAtLastCheck.add(schedule.key()) : overdueAtLastCheck.remove(schedule.key());
                if (kind.isEmpty()) continue;
                if (kind.get() == AlertKind.BROKEN && onlyAsMoneyJob(schedule)
                        && !worthAMoneyJobEmail(state, status, lateBefore)) continue;
                String expected = status == null ? null : status.lastEmailKind();
                if (store.claimEmail(schedule.key(), expected, kind.get(), now) != 1) continue;
                if (recipients == null) {
                    recipients = userRepository.findByPermissionNameAndAccountScope(RECIPIENT_PERMISSION, User.SCOPE_ADMIN);
                }
                if (!send(recipients, kind.get(), facts(schedule, status, state, now))) {
                    store.releaseEmail(schedule.key(), kind.get(), now, status);
                }
            } catch (RuntimeException e) {
                log.warn("Background job alert check failed for {}", schedule.key(), e);
                BackgroundJobReport.itemFailed(e);
            }
        }
    }

    /**
     * The check-in emails whatever the switch says: Sid turned the job emails off on 2026-11-15 over
     * nightly false alarms, and asked for this one on 2026-12-20. It can send at most three per
     * silence, and what it reports is a deleted customer's statement copy possibly left behind. With
     * the endpoint off no report can come, so there is nothing to say.
     */
    private boolean emails(JobSchedule schedule) {
        if (schedule.source() == JobSchedule.Source.CHECK_IN) return schedule.offReason() == null;
        return alertsEnabled || onlyAsMoneyJob(schedule);
    }

    /**
     * Emails although the general switch is off, because the job is one of
     * {@link BackgroundJobCatalog#MONEY_JOBS}. The false alarms of 2026-11-15 were all GitHub's
     * nightly checks, which GitHub starts hours late, and none of those is on the list.
     */
    private boolean onlyAsMoneyJob(JobSchedule schedule) {
        return !alertsEnabled && moneyJobAlertsEnabled && BackgroundJobCatalog.MONEY_JOBS.contains(schedule.key());
    }

    /**
     * Whether a money job's trouble has lasted long enough to be real. A crash is, at once. One failed
     * item is only when the next run fails too: a network blip mends itself. A late run is only when it
     * is still late at the next check: all jobs share one scheduler thread, so after another job's long
     * run this checker can get its turn before a job that is next in line.
     */
    private static boolean worthAMoneyJobEmail(JobState state, BackgroundJobStatus status, boolean lateBefore) {
        return switch (state) {
            case OVERDUE -> lateBefore;
            case PARTLY_FAILED -> status.consecutiveFailures() >= 2;
            default -> true;
        };
    }

    private BackgroundJobAlertEmails.Facts facts(JobSchedule schedule, BackgroundJobStatus status, JobState state,
                                                 Instant now) {
        BackgroundJobCatalog.JobInfo info = BackgroundJobCatalog.infoFor(schedule.key());
        String error = null;
        if (state == JobState.CRASHED || state == JobState.PARTLY_FAILED) {
            error = store.failuresSince(schedule.key(), now.minus(BackgroundJobsService.FAILURE_HISTORY)).stream()
                    .findFirst().map(BackgroundJobFailure::errorSummary).orElse(null);
        }
        boolean running = OverdueRule.isRunning(schedule, status);
        Instant lastRun = status == null ? null
                : status.lastFinishedAt() != null ? status.lastFinishedAt() : status.lastStartedAt();
        Instant brokenSince = state == JobState.OVERDUE
                ? OverdueRule.overdueAt(schedule, status, registry.appStartedAt())
                : status == null ? null : status.brokenSince();
        return new BackgroundJobAlertEmails.Facts(info.name(), info.purpose(), state,
                status == null ? 0 : status.lastFailedItems(), status == null ? 0 : status.lastHandled(), error,
                brokenSince, running ? null : lastRun, running ? status.lastStartedAt() : null,
                registry.appStartedAt(), status == null ? null : status.lastSuccessAt(),
                adminBaseUrl() + "/background-jobs?job=" + java.net.URLEncoder.encode(schedule.key(), java.nio.charset.StandardCharsets.UTF_8),
                schedule.source());
    }

    /** Whether at least one admin was sent it. */
    private boolean send(List<User> recipients, AlertKind kind, BackgroundJobAlertEmails.Facts facts) {
        if (recipients.isEmpty()) {
            log.warn("No admin holds {} -- background job email \"{}\" not sent", RECIPIENT_PERMISSION,
                    BackgroundJobAlertEmails.subject(kind, facts.name()));
            return false;
        }
        boolean delivered = false;
        String subject = BackgroundJobAlertEmails.subject(kind, facts.name());
        String html = BackgroundJobAlertEmails.html(kind, facts);
        for (User recipient : recipients) {
            try {
                EmailResult result = emailProvider.send(EmailMessage.html(recipient.getEmail(), subject,
                        EmailLayout.staffAlert(subject, html, emailProperties.resolveBaseUrl(null))));
                delivered |= result.success();
                if (!result.success()) {
                    log.warn("Background job email to {} failed: {}", EmailMasking.mask(recipient.getEmail()),
                            result.failureReason());
                }
            } catch (RuntimeException e) {
                log.warn("Background job email to {} threw", EmailMasking.mask(recipient.getEmail()), e);
            }
        }
        return delivered;
    }

    private String adminBaseUrl() {
        String base = emailProperties.getAdminAppBaseUrl();
        return base == null ? "" : base;
    }
}
