package com.finora.service;

import com.finora.util.DefaultCategories;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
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

/** V403 gives each built-in category its own icon and colour, in every existing account. */
class V403BuiltInCategoryLooksMigrationIT {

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
        migrateTo("402");
        connection = DriverManager.getConnection(
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    @AfterEach
    void close() throws SQLException {
        connection.close();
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
    void everyBuiltInCategoryGetsTheLookANewAccountGets() throws SQLException {
        UUID first = seedUser();
        UUID second = seedUser();
        for (UUID user : new UUID[]{first, second}) {
            for (String name : DefaultCategories.iconAndColor().keySet()) seedCategory(user, name, true, "tag", "gray");
        }

        migrateTo("403");

        for (UUID user : new UUID[]{first, second}) {
            for (var category : DefaultCategories.iconAndColor().entrySet()) {
                assertThat(look(user, category.getKey())).as(category.getKey())
                        .isEqualTo(String.join("/", category.getValue()));
            }
        }
    }

    @Test
    void aPersonsOwnCategoriesKeepTheirLook() throws SQLException {
        UUID user = seedUser();
        seedCategory(user, "Coffee", false, "cookie", "pink");
        seedCategory(user, "Personal Care", false, "star", "yellow");
        seedCategory(user, "groceries", false, "milk", "blue");

        migrateTo("403");

        assertThat(look(user, "Coffee")).isEqualTo("cookie/pink");
        assertThat(look(user, "Personal Care")).as("their own, with a built-in's name").isEqualTo("star/yellow");
        assertThat(look(user, "groceries")).isEqualTo("milk/blue");
    }

    @Test
    void aBuiltInNameNoLongerInTheListIsLeftAlone() throws SQLException {
        UUID user = seedUser();
        seedCategory(user, "Paid a Person", true, "users", "orange");

        migrateTo("403");

        assertThat(look(user, "Paid a Person")).isEqualTo("users/orange");
    }

    // --- helpers -----------------------------------------------------------------------------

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

    private void seedCategory(UUID user, String name, boolean builtIn, String icon, String color) throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(
                "INSERT INTO categories (id, user_id, name, is_system, icon, color) VALUES (?, ?, ?, ?, ?, ?)")) {
            ps.setObject(1, UUID.randomUUID());
            ps.setObject(2, user);
            ps.setString(3, name);
            ps.setBoolean(4, builtIn);
            ps.setString(5, icon);
            ps.setString(6, color);
            ps.executeUpdate();
        }
    }

    private String look(UUID user, String name) throws SQLException {
        return string("SELECT icon || '/' || color FROM categories WHERE user_id = ? AND name = ?", user, name);
    }

    private String string(String sql, Object... args) throws SQLException {
        try (PreparedStatement ps = connection.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getString(1) : null;
            }
        }
    }
}
