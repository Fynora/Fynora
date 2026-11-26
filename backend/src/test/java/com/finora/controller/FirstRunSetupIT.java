package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.service.BootstrapService;
import com.finora.service.SetupService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * First-run setup end to end, over real HTTP against the real database (open item 4 of the
 * 2026-11-20 audit: only unit tests covered it). On first boot BootstrapService creates the
 * BOOTSTRAP_ADMIN account, whose password is the installation key; signing in with it and calling
 * /api/v1/setup/complete creates the first SUPER_ADMIN and retires the bootstrap account for good.
 *
 * <p><b>Shared state.</b> The setup flag and the bootstrap account are global, and every
 * integration test shares one database. The context created the bootstrap account at start-up with
 * a random key nobody knows, so each test gives it a known key first (as an operator who supplies
 * FINORA_SETUP_KEY would), and puts the flag, the account and the key settings back afterwards.
 * {@code @Isolated} on AbstractIntegrationTest means no other class runs meanwhile.
 */
class FirstRunSetupIT extends AbstractIntegrationTest {

    private static final String KEY = "it-installation-key-" + UUID.randomUUID();
    private static final String ADMIN_PASSWORD = "kettle#Orbit42river";
    private static final AtomicInteger CLIENT_IP_COUNTER = new AtomicInteger(10);

    @DynamicPropertySource
    static void enableTrustProxyHeaders(DynamicPropertyRegistry registry) {
        registry.add("app.security.trust-proxy-headers", () -> "true");
    }

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private BootstrapService bootstrapService;
    @Autowired private SetupService setupService;
    // Holds each account's permissions. The role is put back with SQL here, which this cache does
    // not see, so it is told: otherwise the bootstrap account keeps the empty permissions setup left
    // it with, and the next test's setup is refused.
    @Autowired private com.finora.security.UserAuthorityCache userAuthorityCache;
    private final ObjectMapper mapper = new ObjectMapper();

    // What each test found, to put back.
    private boolean setupCompletedBefore;
    private Map<String, Object> bootstrapBefore;
    private boolean bootstrapHadRole;
    private Object setupServiceKeyBefore;
    private Object bootstrapServiceKeyBefore;

    @BeforeEach
    void startFromAFreshInstall() {
        setupCompletedBefore = Boolean.TRUE.equals(
                jdbc.queryForObject("SELECT setup_completed FROM platform_settings WHERE id = 1", Boolean.class));
        setupServiceKeyBefore = ReflectionTestUtils.getField(setupService, "configuredSetupKey");
        bootstrapServiceKeyBefore = ReflectionTestUtils.getField(bootstrapService, "configuredSetupKey");

        jdbc.update("UPDATE platform_settings SET setup_completed = false WHERE id = 1");
        ReflectionTestUtils.setField(setupService, "configuredSetupKey", KEY);
        ReflectionTestUtils.setField(bootstrapService, "configuredSetupKey", KEY);

        List<Map<String, Object>> found = jdbc.queryForList(
                "SELECT id, password_hash, status, role FROM users WHERE email = 'BOOTSTRAP_ADMIN' AND account_scope = 'ADMIN'");
        if (found.isEmpty()) {
            // Nothing created it (a run where another test removed it): first boot, with the key.
            bootstrapService.run(null);
            bootstrapBefore = null;
        } else {
            bootstrapBefore = found.get(0);
            bootstrapHadRole = hasBootstrapRole((UUID) bootstrapBefore.get("id"));
            jdbc.update("UPDATE users SET password_hash = ?, status = 'ACTIVE', role = 'BOOTSTRAP_ADMIN', "
                    + "failed_login_attempts = 0, locked_until = NULL WHERE id = ?",
                    passwordEncoder.encode(KEY), bootstrapBefore.get("id"));
            if (!bootstrapHadRole) grantBootstrapRole((UUID) bootstrapBefore.get("id"));
            userAuthorityCache.evict((UUID) bootstrapBefore.get("id"));
        }
    }

    @AfterEach
    void putBackWhatWasFound() {
        jdbc.update("UPDATE platform_settings SET setup_completed = ? WHERE id = 1", setupCompletedBefore);
        ReflectionTestUtils.setField(setupService, "configuredSetupKey", setupServiceKeyBefore);
        ReflectionTestUtils.setField(bootstrapService, "configuredSetupKey", bootstrapServiceKeyBefore);
        UUID id = bootstrapId();
        if (bootstrapBefore != null) {
            jdbc.update("UPDATE users SET password_hash = ?, status = ?, role = ? WHERE id = ?",
                    bootstrapBefore.get("password_hash"), bootstrapBefore.get("status"),
                    bootstrapBefore.get("role"), id);
            if (bootstrapHadRole && !hasBootstrapRole(id)) grantBootstrapRole(id);
            if (!bootstrapHadRole) revokeBootstrapRole(id);
        } else {
            // Created by this test as first boot would: leave it as first boot leaves it.
            jdbc.update("UPDATE users SET status = 'ACTIVE', role = 'BOOTSTRAP_ADMIN' WHERE id = ?", id);
            if (!hasBootstrapRole(id)) grantBootstrapRole(id);
        }
        userAuthorityCache.evict(id);
    }

    // --- helpers ---------------------------------------------------------------------------------

    private UUID bootstrapId() {
        return jdbc.queryForObject(
                "SELECT id FROM users WHERE email = 'BOOTSTRAP_ADMIN' AND account_scope = 'ADMIN'", UUID.class);
    }

