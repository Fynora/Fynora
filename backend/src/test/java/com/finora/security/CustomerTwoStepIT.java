package com.finora.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.security.mfa.TotpGenerator;
import com.finora.AbstractIntegrationTest;
import com.finora.service.AdminMfaService;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import com.finora.testsupport.TotpStepHeadroom;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import com.finora.service.EmailProvider;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * FYN-17. A customer's two-step sign-in end to end, over HTTP and a real database: turning it on,
 * signing in with it, the code an account change needs (including data export, whose own
 * transaction is read-only), and turning it off.
 *
 * <p>Codes from the authenticator are used once per 30-second step, so after the one used to
 * finish signing in, later checks use recovery codes (which account changes accept).
 */
@TestPropertySource(properties = {"app.customer-mfa.enrollment-enabled=true"})
@Import(TestPhoneVerificationConfig.class)
class CustomerTwoStepIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "Customer-Two-Step-Pass-41-Fixture";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private PasswordEncoder passwordEncoder;
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private AdminMfaService mfaService;
    @MockitoSpyBean private EmailProvider emailProvider;

    private final ObjectMapper mapper = new ObjectMapper();

    private HttpHeaders json() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private HttpHeaders session(String token) {
        HttpHeaders headers = json();
        headers.setBearerAuth(token);
        return headers;
    }

    private ResponseEntity<String> post(HttpHeaders headers, String path, String body) {
        return restTemplate.exchange(path, HttpMethod.POST, new HttpEntity<>(body, headers), String.class);
    }

    private ResponseEntity<String> get(HttpHeaders headers, String path) {
        return restTemplate.exchange(path, HttpMethod.GET, new HttpEntity<>(null, headers), String.class);
    }

    private User customer() {
        User user = new User();
        user.setEmail("customer-two-step-it-" + UUID.randomUUID() + "@example.test");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("Two Step Fixture");
        user.setRole("USER");
        user.setAccountScope(User.SCOPE_USER);
        user.setEmailVerified(true);
        user.setPhoneNumber("+91" + (9000000000L + (long) (Math.random() * 999_999_999L)));
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    private ResponseEntity<String> login(User user) {
        return post(json(), "/api/v1/auth/login",
                "{\"identifier\":\"" + user.getEmail() + "\",\"password\":\"" + PASSWORD + "\"}");
    }

    private String token(ResponseEntity<String> response) throws Exception {
        return mapper.readTree(response.getBody()).at("/data/token").asText();
    }

    /** The enrol request: the password again and a fresh code from the account's phone. */
    private static String enrolBody(User user) {
        return "{\"currentPassword\":\"" + PASSWORD + "\",\"firebaseIdToken\":\""
                + FakePhoneVerificationProvider.tokenFor(user.getPhoneNumber(), UUID.randomUUID().toString()) + "\"}";
    }

    private String errorCode(ResponseEntity<String> response) throws Exception {
        return mapper.readTree(response.getBody()).path("errorCode").asText();
    }

    private int wrongCodeCount(UUID userId) {
        return jdbcTemplate.queryForObject(
                "SELECT COALESCE(SUM(attempt_count), 0) FROM admin_mfa_challenges WHERE user_id = ?",
                Integer.class, userId);
    }

    @Test
    void aCustomerTurnsTwoStepOn_signsInWithIt_needsACodeForAccountChanges_andTurnsItOff() throws Exception {
        User user = customer();
        ResponseEntity<String> firstLogin = login(user);
        assertThat(firstLogin.getStatusCode()).as(firstLogin.getBody()).isEqualTo(HttpStatus.OK);
        HttpHeaders first = session(token(firstLogin));

        JsonNode status = mapper.readTree(get(first, "/api/v1/mfa/status").getBody()).path("data");
        assertThat(status.path("enrolled").asBoolean()).isFalse();
        assertThat(status.path("enrollmentAvailable").asBoolean()).isTrue();

        // Starting needs the password again.
        ResponseEntity<String> noProof = post(first, "/api/v1/mfa/enroll", "{}");
        assertThat(noProof.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        // The password alone is not enough: a code from the account's phone is needed too.
        ResponseEntity<String> passwordOnly0 = post(first, "/api/v1/mfa/enroll",
                "{\"currentPassword\":\"" + PASSWORD + "\"}");
        assertThat(passwordOnly0.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        ResponseEntity<String> enroll = post(first, "/api/v1/mfa/enroll", enrolBody(user));
        assertThat(enroll.getStatusCode()).as(enroll.getBody()).isEqualTo(HttpStatus.OK);
        String secret = mapper.readTree(enroll.getBody()).at("/data/secret").asText();
        assertThat(mapper.readTree(enroll.getBody()).at("/data/provisioningUri").asText()).contains("issuer=Fynora");

        // Confirmed with the previous step's code, so the current step is free for the sign-in.
        TotpStepHeadroom.await();
        ResponseEntity<String> confirm = post(first, "/api/v1/mfa/confirm",
                "{\"code\":\"" + TotpGenerator.codeAt(secret, Instant.now().minusSeconds(30)) + "\"}");
        assertThat(confirm.getStatusCode()).as(confirm.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode recovery = mapper.readTree(confirm.getBody()).at("/data/recoveryCodes");
        assertThat(recovery.size()).isEqualTo(10);

        // A password alone no longer signs in; the old app is told to update.
        ResponseEntity<String> passwordOnly = login(user);
        assertThat(passwordOnly.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        JsonNode refused = mapper.readTree(passwordOnly.getBody());
        assertThat(refused.path("errorCode").asText()).isEqualTo("AUTH_008");
        assertThat(refused.path("message").asText()).contains("Update the Fynora app");
        assertThat(refused.at("/data/token").isMissingNode() || refused.at("/data/token").isNull()).isTrue();

        TotpStepHeadroom.await();
        ResponseEntity<String> verified = post(json(), "/api/v1/auth/mfa/verify",
                "{\"challengeToken\":\"" + refused.at("/details/mfaChallengeToken").asText()
                        + "\",\"code\":\"" + TotpGenerator.currentCode(secret) + "\"}");
        assertThat(verified.getStatusCode()).as(verified.getBody()).isEqualTo(HttpStatus.OK);
        HttpHeaders second = session(token(verified));

        // Data export: no code is asked for, a wrong one is counted -- the count survives the
        // export's read-only transaction rolling back -- and a recovery code works.
        String exportProof = "{\"currentPassword\":\"" + PASSWORD + "\"";
        ResponseEntity<String> noCode = post(second, "/api/v1/users/me/data-export", exportProof + "}");
        assertThat(noCode.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(errorCode(noCode)).isEqualTo("AUTH_021");
        int before = wrongCodeCount(user.getId());
        ResponseEntity<String> wrong = post(second, "/api/v1/users/me/data-export",
                exportProof + ",\"twoStepCode\":\"000000\"}");
        assertThat(wrong.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(errorCode(wrong)).isEqualTo("AUTH_009");
        assertThat(wrongCodeCount(user.getId())).isEqualTo(before + 1);
        ResponseEntity<byte[]> export = restTemplate.exchange("/api/v1/users/me/data-export", HttpMethod.POST,
                new HttpEntity<>(exportProof + ",\"twoStepCode\":\"" + recovery.get(0).asText() + "\"}", second),
                byte[].class);
        assertThat(export.getStatusCode()).isEqualTo(HttpStatus.OK);

        // Password change (also the first step of deleting the account): the same.
        ResponseEntity<String> pwNoCode = post(second, "/api/v1/users/me/password-change/start", exportProof + "}");
        assertThat(errorCode(pwNoCode)).isEqualTo("AUTH_021");
        ResponseEntity<String> pwReused = post(second, "/api/v1/users/me/password-change/start",
                exportProof + ",\"twoStepCode\":\"" + recovery.get(0).asText() + "\"}");
        assertThat(pwReused.getStatusCode()).as("a recovery code works once").isEqualTo(HttpStatus.BAD_REQUEST);
        ResponseEntity<String> pw = post(second, "/api/v1/users/me/password-change/start",
                exportProof + ",\"twoStepCode\":\"" + recovery.get(1).asText() + "\"}");
        assertThat(pw.getStatusCode()).as(pw.getBody()).isEqualTo(HttpStatus.OK);

        // Turning it off: fresh password and a recovery code.
        ResponseEntity<String> disable = post(second, "/api/v1/mfa/disable",
                exportProof + ",\"code\":\"" + recovery.get(2).asText() + "\"}");
        assertThat(disable.getStatusCode()).as(disable.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(login(user).getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM admin_mfa_recovery_codes WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();
    }

    /** The token in the newest verification link emailed to {@code email}. */
    private String newestVerificationToken(String email) {
        ArgumentCaptor<String> links = ArgumentCaptor.forClass(String.class);
        org.mockito.Mockito.verify(emailProvider, org.mockito.Mockito.timeout(5000).atLeastOnce())
                .sendEmailVerificationEmail(org.mockito.ArgumentMatchers.eq(email), links.capture());
        String link = links.getAllValues().get(links.getAllValues().size() - 1);
        return link.substring(link.indexOf("token=") + "token=".length());
    }

    @Test
    void anUnverifiedEmail_isAskedToVerify_getsTheEmailAgain_verifies_andThenTurnsTwoStepOn() throws Exception {
        User user = customer();
        user.setEmailVerified(false);
        user = userRepository.save(user);
        HttpHeaders signedIn = session(token(login(user)));

        assertThat(mapper.readTree(get(signedIn, "/api/v1/mfa/status").getBody()).at("/data/emailVerified").asBoolean())
                .isFalse();
        ResponseEntity<String> refused = post(signedIn, "/api/v1/mfa/enroll", enrolBody(user));
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(errorCode(refused)).isEqualTo("AUTH_022");
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM admin_totp_credentials WHERE user_id = ?", Integer.class, user.getId()))
                .isZero();

        ResponseEntity<String> resend = post(signedIn, "/api/v1/users/me/email-verification/resend", "");
        assertThat(resend.getStatusCode()).as(resend.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(resend.getBody()).at("/data/alreadyVerified").asBoolean()).isFalse();
        String linkToken = newestVerificationToken(user.getEmail());

        // The new link is a sign-up link: opened without this account's session it does nothing.
        ResponseEntity<String> signedOut = post(json(), "/api/v1/auth/verify-email",
                "{\"token\":\"" + linkToken + "\"}");
        assertThat(signedOut.getStatusCode().is2xxSuccessful()).as(signedOut.getBody()).isFalse();
        assertThat(userRepository.findById(user.getId()).orElseThrow().isEmailVerified()).isFalse();

        ResponseEntity<String> verified = post(signedIn, "/api/v1/auth/verify-email",
                "{\"token\":\"" + linkToken + "\"}");
        assertThat(verified.getStatusCode()).as(verified.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(user.getId()).orElseThrow().isEmailVerified()).isTrue();

        assertThat(mapper.readTree(get(signedIn, "/api/v1/mfa/status").getBody()).at("/data/emailVerified").asBoolean())
                .isTrue();
        ResponseEntity<String> enrol = post(signedIn, "/api/v1/mfa/enroll", enrolBody(user));
        assertThat(enrol.getStatusCode()).as(enrol.getBody()).isEqualTo(HttpStatus.OK);

        ResponseEntity<String> again = post(signedIn, "/api/v1/users/me/email-verification/resend", "");
        assertThat(mapper.readTree(again.getBody()).at("/data/alreadyVerified").asBoolean()).isTrue();
    }

    @Test
    void resendingTheVerificationEmail_isCappedPerAccount() throws Exception {
        User user = customer();
        user.setEmailVerified(false);
        user = userRepository.save(user);
        HttpHeaders signedIn = session(token(login(user)));
        for (int i = 0; i < 3; i++) {
            ResponseEntity<String> ok = post(signedIn, "/api/v1/users/me/email-verification/resend", "");
            assertThat(ok.getStatusCode()).as(ok.getBody()).isEqualTo(HttpStatus.OK);
        }
        ResponseEntity<String> fourth = post(signedIn, "/api/v1/users/me/email-verification/resend", "");
        assertThat(fourth.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(errorCode(fourth)).isEqualTo("AUTH_023");
        // Only the newest link is live: minting burns the earlier ones.
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM email_verification_tokens WHERE user_id = ? AND used_at IS NULL",
                Integer.class, user.getId())).isEqualTo(1);
    }

    @Test
    void twoStartsAtOnce_bothAnswer_andLeaveOnePendingKey() throws Exception {
        User user = customer();
        HttpHeaders signedIn = session(token(login(user)));
        java.util.concurrent.CountDownLatch go = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<ResponseEntity<String>> start = () -> {
                go.await();
                return post(signedIn, "/api/v1/mfa/enroll", enrolBody(user));
            };
            var first = pool.submit(start);
            var second = pool.submit(start);
            go.countDown();
            assertThat(first.get().getStatusCode()).as(first.get().getBody()).isEqualTo(HttpStatus.OK);
            assertThat(second.get().getStatusCode()).as(second.get().getBody()).isEqualTo(HttpStatus.OK);
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM admin_totp_credentials WHERE user_id = ? AND NOT enabled", Integer.class, user.getId()))
                .isEqualTo(1);
    }

    @Test
    void whileTheRolloutFlagIsOff_aCustomerCannotStartTwoStep() throws Exception {
        User user = customer();
        HttpHeaders signedIn = session(token(login(user)));
        ReflectionTestUtils.setField(mfaService, "customerEnrollmentEnabled", false);
        try {
            ResponseEntity<String> enroll = post(signedIn, "/api/v1/mfa/enroll",
                    "{\"currentPassword\":\"" + PASSWORD + "\"}");
            assertThat(errorCode(enroll)).isEqualTo("AUTH_010");
            assertThat(mapper.readTree(get(signedIn, "/api/v1/mfa/status").getBody())
                    .at("/data/enrollmentAvailable").asBoolean()).isFalse();
        } finally {
            ReflectionTestUtils.setField(mfaService, "customerEnrollmentEnabled", true);
        }
    }

    @Test
    void anAdminCannotUseTheCustomerEndpoints() throws Exception {
        User admin = customer();
        admin.setAccountScope(User.SCOPE_ADMIN);
        admin.setRole("ADMIN");
        userRepository.save(admin);
        ResponseEntity<String> login = post(json(), "/api/v1/auth/login",
                "{\"identifier\":\"" + admin.getEmail() + "\",\"password\":\"" + PASSWORD + "\",\"scope\":\"ADMIN\"}");
        assertThat(login.getStatusCode()).as(login.getBody()).isEqualTo(HttpStatus.OK);

        ResponseEntity<String> enroll = post(session(token(login)), "/api/v1/mfa/enroll",
                "{\"currentPassword\":\"" + PASSWORD + "\"}");
        assertThat(enroll.getStatusCode().value()).isIn(401, 403);
    }
}
