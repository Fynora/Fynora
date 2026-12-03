package com.finora.people;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V347 (relationships in People): migrates through V346, seeds rows at that schema shape, then runs
 * V347 forward. Same shape as {@code V123PaidAPersonCategoryMigrationIT}, for the same reason: a
 * category insert against {@code uq_categories_user_name_ci} that collides stops the backend booting.
 */
class V347PersonRelationshipsMigrationIT {

    @SuppressWarnings("resource")
    private static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("finora_migration_test")
            .withUsername("finora")
            .withPassword("finora");

    @BeforeAll
    static void startContainer() {
        POSTGRES.start();
    }

    @AfterAll
    static void stopContainer() {
        POSTGRES.stop();
    }

    private Connection connection;

    @BeforeEach
    void freshSchema() throws SQLException {
        try (Connection admin = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             java.sql.Statement st = admin.createStatement()) {
            st.execute("DROP SCHEMA public CASCADE");
            st.execute("CREATE SCHEMA public");
        }
        migrateTo("346");
        connection = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private void migrateTo(String target) {
        Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/migration")
                .target(target)
                .load()
                .migrate();
    }

    @Test
    void aFamilyPersonBecomesRelative_andOthersHaveNoTag() throws SQLException {
        UUID user = seedUser();
        seedPersonSetting(user, "vpa:family.one@bank", true);
        seedPersonSetting(user, "vpa:friend.one@bank", false);

        migrateTo("347");

        assertThat(string("SELECT relationship FROM person_settings WHERE person_key = 'vpa:family.one@bank'"))
                .isEqualTo("RELATIVE");
        assertThat(string("SELECT coalesce(relationship, 'none') FROM person_settings WHERE person_key = 'vpa:friend.one@bank'"))
                .isEqualTo("none");
    }

    @Test
    void aTagOutsideTheListIsRefused() throws SQLException {
        UUID user = seedUser();
        migrateTo("347");

        assertThatThrownBy(() -> {
            try (PreparedStatement ps = connection.prepareStatement(
                    "INSERT INTO person_settings (id, user_id, person_key, family, relationship) VALUES (?, ?, ?, false, 'BOSS')")) {
                ps.setObject(1, UUID.randomUUID());
                ps.setObject(2, user);
                ps.setString(3, "vpa:someone@bank");
                ps.executeUpdate();
            }
        }).isInstanceOf(SQLException.class);
    }

    @Test
    void seedsHouseholdHelpForEveryExistingUser() throws SQLException {
        UUID first = seedUser();
        UUID second = seedUser();

        migrateTo("347");

        for (UUID user : new UUID[]{first, second}) {
            assertThat(string("""
                    SELECT name || '/' || is_system || '/' || icon || '/' || color FROM categories
                    WHERE user_id = ? AND lower(name) = 'household help'
                    """, user))
                    .isEqualTo("Household help/true/home/teal");
        }
    }

    @Test
    void aUserWhoAlreadyHasTheNameKeepsTheirOwnRow() throws SQLException {
        UUID user = seedUser();
        try (PreparedStatement ps = connection.prepareStatement("""
                INSERT INTO categories (id, user_id, name, is_system, icon, color)
                VALUES (?, ?, 'household HELP', false, 'briefcase', 'purple')
                """)) {
            ps.setObject(1, UUID.randomUUID());
            ps.setObject(2, user);
            ps.executeUpdate();
        }

        assertThatCode(() -> migrateTo("347")).doesNotThrowAnyException();

        assertThat(count("SELECT count(*) FROM categories WHERE user_id = ? AND lower(name) = 'household help'", user))
                .isEqualTo(1);
        assertThat(string("""
                SELECT name || '/' || is_system || '/' || icon || '/' || color FROM categories
                WHERE user_id = ? AND lower(name) = 'household help'
                """, user))
                .isEqualTo("household HELP/false/briefcase/purple");
    }

    @Test
    void filingTableGoesWithTheUserAndThereIsNoPinBackup() throws SQLException {
        migrateTo("347");
        assertThat(count("""
                SELECT count(*) FROM information_schema.tables
                WHERE table_name = 'person_relationship_filings'
                """, null)).isEqualTo(1);
        assertThat(count("""
                SELECT count(*) FROM information_schema.tables
                WHERE table_name = 'person_relationship_pin_backups'
                """, null)).isZero();
        assertThat(count("""
                SELECT count(*) FROM information_schema.referential_constraints rc
                JOIN information_schema.table_constraints tc ON tc.constraint_name = rc.constraint_name
                WHERE tc.table_name = 'person_relationship_filings'
                  AND rc.delete_rule = 'CASCADE'
                """, null)).isEqualTo(2);
    }

    // --- helpers ---------------------------------------------------------------------------

    private UUID seedUser() throws SQLException {
        UUID userId = UUID.randomUUID();
        try (PreparedStatement ps = connection.prepareStatement(
                "INSERT INTO users (id, email, password_hash, full_name) VALUES (?, ?, ?, ?)")) {
            ps.setObject(1, userId);
            ps.setString(2, userId + "@example.test");
            ps.setString(3, "hash");
            ps.setString(4, "Test User");
            ps.executeUpdate();
        }
        return userId;
    }

    private void seedPersonSetting(UUID userId, String key, boolean family) throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(
                "INSERT INTO person_settings (id, user_id, person_key, family) VALUES (?, ?, ?, ?)")) {
            ps.setObject(1, UUID.randomUUID());
            ps.setObject(2, userId);
            ps.setString(3, key);
            ps.setBoolean(4, family);
            ps.executeUpdate();
        }
    }

    private String string(String sql, Object... params) throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            for (int i = 0; i < params.length; i++) ps.setObject(i + 1, params[i]);
            try (ResultSet rs = ps.executeQuery()) {
                assertThat(rs.next()).isTrue();
                return rs.getString(1);
            }
        }
    }

    private long count(String sql, UUID param) throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            if (param != null) ps.setObject(1, param);
            try (ResultSet rs = ps.executeQuery()) {
                rs.next();
                return rs.getLong(1);
            }
        }
    }
}
