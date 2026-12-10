package com.finora.people;

import static org.assertj.core.api.Assertions.assertThat;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/** People Part 17 PR 1: one People push per user per Indian day, and once per upload. */
class PeoplePushNotifierIT extends AbstractIntegrationTest {

    private static final LocalDate DAY = LocalDate.of(2031, 5, 3);

    @Autowired private PeoplePushNotifier notifier;
    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbc;

    private User user() {
        User user = new User();
        user.setEmail("people-push-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("People Push IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private List<Map<String, Object>> pushesOf(User user) {
        return jdbc.queryForList("SELECT notification_key, type, category, channel, priority, title, message"
                + " FROM notifications WHERE user_id = ?", user.getId());
    }

    private int daysClaimed(User user) {
        return jdbc.queryForObject("SELECT count(*) FROM people_push_days WHERE user_id = ?", Integer.class, user.getId());
    }

    @Test
    void queuesTheUploadNewsPushWithLockScreenSafeWording() {
        User user = user();
        String upload = UUID.randomUUID().toString();

        assertThat(notifier.sendUploadNews(user.getId(), upload, DAY)).isTrue();

        List<Map<String, Object>> pushes = pushesOf(user);
        assertThat(pushes).hasSize(1);
        Map<String, Object> push = pushes.get(0);
        assertThat(push.get("notification_key")).isEqualTo("PEOPLE_UPLOAD_NEWS_" + upload + ":PUSH");
        assertThat(push.get("type")).isEqualTo("PEOPLE_UPLOAD_NEWS");
        assertThat(push.get("category")).isEqualTo("PEOPLE");
        assertThat(push.get("channel")).isEqualTo("PUSH");
        assertThat(push.get("priority")).isEqualTo("NORMAL");
        assertThat(push.get("title")).isEqualTo("Money with people");
        assertThat(push.get("message")).isEqualTo("Your latest statement has news about money with people. Tap to see it.");
        assertThat(daysClaimed(user)).isEqualTo(1);
    }

    @Test
    void theSameUploadIsNeverPushedTwice() {
        User user = user();
        String upload = UUID.randomUUID().toString();
        notifier.sendUploadNews(user.getId(), upload, DAY);

        assertThat(notifier.sendUploadNews(user.getId(), upload, DAY.plusDays(1))).isFalse();

        assertThat(pushesOf(user)).hasSize(1);
        // The refused second day is not held: something else may still go out on it.
        assertThat(daysClaimed(user)).isEqualTo(1);
    }

    @Test
    void atMostOnePeoplePushADay() {
        User user = user();
        notifier.sendUploadNews(user.getId(), UUID.randomUUID().toString(), DAY);

        assertThat(notifier.sendUploadNews(user.getId(), UUID.randomUUID().toString(), DAY)).isFalse();
        assertThat(notifier.sendUploadNews(user.getId(), UUID.randomUUID().toString(), DAY.plusDays(1))).isTrue();

        assertThat(pushesOf(user)).hasSize(2);
    }

    @Test
    void switchedOffSendsNothingAndHoldsNoDay() {
        User user = user();
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled)"
                + " VALUES (gen_random_uuid(), ?, 'PEOPLE', 'PUSH', false)", user.getId());

        assertThat(notifier.sendUploadNews(user.getId(), UUID.randomUUID().toString(), DAY)).isFalse();

        assertThat(pushesOf(user)).isEmpty();
        assertThat(daysClaimed(user)).isZero();
    }
}
