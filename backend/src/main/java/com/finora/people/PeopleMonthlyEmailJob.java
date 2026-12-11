package com.finora.people;

import com.finora.entity.User;
import com.finora.notification.api.NotificationRequest;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.util.UserZone;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * People Part 17 PR 3 (Sid, 2026-12-11): queues the monthly "With people" email. Hourly, 10:00 to 20:00
 * Indian time, on days 1 to 3 of the month (days 2 and 3 catch anyone a deploy or failure missed). Only for
 * a user who turned it on, with a verified address; once a month (the outbox key); never for a month with
 * nothing to say. The outbox row carries only the month: the email is built when it is sent.
 */
@Component
public class PeopleMonthlyEmailJob {

    private static final Logger log = LoggerFactory.getLogger(PeopleMonthlyEmailJob.class);

    static final LocalTime SEND_FROM = LocalTime.of(10, 0);
    static final LocalTime SEND_UNTIL = LocalTime.of(20, 0);
    static final int LAST_DAY = 3;
    static final int PAGE = 500;

    @Value("${app.people.monthly-email.enabled:true}")
    private boolean enabled = true;

    /**
     * Users whose month had nothing to say, and the day that was found. Building a summary reads all of a
     * user's People data, so one with nothing is checked once a day (days 1-3), not every hour. In memory
     * only: a restart checks once more, and nothing about the user is stored.
     */
    private final Map<UUID, LocalDate> nothingOn = new java.util.concurrent.ConcurrentHashMap<>();

    private final JdbcTemplate jdbc;
    private final PeopleService people;
    private final NotificationService notifications;

    public PeopleMonthlyEmailJob(JdbcTemplate jdbc, PeopleService people, NotificationService notifications) {
        this.jdbc = jdbc;
        this.people = people;
        this.notifications = notifications;
    }

    @Scheduled(fixedDelayString = "${app.people.monthly-email.interval-ms:3600000}",
            initialDelayString = "${app.people.monthly-email.initial-delay-ms:300000}")
    public void scheduledRun() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        try {
            int queued = runDue(Instant.now());
            if (queued > 0) log.info("Queued {} monthly people email(s).", queued);
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            log.warn("Monthly people email run failed; the next run will retry.", e);
        }
    }

    /** The outbox key: one email per user per month (keys are unique across all users, V125). */
    static String key(UUID userId, YearMonth month) {
        return "PEOPLE_MONTHLY_" + userId + "_" + month;
    }

    /** @return how many emails were queued */
    public int runDue(Instant now) {
        ZonedDateTime local = now.atZone(UserZone.DEFAULT);
        LocalTime time = local.toLocalTime();
        if (local.getDayOfMonth() > LAST_DAY || time.isBefore(SEND_FROM) || !time.isBefore(SEND_UNTIL)) return 0;
        LocalDate today = local.toLocalDate();
        YearMonth month = YearMonth.from(today).minusMonths(1);
        nothingOn.values().removeIf(day -> !day.equals(today));
        int queued = 0;
        // Postgres orders uuids as unsigned bytes: the all-zero uuid is the first.
        UUID after = new UUID(0L, 0L);
        while (true) {
            List<UUID> page = candidates(month, after);
            for (UUID userId : page) {
                if (queue(userId, month, today)) queued++;
            }
            if (page.size() < PAGE) return queued;
            after = page.get(page.size() - 1);
        }
    }

    private boolean queue(UUID userId, YearMonth month, LocalDate today) {
        try {
            if (today.equals(nothingOn.get(userId))) return false;
            if (people.monthlySummary(userId, month, today).isEmpty()) {
                nothingOn.put(userId, today);
                return false;
            }
            return !notifications.request(NotificationRequest.of(userId, NotificationType.PEOPLE_MONTHLY,
                    NotificationCategory.PEOPLE, NotificationPriority.NORMAL, key(userId, month),
                    Set.of(NotificationChannel.EMAIL), Map.of("month", month.toString()))).isEmpty();
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            // One user's failure must not cost everyone after them; nothing was queued, so the next run retries.
            log.warn("Could not queue the monthly people email for user {}; retrying next run.", userId, e);
            return false;
        }
    }

    /** Users who turned the email on, with a verified address, People data, and no email this month yet. */
    List<UUID> candidates(YearMonth month, UUID after) {
        return jdbc.queryForList("""
                SELECT u.id FROM users u
                 WHERE u.status = ? AND u.account_scope = ? AND u.email_verified AND u.id > ?
                   AND EXISTS (SELECT 1 FROM notification_preferences p
                                WHERE p.user_id = u.id AND p.category = 'PEOPLE' AND p.channel = 'EMAIL' AND p.enabled)
                   AND (EXISTS (SELECT 1 FROM loan_entries le WHERE le.user_id = u.id)
                        OR EXISTS (SELECT 1 FROM split_parts sp WHERE sp.user_id = u.id))
                   AND NOT EXISTS (SELECT 1 FROM notifications n
                                    WHERE n.notification_key = 'PEOPLE_MONTHLY_' || u.id || '_' || ? || ':EMAIL')
                 ORDER BY u.id LIMIT ?
                """, UUID.class, User.STATUS_ACTIVE, User.SCOPE_USER, after, month.toString(), PAGE);
    }
}
