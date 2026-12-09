package com.finora.service;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.EncodedResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V364, which removes what earlier account deletions left in two tables the purge had no line for
 * (security review FYN-21). Flyway has already applied it to the empty test database, so the file
 * runs here again over rows shaped the way an earlier deletion left them. Every value is synthetic.
 */
class V364ClearLeftoverRowsOfDeletedAccountsIT extends AbstractIntegrationTest {

    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private DataSource dataSource;

    private UUID accountWithLeftoverRows(String status) {
        User user = new User();
        user.setEmail("v364-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("V364 IT User");
        user.setStatus(status);
        UUID userId = userRepository.save(user).getId();
        jdbc.update("INSERT INTO v118_dropped_budgets (budget_id, user_id, monthly_limit, dropped_at) VALUES (?, ?, ?, now())",
                UUID.randomUUID(), userId, new BigDecimal("1500.00"));
        jdbc.update("INSERT INTO custom_push_daily_cap (user_id, day_ist, slot, campaign_id) VALUES (?, ?, 1, ?)",
                userId, LocalDate.now(), UUID.randomUUID());
        jdbc.update("INSERT INTO custom_push_daily_cap (user_id, day_ist, slot, campaign_id) VALUES (?, ?, 2, ?)",
                userId, LocalDate.now(), UUID.randomUUID());
        return userId;
    }

    private int rows(String table, UUID userId) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE user_id = ?", Integer.class, userId);
    }

    private void runV364() throws Exception {
        try (Connection connection = dataSource.getConnection()) {
            ScriptUtils.executeSqlScript(connection, new EncodedResource(
                    new ClassPathResource("db/migration/V364__clear_leftover_rows_of_deleted_accounts.sql")));
        }
    }

    @Test
    void aDeletedAccountsLeftoverRows_areRemoved() throws Exception {
        UUID deleted = accountWithLeftoverRows(User.STATUS_DELETED);

        runV364();

        assertThat(rows("v118_dropped_budgets", deleted)).isZero();
        assertThat(rows("custom_push_daily_cap", deleted)).isZero();
    }

    /** Anyone whose deletion has not finished keeps their rows: a live customer's daily cap is in
     *  use, and an account still awaiting deletion is the sweep's to clear. */
    @Test
    void accountsThatAreNotDeleted_keepTheirRows() throws Exception {
        UUID active = accountWithLeftoverRows(User.STATUS_ACTIVE);
        UUID deactivated = accountWithLeftoverRows(User.STATUS_DEACTIVATED);
        UUID awaitingDeletion = accountWithLeftoverRows(User.STATUS_PENDING_DELETION);
        accountWithLeftoverRows(User.STATUS_DELETED);

        runV364();

        for (UUID kept : new UUID[]{active, deactivated, awaitingDeletion}) {
            assertThat(rows("v118_dropped_budgets", kept)).isEqualTo(1);
            assertThat(rows("custom_push_daily_cap", kept)).isEqualTo(2);
        }
    }

    @Test
    void runningItTwice_changesNothingMore() throws Exception {
        UUID active = accountWithLeftoverRows(User.STATUS_ACTIVE);
        UUID deleted = accountWithLeftoverRows(User.STATUS_DELETED);

        runV364();
        runV364();

        assertThat(rows("custom_push_daily_cap", deleted)).isZero();
        assertThat(rows("custom_push_daily_cap", active)).isEqualTo(2);
    }
}
