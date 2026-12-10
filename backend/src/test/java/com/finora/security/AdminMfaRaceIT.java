package com.finora.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.UserRepository;
import com.finora.security.mfa.TotpGenerator;
import com.finora.service.AdminMfaService;
import com.finora.testsupport.TotpStepHeadroom;
import org.junit.jupiter.api.DisplayName;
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
import org.springframework.test.context.TestPropertySource;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.IntFunction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-17: the sign-in challenge, a recovery code and the wrong-code count each hold under requests
 * that arrive at the same moment, proven against a real Postgres through the real endpoints.
 *
 * <p>Every test here states an invariant that must hold whether or not the requests actually
 * overlapped on a given run: one winner, or a count that stops at the cap. A run where they did
 * not overlap passes trivially; a run where they did is what the test exists for, so each test
 * sends enough requests to make overlap the normal case.
 *
 * <p>Same {@code @TestPropertySource} as {@link AdminMfaEnforcementIT} and {@link AdminMfaReplayIT}
 * so all three share one cached Spring context.
 */
@TestPropertySource(properties = {"app.admin-mfa.enabled=true", "app.admin-mfa.enforced=true"})
class AdminMfaRaceIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "Replay-Test-Pass-77-Fixture";
    private static final int THREADS = 8;

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private AdminMfaService adminMfaService;

    private final ObjectMapper mapper = new ObjectMapper();

    private record Admin(UUID id, String email, String secret, List<String> recoveryCodes) {}

    private HttpHeaders json() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private ResponseEntity<String> post(HttpHeaders headers, String path, String body) {
        return restTemplate.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private String loginBody(String email) {
        return "{\"identifier\":\"" + email + "\",\"password\":\"" + PASSWORD + "\",\"scope\":\"ADMIN\"}";
    }

    private Admin enrolledAdmin() throws Exception {
        User user = new User();
        user.setEmail("mfa-race-it-" + UUID.randomUUID() + "@example.test");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("MFA Race Fixture");
        user.setRole("ADMIN");
        user.setAccountScope(User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        user = userRepository.save(user);

        ResponseEntity<String> login = post(json(), "/api/v1/auth/login", loginBody(user.getEmail()));
        assertThat(login.getStatusCode()).isEqualTo(HttpStatus.OK);
        HttpHeaders session = json();
        session.setBearerAuth(mapper.readTree(login.getBody()).at("/data/token").asText());

        String secret = mapper.readTree(post(session, "/api/v1/admin-mfa/enroll", null).getBody())
                .at("/data/secret").asText();
        // Computed right before the request that checks it; see TotpStepHeadroom.
        TotpStepHeadroom.await();
        ResponseEntity<String> confirm = post(session, "/api/v1/admin-mfa/confirm",
                "{\"code\":\"" + TotpGenerator.codeAt(secret, Instant.now().minusSeconds(30)) + "\"}");
        assertThat(confirm.getStatusCode()).as("enrolment confirm: %s", confirm.getBody())
                .isEqualTo(HttpStatus.OK);
        List<String> codes = new ArrayList<>();
        mapper.readTree(confirm.getBody()).at("/data/recoveryCodes").forEach(n -> codes.add(n.asText()));
        assertThat(codes).hasSize(10);
        return new Admin(user.getId(), user.getEmail(), secret, codes);
    }

    private String challengeFor(Admin admin) throws Exception {
        ResponseEntity<String> login = post(json(), "/api/v1/auth/login", loginBody(admin.email()));
        assertThat(login.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        JsonNode body = mapper.readTree(login.getBody());
        assertThat(body.get("errorCode").asText()).isEqualTo("AUTH_008");
        return body.at("/details/mfaChallengeToken").asText();
    }

    private ResponseEntity<String> verify(String challengeToken, String code) {
        return post(json(), "/api/v1/auth/mfa/verify",
                "{\"challengeToken\":\"" + challengeToken + "\",\"code\":\"" + code + "\"}");
    }

    /** Sends {@code count} requests released together and returns how many signed someone in. */
    private int signedIn(int count, IntFunction<ResponseEntity<String>> request) throws Exception {
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            List<Future<ResponseEntity<String>>> results = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                int n = i;
                results.add(pool.submit(() -> { go.await(); return request.apply(n); }));
            }
            go.countDown();
            int ok = 0;
            for (Future<ResponseEntity<String>> result : results) {
                ResponseEntity<String> response = result.get(60, TimeUnit.SECONDS);
                if (response.getStatusCode() == HttpStatus.OK) {
                    ok++;
                } else {
                    assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.UNAUTHORIZED);
                }
            }
            return ok;
        } finally {
            pool.shutdownNow();
        }
    }

    /** A six-digit code that matches none of the steps the server accepts right now. */
    private static String wrongCode(String secret) {
        Instant now = Instant.now();
        Set<String> live = Set.of(
                TotpGenerator.codeAt(secret, now.minusSeconds(60)), TotpGenerator.codeAt(secret, now.minusSeconds(30)),
                TotpGenerator.codeAt(secret, now), TotpGenerator.codeAt(secret, now.plusSeconds(30)),
                TotpGenerator.codeAt(secret, now.plusSeconds(60)));
        for (int i = 0; ; i++) {
            String candidate = String.format("%06d", i);
            if (!live.contains(candidate)) return candidate;
        }
    }

    private int attemptCount(String challengeToken) {
        return jdbc.queryForObject("SELECT attempt_count FROM admin_mfa_challenges WHERE token_hash = ?",
                Integer.class, com.finora.util.TokenHasher.sha256(challengeToken));
    }

    @Test
    @DisplayName("one challenge, several different valid recovery codes at once: one session, not several")
    void oneChallengeGivesOneSession() throws Exception {
        Admin admin = enrolledAdmin();
        String challenge = challengeFor(admin);

        int sessions = signedIn(THREADS, i -> verify(challenge, admin.recoveryCodes().get(i)));

        assertThat(sessions).isEqualTo(1);
    }

    @Test
    @DisplayName("one recovery code sent on several challenges at once: it works once")
    void aRecoveryCodeWorksOnceUnderContention() throws Exception {
        Admin admin = enrolledAdmin();
        List<String> challenges = new ArrayList<>();
        for (int i = 0; i < THREADS; i++) challenges.add(challengeFor(admin));
        String code = admin.recoveryCodes().get(0);

        int sessions = signedIn(THREADS, i -> verify(challenges.get(i), code));

        assertThat(sessions).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM admin_mfa_recovery_codes WHERE user_id = ? AND used_at IS NOT NULL",
                Integer.class, admin.id())).isEqualTo(1);
    }

    @Test
    @DisplayName("ten wrong codes at once on one challenge: the count stops at five and the challenge is spent")
    void wrongCodesAtOnceStillStopAtFive() throws Exception {
        Admin admin = enrolledAdmin();
        String challenge = challengeFor(admin);
        String wrong = wrongCode(admin.secret());

        int sessions = signedIn(10, i -> verify(challenge, wrong));

        assertThat(sessions).isZero();
        assertThat(attemptCount(challenge)).isEqualTo(5);
        // The challenge is used up: even a valid recovery code no longer completes it. Checked on
        // the service, not over HTTP: those ten requests already filled the per-IP limit of ten.
        assertThatThrownBy(() -> adminMfaService.verifyChallenge(challenge, admin.recoveryCodes().get(0)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM admin_mfa_recovery_codes WHERE user_id = ? AND used_at IS NOT NULL",
                Integer.class, admin.id())).as("the refused recovery code stays unused").isZero();
    }

    @Test
    @DisplayName("wrong codes spread over several challenges at once: exactly ten count, then the account is paused once")
    void accountPausesAtExactlyTenWrongCodesUnderContention() throws Exception {
        Admin admin = enrolledAdmin();
        List<String> challenges = new ArrayList<>();
        for (int i = 0; i < 3; i++) challenges.add(challengeFor(admin));
        String wrong = wrongCode(admin.secret());

        // Fifteen guesses, five per challenge, all released together. Sent to the service rather
        // than over HTTP: the per-IP limit of ten on the endpoint would refuse the last five, and
        // what is under test here is the account count, not that limit.
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(15);
        List<Future<ErrorCode>> results = new ArrayList<>();
        try {
            for (int i = 0; i < 15; i++) {
                String challenge = challenges.get(i % 3);
                results.add(pool.submit(() -> {
                    go.await();
                    try {
                        adminMfaService.verifyChallenge(challenge, wrong);
                        return null;
                    } catch (ApiException e) {
                        return e.getCode();
                    }
                }));
            }
            go.countDown();
            int paused = 0;
            for (Future<ErrorCode> result : results) {
                ErrorCode code = result.get(60, TimeUnit.SECONDS);
                assertThat(code).isIn(ErrorCode.AUTH_MFA_INVALID_CODE, ErrorCode.AUTH_MFA_PAUSED);
                if (code == ErrorCode.AUTH_MFA_PAUSED) paused++;
            }
            assertThat(paused).as("the tenth miss and every guess after it").isEqualTo(6);
        } finally {
            pool.shutdownNow();
        }

        assertThat(jdbc.queryForObject(
                "SELECT COALESCE(SUM(attempt_count), 0) FROM admin_mfa_challenges WHERE user_id = ?",
                Integer.class, admin.id())).as("wrong codes actually counted").isEqualTo(10);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM audit_logs WHERE user_id = ? AND action = 'MFA_PAUSED'",
                Integer.class, admin.id())).as("paused once, so one notice").isEqualTo(1);
        Instant pausedUntil = jdbc.queryForObject(
                "SELECT paused_until FROM admin_totp_credentials WHERE user_id = ?", Instant.class, admin.id());
        assertThat(pausedUntil).isAfter(Instant.now().plusSeconds(3500)).isBefore(Instant.now().plusSeconds(3700));

        // The owner's correct recovery code on a brand-new sign-in is refused too, and not spent.
        String fresh = challengeFor(admin);
        assertThatThrownBy(() -> adminMfaService.verifyChallenge(fresh, admin.recoveryCodes().get(0)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM admin_mfa_recovery_codes WHERE user_id = ? AND used_at IS NOT NULL",
                Integer.class, admin.id())).isZero();

        // Once the pause is over (moved into the past here), a challenge issued during it stays
        // dead, and one issued after it works with the right code.
        // The time comes from this JVM, the same clock that stamped the challenges, so "fresh" is
        // strictly before the pause's end and "after" strictly later.
        Thread.sleep(20);
        jdbc.update("UPDATE admin_totp_credentials SET paused_until = ? WHERE user_id = ?",
                java.sql.Timestamp.from(Instant.now()), admin.id());
        Thread.sleep(20);
        assertThatThrownBy(() -> adminMfaService.verifyChallenge(fresh, admin.recoveryCodes().get(0)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        String after = challengeFor(admin);
        assertThat(adminMfaService.verifyChallenge(after, admin.recoveryCodes().get(0))).isEqualTo(admin.id());
    }
}
