package com.finora.repository;

import static org.assertj.core.api.Assertions.assertThat;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * What happens to a user's rows if the user row itself is removed.
 *
 * <p>The same rule is asserted by {@code e2e/tests/workflow/isolation.spec.ts} ("records which
 * user_id foreign keys still block account deletion"). That suite runs only at night, so a table
 * created without the rule reached main and was found a day later (V341,
 * user_counterparty_answers). As an {@code *IT} this runs on every push to main, minutes after a
 * merge; a pull request in the public repository runs unit tests only, so it does not run there.
 * The two lists must stay the same.
 */
class UserForeignKeyDeleteRuleIT extends AbstractIntegrationTest {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private UserRepository userRepository;

    @Test
    void onlyTheKnownTablesBlockDeletingAUser() {
        List<String> blocking = jdbcTemplate.queryForList("""
                select distinct tc.table_name
                  from information_schema.table_constraints tc
                  join information_schema.referential_constraints rc on rc.constraint_name = tc.constraint_name
                  join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name
                 where tc.constraint_type = 'FOREIGN KEY'
                   and kcu.column_name = 'user_id'
                   and rc.delete_rule = 'NO ACTION'
                 order by 1
                """, String.class);

        assertThat(blocking)
                .as("A new table with a user_id foreign key needs ON DELETE CASCADE, unless it is an "
                        + "audit trail (those use SET NULL). If one was fixed, remove it here and in "
                        + "e2e/tests/workflow/isolation.spec.ts")
                .containsExactlyInAnyOrder(
                        "category_rules",
                        "email_change_sessions",
                        "password_change_sessions",
                        "password_history",
                        "phone_change_sessions",
                        "relationships");
    }

    @Test
    void deletingAUserRemovesTheirAnswersAboutPayees() {
        User user = new User();
        user.setEmail("fk-delete-rule-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Test User");
        UUID userId = userRepository.save(user).getId();
        jdbcTemplate.update("INSERT INTO user_counterparty_answers (user_id, counterparty_key, counterparty_type) "
                + "VALUES (?, ?, ?)", userId, "fk-delete-rule-payee", "PERSON");

        jdbcTemplate.update("DELETE FROM users WHERE id = ?", userId);

        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM user_counterparty_answers WHERE user_id = ?",
                Integer.class, userId)).isZero();
    }
}
