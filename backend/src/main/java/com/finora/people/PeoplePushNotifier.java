package com.finora.people;

import com.finora.notification.api.NotificationRequest;
import com.finora.notification.api.NotificationService;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import java.time.LocalDate;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * People Part 17: queues pushes about money with people, at most one per user per Indian day
 * ({@code people_push_days}). The day is claimed in the same transaction that queues the push, and
 * given back when nothing was queued (switched off, or that push already went out), so a refused push
 * never costs the user another one that day.
 */
@Component
public class PeoplePushNotifier {

    private final JdbcTemplate jdbc;
    private final NotificationService notifications;
    private final TransactionTemplate tx;

    public PeoplePushNotifier(JdbcTemplate jdbc, NotificationService notifications, PlatformTransactionManager txManager) {
        this.jdbc = jdbc;
        this.notifications = notifications;
        this.tx = new TransactionTemplate(txManager);
    }

    /** The outbox key of an upload's push, before the channel suffix the outbox adds. */
    public static String uploadNewsKey(String uploadKey) {
        return "PEOPLE_UPLOAD_NEWS_" + uploadKey;
    }

    /**
     * The after-upload push (lock-screen safe wording, no params).
     *
     * @return whether it was queued
     */
    public boolean sendUploadNews(UUID userId, String uploadKey, LocalDate istDay) {
        return send(NotificationRequest.of(userId, NotificationType.PEOPLE_UPLOAD_NEWS, NotificationCategory.PEOPLE,
                NotificationPriority.NORMAL, uploadNewsKey(uploadKey), Set.of(NotificationChannel.PUSH), Map.of()), istDay);
    }

    /**
     * A daily reminder (Part 17 PR 2). Its key and wording never name the person; who it is about goes in
     * the notification's params, for the phone's lookup when it is tapped.
     *
     * @return whether it was queued
     */
    public boolean sendReminder(UUID userId, PeopleReminder r, LocalDate istDay) {
        return send(NotificationRequest.of(userId, r.kind().type(), NotificationCategory.PEOPLE, NotificationPriority.NORMAL,
                r.outboxKey(), Set.of(NotificationChannel.PUSH), Map.of("personKey", r.personKey())), istDay);
    }

    private boolean send(NotificationRequest request, LocalDate istDay) {
        Boolean sent = tx.execute(status -> {
            int claimed = jdbc.update("INSERT INTO people_push_days (user_id, day, notification_key) VALUES (?, ?, ?)"
                    + " ON CONFLICT DO NOTHING", request.userId(), istDay, request.notificationKey());
            if (claimed == 0) return false;
            if (notifications.request(request).isEmpty()) {
                status.setRollbackOnly();
                return false;
            }
            return true;
        });
        return Boolean.TRUE.equals(sent);
    }
}
