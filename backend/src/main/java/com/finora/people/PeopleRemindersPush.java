package com.finora.people;

import com.finora.entity.User;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.util.UserZone;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * People Part 17 PR 2 (Sid, 2026-12-11): reminders about money with people, from the questions Insights
 * already asks. Hourly, 10:00 to 20:00 Indian time; at most one People push a user a day, shared with the
 * after-upload push ({@link PeoplePushNotifier}); each reminder once, ever (its outbox key); none about a
 * day before launch (V368), so nobody gets a run of pushes about old balances.
 *
 * <p>On a busy day the first of {@link PeopleService#reminders} goes out: due dates, then reimbursements,
 * then money owed a while, oldest first. The rest wait for the following days.
 */
@Component
public class PeopleRemindersPush {

    private static final Logger log = LoggerFactory.getLogger(PeopleRemindersPush.class);

    static final LocalTime SEND_FROM = LocalTime.of(10, 0);
    static final LocalTime SEND_UNTIL = LocalTime.of(20, 0);
    static final int PAGE = 500;

    @Value("${app.people.reminders-push.enabled:true}")
    private boolean enabled = true;

    private final JdbcTemplate jdbc;
    private final PeopleService people;
    private final PeoplePushNotifier notifier;

    public PeopleRemindersPush(JdbcTemplate jdbc, PeopleService people, PeoplePushNotifier notifier) {
        this.jdbc = jdbc;
        this.people = people;
        this.notifier = notifier;
    }

    @Scheduled(fixedDelayString = "${app.people.reminders-push.interval-ms:3600000}",
            initialDelayString = "${app.people.reminders-push.initial-delay-ms:300000}")
    public void scheduledRun() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        try {
            int sent = runDue(Instant.now());
            if (sent > 0) log.info("Sent {} people reminder push(es).", sent);
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            log.warn("People reminders run failed; the next run will retry.", e);
        }
    }

    /** @return how many pushes were queued */
    public int runDue(Instant now) {
        ZonedDateTime local = now.atZone(UserZone.DEFAULT);
        LocalTime time = local.toLocalTime();
        if (time.isBefore(SEND_FROM) || !time.isBefore(SEND_UNTIL)) return 0;
        LocalDate today = local.toLocalDate();
        LocalDate launchDay = jdbc.queryForObject("SELECT started_at FROM people_push_start WHERE id = 1",
                java.time.OffsetDateTime.class).atZoneSameInstant(UserZone.DEFAULT).toLocalDate();
        int sent = 0;
        // Postgres orders uuids as unsigned bytes: the all-zero uuid is the first.
        UUID after = new UUID(0L, 0L);
        while (true) {
            List<UUID> page = candidates(today, after);
            for (UUID userId : page) {
                if (send(userId, today, launchDay)) sent++;
            }
            if (page.size() < PAGE) return sent;
            after = page.get(page.size() - 1);
        }
    }

    private boolean send(UUID userId, LocalDate today, LocalDate launchDay) {
        try {
            for (PeopleReminder r : people.reminders(userId, today, launchDay)) {
                if (alreadySent(r)) continue;
                // The first unsent one, sent or refused: either way nothing else goes today.
                return notifier.sendReminder(userId, r, today);
            }
            return false;
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            // One user's failure must not cost everyone after them; nothing was queued, so the next run retries.
            log.warn("Could not queue a people reminder for user {}; retrying next run.", userId, e);
            return false;
        }
    }

    private boolean alreadySent(PeopleReminder r) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM notifications WHERE notification_key = ?)",
                Boolean.class, r.outboxKey() + ":PUSH"));
    }

    /**
     * Users who can get a People push today and have any money with people to be reminded about.
     * Keyset-paged by user id.
     */
    List<UUID> candidates(LocalDate today, UUID after) {
        return jdbc.queryForList("""
                SELECT u.id FROM users u
                 WHERE u.status = ? AND u.account_scope = ? AND u.id > ?
                   AND (EXISTS (SELECT 1 FROM loan_entries le WHERE le.user_id = u.id)
                        OR EXISTS (SELECT 1 FROM split_parts sp WHERE sp.user_id = u.id))
                   AND EXISTS (SELECT 1 FROM device_tokens d WHERE d.user_id = u.id AND d.revoked_at IS NULL)
                   AND COALESCE(
                           (SELECT p.enabled FROM notification_preferences p
                             WHERE p.user_id = u.id AND p.category = 'PEOPLE' AND p.channel = 'PUSH'),
                           (SELECT p.enabled FROM notification_preferences p
                             WHERE p.user_id = u.id AND p.category = 'FINANCIAL' AND p.channel = 'PUSH'),
                           true)
                   AND NOT EXISTS (SELECT 1 FROM people_push_days d WHERE d.user_id = u.id AND d.day = ?)
                 ORDER BY u.id LIMIT ?
                """, UUID.class, User.STATUS_ACTIVE, User.SCOPE_USER, after, today, PAGE);
    }
}
