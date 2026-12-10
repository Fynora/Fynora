package com.finora.people;

import com.finora.entity.User;
import com.finora.observability.jobs.BackgroundJobReport;
import com.finora.util.UserZone;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.Duration;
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
 * People Part 17 PR 1 (Sid, 2026-12-10): about 3 hours after an upload, a push if its Part 15 card is
 * still showing. Payments land only when the user taps Confirm in the app, so a push straight away would
 * arrive while they are looking at the card; tapping Got it within 3 hours means no push.
 *
 * <p>Daytime only (09:00 to 21:00 Indian time): one due at night waits for the morning run, and past 48
 * hours it is dropped. Once per upload (the outbox key), at most one People push a day
 * ({@link PeoplePushNotifier}), and only uploads after the launch instant V368 recorded (Sid: only new
 * from launch).
 *
 * <p>The SQL picks candidates cheaply; {@link PeopleService#uploadNews} then decides whether the card
 * still shows, read in its own read-only transaction before the push is queued in another.
 */
@Component
public class PeopleUploadNewsPush {

    private static final Logger log = LoggerFactory.getLogger(PeopleUploadNewsPush.class);

    static final Duration WAIT = Duration.ofHours(3);
    static final Duration GIVE_UP = Duration.ofHours(48);
    static final LocalTime SEND_FROM = LocalTime.of(9, 0);
    static final LocalTime SEND_UNTIL = LocalTime.of(21, 0);
    static final int PAGE = 500;

    @Value("${app.people.upload-news-push.enabled:true}")
    private boolean enabled = true;

    private final JdbcTemplate jdbc;
    private final PeopleService people;
    private final PeoplePushNotifier notifier;

    public PeopleUploadNewsPush(JdbcTemplate jdbc, PeopleService people, PeoplePushNotifier notifier) {
        this.jdbc = jdbc;
        this.people = people;
        this.notifier = notifier;
    }

    @Scheduled(fixedDelayString = "${app.people.upload-news-push.interval-ms:900000}",
            initialDelayString = "${app.people.upload-news-push.initial-delay-ms:300000}")
    public void scheduledRun() {
        if (!enabled) {
            BackgroundJobReport.switchedOff();
            return;
        }
        try {
            int sent = runDue(Instant.now());
            if (sent > 0) log.info("Sent {} after-upload people push(es).", sent);
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            log.warn("After-upload people push run failed; the next run will retry.", e);
        }
    }

    /** @return how many pushes were queued */
    public int runDue(Instant now) {
        ZonedDateTime local = now.atZone(UserZone.DEFAULT);
        LocalTime time = local.toLocalTime();
        if (time.isBefore(SEND_FROM) || !time.isBefore(SEND_UNTIL)) return 0;
        LocalDate today = local.toLocalDate();
        int sent = 0;
        // Postgres orders uuids as unsigned bytes: the all-zero uuid is the first, not Java's
        // smallest (80000000-...), which would skip every user whose id starts with 0 to 7.
        UUID after = new UUID(0L, 0L);
        while (true) {
            List<Candidate> page = candidates(now, today, after);
            for (Candidate c : page) {
                if (send(c, today)) sent++;
            }
            if (page.size() < PAGE) return sent;
            after = page.get(page.size() - 1).userId();
        }
    }

    private boolean send(Candidate c, LocalDate today) {
        try {
            UploadNews.UploadNewsDto news = people.uploadNews(c.userId());
            if (news == null || !c.importId().toString().equals(news.uploadKey())) return false;
            return notifier.sendUploadNews(c.userId(), news.uploadKey(), today);
        } catch (RuntimeException e) {
            BackgroundJobReport.itemFailed(e);
            // One user's failure must not cost everyone after them their push; nothing was queued, so
            // the next run tries again.
            log.warn("Could not queue an after-upload people push for user {}; retrying next run.", c.userId(), e);
            return false;
        }
    }

    record Candidate(UUID userId, UUID importId) {}

    /**
     * Users whose newest upload (as Part 15 picks it: newest not-superseded import, deleted or not) is
     * live, was confirmed 3 to 48 hours ago and after launch, has no push yet and no Got it, and who can
     * get a People push today. Keyset-paged by user id so users whose card turns out empty never crowd
     * out the rest.
     */
    List<Candidate> candidates(Instant now, LocalDate today, UUID after) {
        return jdbc.query("""
                SELECT u.id AS user_id, si.id AS import_id FROM users u
                  JOIN LATERAL (SELECT s.id, s.imported_at, s.deleted_at FROM statement_imports s
                                 WHERE s.user_id = u.id AND s.superseded_by IS NULL
                                 ORDER BY s.imported_at DESC, s.id LIMIT 1) si ON true
                 WHERE u.status = ? AND u.account_scope = ? AND u.id > ?
                   AND si.deleted_at IS NULL
                   AND si.imported_at >= ? AND si.imported_at <= ?
                   AND si.imported_at >= (SELECT started_at FROM people_push_start WHERE id = 1)
                   AND EXISTS (SELECT 1 FROM device_tokens d WHERE d.user_id = u.id AND d.revoked_at IS NULL)
                   AND COALESCE(
                           (SELECT p.enabled FROM notification_preferences p
                             WHERE p.user_id = u.id AND p.category = 'PEOPLE' AND p.channel = 'PUSH'),
                           (SELECT p.enabled FROM notification_preferences p
                             WHERE p.user_id = u.id AND p.category = 'FINANCIAL' AND p.channel = 'PUSH'),
                           true)
                   AND NOT EXISTS (SELECT 1 FROM notifications n
                                    WHERE n.notification_key = 'PEOPLE_UPLOAD_NEWS_' || si.id || ':PUSH')
                   AND NOT EXISTS (SELECT 1 FROM insight_acknowledgements a
                                    WHERE a.user_id = u.id AND a.kind = 'UPLOAD_NEWS' AND a.item_key = si.id::text)
                   AND NOT EXISTS (SELECT 1 FROM people_push_days d WHERE d.user_id = u.id AND d.day = ?)
                 ORDER BY u.id LIMIT ?
                """, (rs, n) -> new Candidate(rs.getObject("user_id", UUID.class), rs.getObject("import_id", UUID.class)),
                User.STATUS_ACTIVE, User.SCOPE_USER, after,
                OffsetDateTime.ofInstant(now.minus(GIVE_UP), ZoneOffset.UTC), OffsetDateTime.ofInstant(now.minus(WAIT), ZoneOffset.UTC), today, PAGE);
    }
}