    private boolean hasBootstrapRole(UUID userId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                                WHERE ur.user_id = ? AND r.name = 'BOOTSTRAP_ADMIN')""", Boolean.class, userId));
    }

    private void grantBootstrapRole(UUID userId) {
        jdbc.update("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = 'BOOTSTRAP_ADMIN'",
                userId);
    }

    private void revokeBootstrapRole(UUID userId) {
        jdbc.update("DELETE FROM user_roles WHERE user_id = ? AND role_id = (SELECT id FROM roles WHERE name = 'BOOTSTRAP_ADMIN')",
                userId);
    }

    private HttpHeaders headers(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-Forwarded-For", "203.0.113." + CLIENT_IP_COUNTER.getAndIncrement() + ", 100.64.0.1");
        if (token != null) headers.setBearerAuth(token);
        return headers;
    }

    private ResponseEntity<String> post(String path, String token, String json) {
        return restTemplate.postForEntity(path, new HttpEntity<>(json, headers(token)), String.class);
    }

    private JsonNode status() throws Exception {
        ResponseEntity<String> response = restTemplate.exchange("/api/v1/setup/status", HttpMethod.GET,
                new HttpEntity<>(headers(null)), String.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data");
    }

    private ResponseEntity<String> adminLogin(String identifier, String password) {
        return post("/api/v1/auth/login", null, """
                {"identifier": "%s", "password": "%s", "scope": "ADMIN"}""".formatted(identifier, password));
    }

    private String token(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data").get("token").asText();
    }

    private static String newAdminEmail() {
        return "first-admin-" + UUID.randomUUID() + "@example.com";
    }

    private static String phone() {
        return "+9198765" + (10000 + new java.util.Random().nextInt(90000));
    }

    private ResponseEntity<String> completeSetup(String token, String email) {
        return post("/api/v1/setup/complete", token, """
                {"email": "%s", "password": "%s", "fullName": "Asha Raman", "phoneNumber": "%s"}"""
                .formatted(email, ADMIN_PASSWORD, phone()));
    }

    // --- tests -----------------------------------------------------------------------------------

    @Test
    void aFreshInstall_saysSetupIsNeeded_andThatTheKeyCanBeEntered() throws Exception {
        JsonNode status = status();
        assertThat(status.get("setupRequired").asBoolean()).isTrue();
        assertThat(status.get("installationKeyAvailable").asBoolean()).isTrue();
    }

    @Test
    void theInstallationKey_createsTheFirstSuperAdmin_andRetiresTheBootstrapAccount() throws Exception {
        String bootstrapToken = token(adminLogin("BOOTSTRAP_ADMIN", KEY));
        String email = newAdminEmail();

        ResponseEntity<String> completed = completeSetup(bootstrapToken, email);
        assertThat(completed.getStatusCode()).as(completed.getBody()).isEqualTo(HttpStatus.OK);

        // Setup is done, for everyone.
        assertThat(status().get("setupRequired").asBoolean()).isFalse();

        // The new account is an admin-scope SUPER_ADMIN, and can sign in with its own password.
        Map<String, Object> admin = jdbc.queryForMap(
                "SELECT id, account_scope, role FROM users WHERE email = ? AND account_scope = 'ADMIN'", email);
        assertThat(admin.get("role")).isEqualTo("SUPER_ADMIN");
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                 WHERE ur.user_id = ? AND r.name = 'SUPER_ADMIN'""", Integer.class, admin.get("id"))).isEqualTo(1);
        assertThat(adminLogin(email, ADMIN_PASSWORD).getStatusCode()).isEqualTo(HttpStatus.OK);

        // The bootstrap account is suspended and has lost its one role: the key is spent.
        UUID bootstrap = bootstrapId();
        assertThat(jdbc.queryForObject("SELECT status FROM users WHERE id = ?", String.class, bootstrap))
                .isEqualTo("SUSPENDED");
        assertThat(hasBootstrapRole(bootstrap)).isFalse();
        assertThat(adminLogin("BOOTSTRAP_ADMIN", KEY).getStatusCode()).isNotEqualTo(HttpStatus.OK);

        // And it was recorded.
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM audit_logs WHERE action = 'SETUP_COMPLETED' AND entity_id = ?""",
                Integer.class, admin.get("id"))).isEqualTo(1);
    }

    @Test
    void setupCannotRunTwice_evenWithTheBootstrapTokenFromBefore() throws Exception {
        String bootstrapToken = token(adminLogin("BOOTSTRAP_ADMIN", KEY));
        ResponseEntity<String> first = completeSetup(bootstrapToken, newAdminEmail());
        assertThat(first.getStatusCode()).as(first.getBody()).isEqualTo(HttpStatus.OK);

        String secondEmail = newAdminEmail();
        ResponseEntity<String> again = completeSetup(bootstrapToken, secondEmail);

        assertThat(again.getStatusCode().is4xxClientError()).as(again.getBody()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, secondEmail))
                .as("no second admin was made").isZero();
    }

    @Test
    void theWrongKey_doesNotSignIn() {
        assertThat(adminLogin("BOOTSTRAP_ADMIN", "not-the-key").getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void nobodyButTheBootstrapAccount_canCompleteSetup() throws Exception {
        // An ordinary customer account, signed in.
        String email = "setup-outsider-" + UUID.randomUUID() + "@example.com";
        ResponseEntity<String> registered = post("/api/v1/auth/register", null, """
                {"email": "%s", "password": "%s", "fullName": "Meera Krishnan", "phoneNumber": "%s"}"""
                .formatted(email, ADMIN_PASSWORD, phone()));
        String customerToken = token(registered);

        String attempted = newAdminEmail();
        assertThat(completeSetup(customerToken, attempted).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(completeSetup(null, attempted).getStatusCode().is4xxClientError()).isTrue();

        assertThat(status().get("setupRequired").asBoolean()).as("still not set up").isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email = ?", Integer.class, attempted)).isZero();
    }
}
