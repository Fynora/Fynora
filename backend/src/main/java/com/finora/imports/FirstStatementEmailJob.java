package com.finora.imports;

import com.finora.entity.User;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.service.StatementStatusNotifier;
import com.finora.util.UserZone;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.UUID;

/**
 * One email, the day after sign-up, to a customer who has not saved a statement: how to get the file
 * from their bank, that a locked PDF is fine, and a button to Import. Design:
 * docs/superpowers/specs/2026-12-20-first-statement-email-design.md.
 *
 * <p>{@link StatementMonthStartNudge} asks for a first statement too, but only as a push on the 3rd of
 * a month, which a customer who never allowed notifications or removed the app cannot get.
 *
 * <h2>Limits</h2>
 * <ul>
 *   <li>Once per customer, ever: the outbox key carries the customer and no date
 *       ({@link StatementStatusNotifier#notifyFirstStatement}).</li>
 *   <li>Only sign-ups between {@link #WAIT} and {@code max-age-days} old. The upper limit keeps the
 *       first run from emailing everyone who ever signed up.</li>
 *   <li>Only an address the customer proved is theirs: an unconfirmed one may be someone else's.</li>
 *   <li>Nobody with a statement already on its way, nobody using Import today, nobody sent
 *       another email about a statement in the last {@link #AFTER_ANOTHER_EMAIL}, and nobody our team
 *       has already emailed to send a statement again.</li>
 *   <li>A customer who switched statement emails off is never a candidate, so they cannot stay due on
 *       every run. The outbox would refuse them anyway.</li>
 * </ul>
 */
@Component
public class FirstStatementEmailJob {

    private static final Logger log = LoggerFactory.getLogger(FirstStatementEmailJob.class);

    /** How long after sign-up the email becomes due. */
    static final Duration WAIT = Duration.ofHours(24);
    /** Quiet time after any other email about a statement: "your statement wasn't imported" must not be
     *  followed within the hour by "add your first statement". */
    static final Duration AFTER_ANOTHER_EMAIL = Duration.ofHours(24);
    /** Sent from this India time, on any day. */
    static final LocalTime SEND_FROM = LocalTime.of(10, 0);
    /** Never sent at or after this India time; whoever is left waits for the next morning. */
    static final LocalTime SEND_UNTIL = LocalTime.of(20, 0);
    /** Customers read per run. A backlog drains over the next runs: an emailed customer drops out. */
    static final int BATCH_SIZE = 500;

    @Value("${app.reminders.first-statement.enabled:true}")
    private boolean enabled;

    private final JdbcTemplate jdbc;
    private final StatementStatusNotifier notifier;
    private final Duration maxAge;

    public FirstStatementEmailJob(JdbcTemplate jdbc, StatementStatusNotifier notifier,
                                  @Value("${app.reminders.first-statement.max-age-days:4}") int maxAgeDays) {
        this.jdbc = jdbc;
        this.notifier = notifier;
        this.maxAge = Duration.ofDays(maxAgeDays);
    }

    /** Hourly by default. {@code fixedDelay}, as the other sweeps use, so a slow run cannot overlap
     *  the next. */
    @Scheduled(fixedDelayString = "${app.reminders.first-statement.interval-ms:3600000}",
            initialDelayString = "${app.reminders.first-statement.initial-delay-ms:300000}")
    public void scheduledRun() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        try {
            int users = runDue(Instant.now());
            if (users > 0) log.info("Queued the first-statement email for {} user(s).", users);
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            log.warn("First-statement email run failed; the next run will retry.", e);
        }
    }

    /** One run as of {@code now}. Returns how many emails were queued. Does not consult the enabled
     *  flag, so tests can drive it directly. */
    public int runDue(Instant now) {
        LocalTime time = now.atZone(UserZone.DEFAULT).toLocalTime();
        if (time.isBefore(SEND_FROM) || !time.isBefore(SEND_UNTIL)) return 0;
        int queued = 0;
        for (UUID userId : due(now)) {
            try {
                if (notifier.notifyFirstStatement(userId)) queued++;
            } catch (RuntimeException e) {
                BackgroundJobReport.itemFailed(e);
                // One customer's failure must not cost everyone after them their email. Nothing was
                // queued, so the next run tries again.
                log.warn("Could not queue the first-statement email for user {}; retrying next run.", userId, e);
            }
        }
        return queued;
    }

    /**
     * The customers to email now. "No statement" counts deleted ones too ({@code
     * ActivationFacts.hasEverImported}'s rule): someone who saved one and removed it knows how. A job
     * that is not COMPLETED, FAILED or CANCELLED is being read or held for our check, and a status
     * added later counts the same way, the quieter side. A staged statement has its own reminder
     * ({@link UnconfirmedImportReminder}).
     */
    List<UUID> due(Instant now) {
        ZonedDateTime local = now.atZone(UserZone.DEFAULT);
        return jdbc.queryForList("""
                SELECT u.id FROM users u
                 WHERE u.status = ? AND u.account_scope = ? AND NOT u.internal_account
                   AND u.phone_verified AND u.email_verified
                   AND u.created_at <= ? AND u.created_at > ?
                   AND COALESCE(
                           (SELECT p.enabled FROM notification_preferences p
                             WHERE p.user_id = u.id AND p.category = 'FINANCIAL' AND p.channel = 'EMAIL'),
                           true)
                   AND NOT EXISTS (SELECT 1 FROM statement_imports si WHERE si.user_id = u.id)
                   AND NOT EXISTS (SELECT 1 FROM import_jobs j
                                    WHERE j.user_id = u.id AND j.status NOT IN ('COMPLETED', 'FAILED', 'CANCELLED'))
                   AND NOT EXISTS (SELECT 1 FROM import_sessions s
                                    WHERE s.user_id = u.id AND s.status = 'STAGED' AND s.expires_at > ?)
                   AND NOT EXISTS (SELECT 1 FROM import_funnel_days f
                                    WHERE f.user_id = u.id AND f.funnel_date >= ?)
                   AND NOT EXISTS (SELECT 1 FROM notifications n
                                    WHERE n.user_id = u.id AND n.type = 'IMPORT_RESEND_REQUESTED')
                   AND NOT EXISTS (SELECT 1 FROM notifications n
                                    WHERE n.user_id = u.id AND n.channel = 'EMAIL'
                                      AND starts_with(n.type, 'IMPORT_') AND n.created_at > ?)
                   AND NOT EXISTS (SELECT 1 FROM notifications n
                                    WHERE n.notification_key = 'FIRST_STATEMENT_REMINDER_' || u.id || ':EMAIL')
                 ORDER BY u.created_at LIMIT ?
                """, UUID.class, User.STATUS_ACTIVE, User.SCOPE_USER, utc(now.minus(WAIT)), utc(now.minus(maxAge)),
                utc(now), local.toLocalDate(), utc(now.minus(AFTER_ANOTHER_EMAIL)), BATCH_SIZE);
    }

    /** java.time for the driver, as the rest of the code passes instants (ProductionCodeHygieneTest). */
    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }
}
