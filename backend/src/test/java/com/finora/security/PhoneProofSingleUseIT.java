package com.finora.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.repository.PasswordChangeSessionRepository;
import com.finora.repository.UsedPhoneProofRepository;
import com.finora.service.UsedPhoneProofs;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-09, second part: one phone verification (one code entry) is good for one successful action.
 * Spent only when the action succeeds, so a refusal after the phone check can be retried with the
 * same code. Over real HTTP and the real table; the fake provider spends through UsedPhoneProofs
 * exactly as the Firebase one does. Each test has its own client address, for the reason
 * PasswordChangeFlowIT gives.
 */
@Import(TestPhoneVerificationConfig.class)
class PhoneProofSingleUseIT extends AbstractIntegrationTest {

    private static final String ALREADY_USED =
            "This phone verification has already been used. Please verify your phone number again.";
    private static final String PASSWORD = "OriginalPass123";
    private static final AtomicInteger CLIENT_IP_COUNTER = new AtomicInteger(1);

    @DynamicPropertySource
    static void enableTrustProxyHeaders(DynamicPropertyRegistry registry) {
        registry.add("app.security.trust-proxy-headers", () -> "true");
    }

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UsedPhoneProofs usedPhoneProofs;
    @Autowired private UsedPhoneProofRepository usedPhoneProofRepository;
    @Autowired private PasswordChangeSessionRepository passwordChangeSessionRepository;
    @Autowired private PlatformTransactionManager transactionManager;
    private final ObjectMapper mapper = new ObjectMapper();

    private record Person(String email, String phoneNumber, String clientIp) {}

    private Person newPerson() {
        return new Person("phone-proof-" + UUID.randomUUID() + "@example.com",
                "+9198763" + (10000 + new java.util.Random().nextInt(90000)),
                "198.51.101." + CLIENT_IP_COUNTER.getAndIncrement());
    }

    private static String proof() {
        return UUID.randomUUID().toString();
    }

