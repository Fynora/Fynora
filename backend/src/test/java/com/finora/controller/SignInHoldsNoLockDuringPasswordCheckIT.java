package com.finora.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Password sign-in counts the attempt under the account's row lock, and a row lock lasts until its
 * transaction ends. While sign-in was one transaction, the lock was held through the password
 * check (~260 ms of BCrypt), so sign-ins to one account went one at a time and each waiting one
 * held a database connection: a burst at one account could take every connection in the pool
 * (open item 5 of the 2026-11-20 audit). Sign-in now commits the count first and checks the
 * password afterwards, holding nothing.
 *
 * <p>Shown without timing. The password encoder here stops inside the check for one particular
 * password and waits for the test, so the test can look at the database while a sign-in is
 * mid-check: the count is already stored, the row can be locked from another connection with no
 * waiting, and another sign-in to the same account finishes in the meantime.
 */
@Import({TestPhoneVerificationConfig.class, SignInHoldsNoLockDuringPasswordCheckIT.HeldPasswordCheck.class})
class SignInHoldsNoLockDuringPasswordCheckIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "OriginalPass123";
    private static final String HELD_PASSWORD = "held-in-the-check-" + UUID.randomUUID();
    private static final String WRONG_PASSWORD = "not-the-password-at-all";
    private static final AtomicInteger CLIENT_IP_COUNTER = new AtomicInteger(10);

    /** Set while a test wants the check held: the encoder counts {@code entered} down when it starts
     *  checking {@link #HELD_PASSWORD}, then waits on {@code release}. */
    static volatile CountDownLatch entered;
    static volatile CountDownLatch release;

    @TestConfiguration
    static class HeldPasswordCheck {
        @Bean
        @Primary
        PasswordEncoder heldPasswordEncoder() {
            PasswordEncoder real = new BCryptPasswordEncoder(12);
            return new PasswordEncoder() {
                @Override
                public String encode(CharSequence raw) {
                    return real.encode(raw);
                }

                @Override
                public boolean matches(CharSequence raw, String encoded) {
                    CountDownLatch in = entered;
                    CountDownLatch out = release;
                    if (in != null && out != null && HELD_PASSWORD.contentEquals(raw)) {
                        in.countDown();
                        try {
                            out.await(30, TimeUnit.SECONDS);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                        }
                    }
                    return real.matches(raw, encoded);
                }
            };
        }
    }

    @DynamicPropertySource
    static void enableTrustProxyHeaders(DynamicPropertyRegistry registry) {
        registry.add("app.security.trust-proxy-headers", () -> "true");
    }

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactionManager;
    private final ObjectMapper mapper = new ObjectMapper();
    private final ExecutorService pool = Executors.newFixedThreadPool(2);

    @AfterEach
    void releaseAnyHeldCheck() {
        if (release != null) release.countDown();
        entered = null;
        release = null;
        pool.shutdownNow();
    }

    private ResponseEntity<String> post(String path, String clientIp, String token, String json) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-Forwarded-For", clientIp + ", 100.64.0.1");
        if (token != null) headers.setBearerAuth(token);
        return restTemplate.postForEntity(path, new HttpEntity<>(json, headers), String.class);
    }

    private static String nextClientIp() {
        return "198.51.100." + CLIENT_IP_COUNTER.getAndIncrement();
    }

    private String registerVerified() throws Exception {
        String email = "sign-in-hold-" + UUID.randomUUID() + "@example.com";
        String phone = "+9198764" + (10000 + new java.util.Random().nextInt(90000));
        String ip = nextClientIp();
        ResponseEntity<String> response = post("/api/v1/auth/register", ip, null, """
                {"email": "%s", "password": "%s", "fullName": "Meera Krishnan", "phoneNumber": "%s"}
                """.formatted(email, PASSWORD, phone));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        String token = mapper.readTree(response.getBody()).get("data").get("token").asText();
        assertThat(post("/api/v1/phone/verify", ip, token, """
                {"firebaseIdToken": "%s"}
                """.formatted(FakePhoneVerificationProvider.tokenFor(phone))).getStatusCode())
                .isEqualTo(HttpStatus.OK);
        return email;
    }

    private HttpStatus login(String email, String password) {
        return (HttpStatus) post("/api/v1/auth/login", nextClientIp(), null, """
                {"identifier": "%s", "password": "%s"}
                """.formatted(email, password)).getStatusCode();
    }

    private User stored(String email) {
        return userRepository.findByEmailIgnoreCaseAndAccountScope(email, "USER").orElseThrow();
    }

    /** Starts a wrong-password sign-in that stops inside its password check, and waits until it has. */
    private Future<HttpStatus> signInHeldInTheCheck(String email) throws InterruptedException {
        entered = new CountDownLatch(1);
        release = new CountDownLatch(1);
        Future<HttpStatus> held = pool.submit(() -> login(email, HELD_PASSWORD));
        assertThat(entered.await(30, TimeUnit.SECONDS)).as("the sign-in reached its password check").isTrue();
        return held;
    }

    @Test
    void whileThePasswordIsChecked_theAttemptIsAlreadyCounted_andTheRowIsFree() throws Exception {
        String email = registerVerified();
        UUID userId = stored(email).getId();

        Future<HttpStatus> held = signInHeldInTheCheck(email);

        // Counted and committed before the check: another connection already sees it.
        assertThat(jdbc.queryForObject("SELECT failed_login_attempts FROM users WHERE id = ?",
                Integer.class, userId)).isEqualTo(1);

        // And the row is not held. NOWAIT fails at once if any transaction holds a conflicting lock,
        // which is what the old single-transaction sign-in did for the whole check.
        Integer lockedRows = new TransactionTemplate(transactionManager).execute(status ->
                jdbc.queryForList("SELECT id FROM users WHERE id = ? FOR NO KEY UPDATE NOWAIT", userId).size());
        assertThat(lockedRows).isEqualTo(1);

        release.countDown();
        assertThat(held.get(30, TimeUnit.SECONDS)).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(stored(email).getFailedLoginAttempts()).isEqualTo(1);
    }

    @Test
    void anotherSignInToTheSameAccount_finishesWhileTheFirstIsStillBeingChecked() throws Exception {
        String email = registerVerified();

        Future<HttpStatus> held = signInHeldInTheCheck(email);

        // The first sign-in is parked inside its password check. Before, this one would have waited
        // on the row until the first finished; now it goes straight through.
        Future<HttpStatus> second = pool.submit(() -> login(email, WRONG_PASSWORD));
        assertThat(second.get(20, TimeUnit.SECONDS)).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(held.isDone()).as("the first is still in its check").isFalse();
        assertThat(stored(email).getFailedLoginAttempts()).isEqualTo(2);

        release.countDown();
        assertThat(held.get(30, TimeUnit.SECONDS)).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(stored(email).getFailedLoginAttempts()).isEqualTo(2);
    }

    /** The right password while other wrong ones are counted alongside: the person signs in and the
     *  count is cleared, as before. */
    @Test
    void theRightPassword_stillSignsIn_andClearsTheCount() throws Exception {
        String email = registerVerified();
        assertThat(login(email, WRONG_PASSWORD)).isEqualTo(HttpStatus.UNAUTHORIZED);

        assertThat(login(email, PASSWORD)).isEqualTo(HttpStatus.OK);

        User afterwards = stored(email);
        assertThat(afterwards.getFailedLoginAttempts()).isZero();
        assertThat(afterwards.getLockedUntil()).isNull();
    }

    /** A suspended account's owner with the right password takes back only their own attempt.
     *  Here a wrong password is counted while theirs is still being checked: it survives. Before,
     *  the take-back wrote the old count and would have erased it. */
    @Test
    void aSuspendedOwnersRightPassword_takesBackOnlyItsOwnAttempt() throws Exception {
        String email = registerVerified();
        // The held password is made the account's real one, so the held check succeeds.
        jdbc.update("UPDATE users SET password_hash = ?, status = ? WHERE email = ?",
                new BCryptPasswordEncoder(12).encode(HELD_PASSWORD), User.STATUS_SUSPENDED, email);

        Future<HttpStatus> held = signInHeldInTheCheck(email);
        assertThat(login(email, WRONG_PASSWORD)).isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(stored(email).getFailedLoginAttempts()).isEqualTo(2);

        release.countDown();
        assertThat(held.get(30, TimeUnit.SECONDS)).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(stored(email).getFailedLoginAttempts())
                .as("the wrong password counted meanwhile is kept").isEqualTo(1);
        assertThat(stored(email).getLockedUntil()).isNull();
    }
}