    private ResponseEntity<String> post(String path, Person person, String bearer, String json) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("X-Forwarded-For", person.clientIp() + ", 100.64.0.1");
        if (bearer != null) headers.setBearerAuth(bearer);
        return restTemplate.postForEntity(path, new HttpEntity<>(json, headers), String.class);
    }

    /** Registers and returns the access token; the phone is not verified yet. */
    private String register(Person person) throws Exception {
        ResponseEntity<String> response = post("/api/v1/auth/register", person, null, """
                {"email": "%s", "password": "%s", "fullName": "Asha Rao", "phoneNumber": "%s"}
                """.formatted(person.email(), PASSWORD, person.phoneNumber()));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return mapper.readTree(response.getBody()).get("data").get("token").asText();
    }

    private ResponseEntity<String> verifyPhone(Person person, String bearer, String firebaseToken) {
        return post("/api/v1/phone/verify", person, bearer, """
                {"firebaseIdToken": "%s"}
                """.formatted(firebaseToken));
    }

    private ResponseEntity<String> phoneLogin(Person person, String firebaseToken) {
        return post("/api/v1/auth/otp/phone/login", person, null, """
                {"firebaseIdToken": "%s"}
                """.formatted(firebaseToken));
    }

    private String resetLink(Person person) throws Exception {
        ResponseEntity<String> forgot = post("/api/v1/auth/forgot-password", person, null, """
                {"email": "%s"}
                """.formatted(person.email()));
        assertThat(forgot.getStatusCode()).isEqualTo(HttpStatus.OK);
        String link = mapper.readTree(forgot.getBody()).get("data").get("devResetLink").asText();
        return link.substring(link.indexOf("token=") + "token=".length());
    }

    private ResponseEntity<String> reset(Person person, String link, String firebaseToken, String newPassword) {
        return post("/api/v1/auth/reset-password", person, null, """
                {"token": "%s", "firebaseIdToken": "%s", "newPassword": "%s"}
                """.formatted(link, firebaseToken, newPassword));
    }

    private void assertAlreadyUsed(ResponseEntity<String> response) throws Exception {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);
        JsonNode body = mapper.readTree(response.getBody());
        assertThat(body.get("message").asText()).isEqualTo(ALREADY_USED);
    }

    private Person registeredWithVerifiedPhone() throws Exception {
        Person person = newPerson();
        String bearer = register(person);
        assertThat(verifyPhone(person, bearer, FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof()))
                .getStatusCode()).isEqualTo(HttpStatus.OK);
        return person;
    }

    @Test
    void aPhoneSignInWorksOnce_andTheNextCodeWorksAgain() throws Exception {
        Person person = registeredWithVerifiedPhone();
        String token = FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof());

        assertThat(phoneLogin(person, token).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertAlreadyUsed(phoneLogin(person, token));

        assertThat(phoneLogin(person, FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof()))
                .getStatusCode()).as("a new code entry signs in").isEqualTo(HttpStatus.OK);
    }

    @Test
    void aRefusedPhoneSignIn_leavesTheProofUnspent() throws Exception {
        Person person = newPerson();
        String bearer = register(person);
        String token = FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof());

        // The account's number is not verified yet, so phone sign-in refuses it.
        assertThat(phoneLogin(person, token).getStatusCode()).isNotEqualTo(HttpStatus.OK);

        // The same verification still proves the phone for an action that succeeds.
        assertThat(verifyPhone(person, bearer, token).getStatusCode()).isEqualTo(HttpStatus.OK);
        // And having done that, it is spent for every flow, not only the one it was used in.
        assertAlreadyUsed(phoneLogin(person, token));
    }

    @Test
    void aResetRefusedForItsPassword_canBeRetriedWithTheSameCode_butTheCodeIsThenSpent() throws Exception {
        Person person = registeredWithVerifiedPhone();
        String token = FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof());
        String link = resetLink(person);

        assertThat(reset(person, link, token, "password123").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(reset(person, link, token, "kettle#Orbit42river").getStatusCode())
                .as("the web and admin reset screens send the same token with the next password")
                .isEqualTo(HttpStatus.OK);

        // A fresh reset link does not bring the spent verification back.
        assertAlreadyUsed(reset(person, resetLink(person), token, "lantern#Quiet57harbor"));
    }

    @Test
    void aChangePasswordCheckWithASpentProof_isRefusedAndCountedNotAServerError() throws Exception {
        Person person = newPerson();
        String bearer = register(person);
        String token = FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof());
        assertThat(verifyPhone(person, bearer, token).getStatusCode()).isEqualTo(HttpStatus.OK);

        ResponseEntity<String> start = post("/api/v1/users/me/password-change/start", person, bearer, """
                {"currentPassword": "%s"}
                """.formatted(PASSWORD));
        assertThat(start.getStatusCode()).isEqualTo(HttpStatus.OK);
        String sessionId = mapper.readTree(start.getBody()).get("data").get("sessionId").asText();

        // This flow keeps the attempt count it writes when it refuses. Had the refusal marked the
        // whole transaction for rollback, the answer would be a 500 and the count would be lost.
        assertAlreadyUsed(post("/api/v1/users/me/password-change/verify-otp", person, bearer, """
                {"sessionId": "%s", "firebaseIdToken": "%s"}
                """.formatted(sessionId, token)));
        assertThat(passwordChangeSessionRepository.findById(UUID.fromString(sessionId)).orElseThrow()
                .getOtpAttemptCount()).isEqualTo(1);

        assertThat(post("/api/v1/users/me/password-change/verify-otp", person, bearer, """
                {"sessionId": "%s", "firebaseIdToken": "%s"}
                """.formatted(sessionId, FakePhoneVerificationProvider.tokenFor(person.phoneNumber(), proof())))
                .getStatusCode()).as("a new code entry still works").isEqualTo(HttpStatus.OK);
    }

    @Test
    void twoRequestsSpendingOneProofAtOnce_onlyOneSucceeds() throws Exception {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        String key = "race-" + UUID.randomUUID();
        CountDownLatch firstHasSpent = new CountDownLatch(1);
        CountDownLatch secondHasStarted = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            // The first holds its transaction open after spending, so the second runs while the
            // first's row is written but not committed: the case a check-then-insert would miss.
            Future<Boolean> first = pool.submit(() -> spends(tx, key, () -> {
                firstHasSpent.countDown();
                await(secondHasStarted);
                sleepQuietly(500);
            }));
            await(firstHasSpent);
            Future<Boolean> second = pool.submit(() -> {
                secondHasStarted.countDown();
                return spends(tx, key, () -> { });
            });

            assertThat(first.get(30, TimeUnit.SECONDS)).isTrue();
            assertThat(second.get(30, TimeUnit.SECONDS)).as("waits for the first, then sees it used").isFalse();
        } finally {
            pool.shutdownNow();
        }
    }

    private boolean spends(TransactionTemplate tx, String key, Runnable thenInsideTheTransaction) {
        try {
            tx.executeWithoutResult(status -> {
                usedPhoneProofs.spend(key);
                thenInsideTheTransaction.run();
            });
            return true;
        } catch (com.finora.exception.ApiException refused) {
            return false;
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(30, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private static void sleepQuietly(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Test
    void spendingOutsideATransactionIsRefusedOutright() {
        // Spent outside the caller's transaction, a proof would stay spent even when the caller
        // then failed; MANDATORY makes that a programming error rather than a silent one.
        assertThatThrownBy(() -> usedPhoneProofs.spend("outside-" + UUID.randomUUID()))
                .isInstanceOf(IllegalTransactionStateException.class);
    }

    @Test
    void aSpendRolledBackWithItsCallerLeavesTheProofUsable() {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        String key = "rolled-back-" + UUID.randomUUID();

        tx.executeWithoutResult(status -> {
            usedPhoneProofs.spend(key);
            status.setRollbackOnly();
        });

        tx.executeWithoutResult(status -> usedPhoneProofs.spend(key));
        assertThat(usedPhoneProofRepository.existsById(key)).isTrue();
    }

    @Test
    void rowsOlderThanAnHourAreClearedWhenTheNextProofIsSpent() {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        String old = "old-" + UUID.randomUUID();
        String recent = "recent-" + UUID.randomUUID();
        tx.executeWithoutResult(status -> {
            usedPhoneProofRepository.insertIfAbsent(old, Instant.now().minus(61, ChronoUnit.MINUTES));
            usedPhoneProofRepository.insertIfAbsent(recent, Instant.now().minus(59, ChronoUnit.MINUTES));
        });

        tx.executeWithoutResult(status -> usedPhoneProofs.spend("next-" + UUID.randomUUID()));

        assertThat(usedPhoneProofRepository.existsById(old)).isFalse();
        assertThat(usedPhoneProofRepository.existsById(recent)).isTrue();
    }
}
