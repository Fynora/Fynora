package com.finora.security;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.AdminPasskey;
import com.finora.entity.User;
import com.finora.repository.AdminPasskeyRepository;
import com.finora.repository.AuditLogRepository;
import com.finora.repository.UserRepository;
import com.finora.security.mfa.TotpGenerator;
import com.finora.testsupport.SoftwarePasskey;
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
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.TestPropertySource;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Admin passkeys (V383) end to end, against a real Postgres and the real HTTP stack, with a
 * software authenticator ({@link SoftwarePasskey}) producing real signatures. Two-step sign-in is
 * on and enforced, as in production.
 *
 * <p>Same {@code @TestPropertySource} as {@link AdminMfaReplayIT}, so both share one cached
 * Spring context.
 */
@TestPropertySource(properties = {"app.admin-mfa.enabled=true", "app.admin-mfa.enforced=true"})
class AdminPasskeyIT extends AbstractIntegrationTest {

    private static final String PASSWORD = "passkey-sample-pass";
    /** app.email.admin-app-base-url's default, which the test profile keeps. */
    private static final String ADMIN_ORIGIN = "http://localhost:5174";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private AdminPasskeyRepository passkeys;
    @Autowired private AuditLogRepository auditLogs;
    @Autowired private PasswordEncoder passwordEncoder;

    private final ObjectMapper mapper = new ObjectMapper();

    private record Admin(UUID id, String email, String secret, HttpHeaders session) {}

    private HttpHeaders json() {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private ResponseEntity<String> post(HttpHeaders headers, String path, Object body) throws Exception {
        String text = body == null ? null : body instanceof String s ? s : mapper.writeValueAsString(body);
        return restTemplate.exchange(path, HttpMethod.POST, new HttpEntity<>(text, headers), String.class);
    }

    private ResponseEntity<String> get(HttpHeaders headers, String path) {
        return restTemplate.exchange(path, HttpMethod.GET, new HttpEntity<>(headers), String.class);
    }

    private JsonNode body(ResponseEntity<String> response) throws Exception {
        return mapper.readTree(response.getBody());
    }

    /** An admin with two-step turned on, signed in with a full (password + code) session. */
    private Admin enrolledAdmin() throws Exception {
        User user = new User();
        user.setEmail("passkey-it-" + UUID.randomUUID() + "@example.test");
        user.setPasswordHash(passwordEncoder.encode(PASSWORD));
        user.setFullName("Passkey Fixture");
        user.setRole("ADMIN");
        user.setAccountScope(User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        user = userRepository.save(user);

        ResponseEntity<String> login = post(json(), "/api/v1/auth/login",
                "{\"identifier\":\"" + user.getEmail() + "\",\"password\":\"" + PASSWORD + "\",\"scope\":\"ADMIN\"}");
        assertThat(login.getStatusCode()).isEqualTo(HttpStatus.OK);
        HttpHeaders session = json();
        session.setBearerAuth(body(login).at("/data/token").asText());

        String secret = body(post(session, "/api/v1/admin-mfa/enroll", null)).at("/data/secret").asText();
        TotpStepHeadroom.await();
        ResponseEntity<String> confirm = post(session, "/api/v1/admin-mfa/confirm",
                "{\"code\":\"" + TotpGenerator.codeAt(secret, Instant.now().minusSeconds(30)) + "\"}");
        assertThat(confirm.getStatusCode()).as("enrolment confirm: %s", confirm.getBody()).isEqualTo(HttpStatus.OK);
        return new Admin(user.getId(), user.getEmail(), secret, session);
    }

    /** Both steps again, then the browser's part, then finish. Returns the finish response. */
    private ResponseEntity<String> addPasskey(Admin admin, SoftwarePasskey device, String name) throws Exception {
        return addPasskey(admin, device, name, 0);
    }

    /** As above, with the code for {@code codeOffsetSeconds} from now: each code is accepted once,
     *  so a second change in the same 30 seconds uses the next step's code. */
    private ResponseEntity<String> addPasskey(Admin admin, SoftwarePasskey device, String name,
                                              long codeOffsetSeconds) throws Exception {
        TotpStepHeadroom.await();
        ResponseEntity<String> start = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"" + PASSWORD + "\",\"code\":\""
                        + TotpGenerator.codeAt(admin.secret(), Instant.now().plusSeconds(codeOffsetSeconds)) + "\"}");
        assertThat(start.getStatusCode()).as("register/start: %s", start.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode data = body(start).get("data");
        ObjectNode finish = mapper.createObjectNode();
        finish.put("ceremonyId", data.get("ceremonyId").asText());
        finish.set("credential", device.register(data.get("options")));
        finish.put("name", name);
        return post(admin.session(), "/api/v1/admin-passkeys/register/finish", finish);
    }

    private JsonNode startSignIn() throws Exception {
        ResponseEntity<String> start = post(json(), "/api/v1/auth/passkey/start", null);
        assertThat(start.getStatusCode()).as("passkey/start: %s", start.getBody()).isEqualTo(HttpStatus.OK);
        return body(start).get("data");
    }

    private ResponseEntity<String> finishSignIn(String ceremonyId, JsonNode credential) throws Exception {
        ObjectNode finish = mapper.createObjectNode();
        finish.put("ceremonyId", ceremonyId);
        finish.set("credential", credential);
        return post(json(), "/api/v1/auth/passkey/finish", finish);
    }

    @Test
    @DisplayName("An admin adds a passkey with both steps, then signs in with it alone and gets a full admin session")
    void addAndSignIn() throws Exception {
        Admin admin = enrolledAdmin();
        SoftwarePasskey device = new SoftwarePasskey(ADMIN_ORIGIN);

        // The options ask for a discoverable passkey that needs the fingerprint, face or PIN.
        TotpStepHeadroom.await();
        ResponseEntity<String> start = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"" + PASSWORD + "\",\"code\":\"" + TotpGenerator.codeAt(admin.secret(), Instant.now()) + "\"}");
        JsonNode options = body(start).at("/data/options");
        assertThat(options.at("/rp/id").asText()).isEqualTo("localhost");
        assertThat(options.at("/user/name").asText()).isEqualTo(admin.email());
        assertThat(options.at("/authenticatorSelection/residentKey").asText()).isEqualTo("required");
        assertThat(options.at("/authenticatorSelection/userVerification").asText()).isEqualTo("required");
        ObjectNode finishBody = mapper.createObjectNode();
        finishBody.put("ceremonyId", body(start).at("/data/ceremonyId").asText());
        finishBody.set("credential", device.register(options));
        finishBody.put("name", "  Work laptop  ");
        ResponseEntity<String> finish = post(admin.session(), "/api/v1/admin-passkeys/register/finish", finishBody);
        assertThat(finish.getStatusCode()).as("register/finish: %s", finish.getBody()).isEqualTo(HttpStatus.OK);

        JsonNode list = body(get(admin.session(), "/api/v1/admin-passkeys")).get("data");
        assertThat(list).hasSize(1);
        assertThat(list.get(0).get("name").asText()).isEqualTo("Work laptop");
        assertThat(list.get(0).get("lastUsedAt").isNull()).isTrue();
        assertThat(auditLogs.countByUserIdAndActionAndCreatedAtAfter(admin.id(), "ADMIN_PASSKEY_ADDED", Instant.EPOCH))
                .isEqualTo(1);
        // Who acted is recorded, as on every admin-reachable audit write (AuditActorAttributionTest).
        assertThat(auditLogs.findByEntityIdOrderByCreatedAtAsc(admin.id()).stream()
                .filter(row -> "ADMIN_PASSKEY_ADDED".equals(row.getAction()))
                .map(row -> row.getMetadata().get("actorId")))
                .containsExactly(admin.id().toString());

        // Sign in with the passkey alone: no password, no code.
        long loginsBefore = auditLogs.countByUserIdAndActionAndCreatedAtAfter(admin.id(), "USER_LOGIN", Instant.EPOCH);
        JsonNode signIn = startSignIn();
        assertThat(signIn.at("/options/userVerification").asText()).isEqualTo("required");
        assertThat(signIn.at("/options/rpId").asText()).isEqualTo("localhost");
        JsonNode assertion = device.signIn(signIn.get("options"));
        ResponseEntity<String> signedIn = finishSignIn(signIn.get("ceremonyId").asText(), assertion);
        assertThat(signedIn.getStatusCode()).as("passkey/finish: %s", signedIn.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(signedIn.getHeaders().get(HttpHeaders.SET_COOKIE)).as("refresh cookie").isNotEmpty();
        assertThat(auditLogs.countByUserIdAndActionAndCreatedAtAfter(admin.id(), "USER_LOGIN", Instant.EPOCH))
                .isEqualTo(loginsBefore + 1);

        // The session is a full admin session: two-step enforcement lets it through.
        HttpHeaders passkeySession = json();
        passkeySession.setBearerAuth(body(signedIn).at("/data/token").asText());
        ResponseEntity<String> afterSignIn = get(passkeySession, "/api/v1/admin-passkeys");
        assertThat(afterSignIn.getStatusCode()).as("admin route with the passkey session: %s", afterSignIn.getBody())
                .isEqualTo(HttpStatus.OK);
        assertThat(body(afterSignIn).at("/data/0/lastUsedAt").isNull()).isFalse();
        AdminPasskey stored = passkeys.findByUserIdOrderByCreatedAtAsc(admin.id()).get(0);
        assertThat(stored.getSignatureCount()).isEqualTo(1);

        // The same answer again is refused: the ceremony is spent.
        assertThat(finishSignIn(signIn.get("ceremonyId").asText(), assertion).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("Adding a passkey needs the current password and, with two-step on, the code")
    void addingNeedsBothSteps() throws Exception {
        Admin admin = enrolledAdmin();
        ResponseEntity<String> noPassword = post(admin.session(), "/api/v1/admin-passkeys/register/start", "{}");
        assertThat(noPassword.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        ResponseEntity<String> wrongPassword = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"Not-The-Password-1\"}");
        assertThat(wrongPassword.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        ResponseEntity<String> noCode = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"" + PASSWORD + "\"}");
        assertThat(noCode.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(body(noCode).get("errorCode").asText()).isEqualTo("AUTH_021");

        ResponseEntity<String> wrongCode = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"" + PASSWORD + "\",\"code\":\"000000\"}");
        assertThat(wrongCode.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(passkeys.countByUserId(admin.id())).isZero();
    }

    @Test
    @DisplayName("A passkey answer from another site, or without the fingerprint or PIN, is refused")
    void wrongOriginAndNoUserVerificationAreRefused() throws Exception {
        Admin admin = enrolledAdmin();

        SoftwarePasskey skipsPin = new SoftwarePasskey(ADMIN_ORIGIN);
        skipsPin.userVerified = false;
        assertThat(addPasskey(admin, skipsPin, "No PIN").getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);

        SoftwarePasskey elsewhere = new SoftwarePasskey("https://phish.example.test");
        assertThat(addPasskey(admin, elsewhere, "Phished", 30).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(passkeys.countByUserId(admin.id())).isZero();

        // A second admin, so no third code is needed within the same 30 seconds.
        Admin second = enrolledAdmin();
        SoftwarePasskey device = new SoftwarePasskey(ADMIN_ORIGIN);
        assertThat(addPasskey(second, device, "Phone").getStatusCode()).isEqualTo(HttpStatus.OK);

        device.origin = "https://phish.example.test";
        JsonNode signIn = startSignIn();
        assertThat(finishSignIn(signIn.get("ceremonyId").asText(), device.signIn(signIn.get("options"))).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        device.origin = ADMIN_ORIGIN;
        device.userVerified = false;
        signIn = startSignIn();
        assertThat(finishSignIn(signIn.get("ceremonyId").asText(), device.signIn(signIn.get("options"))).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("A removed passkey no longer signs in, and another admin cannot remove it")
    void removal() throws Exception {
        Admin admin = enrolledAdmin();
        Admin other = enrolledAdmin();
        SoftwarePasskey device = new SoftwarePasskey(ADMIN_ORIGIN);
        assertThat(addPasskey(admin, device, "Laptop").getStatusCode()).isEqualTo(HttpStatus.OK);
        String passkeyId = body(get(admin.session(), "/api/v1/admin-passkeys")).at("/data/0/id").asText();

        ResponseEntity<String> byOther = restTemplate.exchange("/api/v1/admin-passkeys/" + passkeyId,
                HttpMethod.DELETE, new HttpEntity<>(other.session()), String.class);
        assertThat(byOther.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(passkeys.countByUserId(admin.id())).isEqualTo(1);

        ResponseEntity<String> removed = restTemplate.exchange("/api/v1/admin-passkeys/" + passkeyId,
                HttpMethod.DELETE, new HttpEntity<>(admin.session()), String.class);
        assertThat(removed.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(passkeys.countByUserId(admin.id())).isZero();

        JsonNode signIn = startSignIn();
        assertThat(finishSignIn(signIn.get("ceremonyId").asText(), device.signIn(signIn.get("options"))).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    @DisplayName("A suspended admin's passkey is refused at the account-status gate, with no session")
    void suspendedAdminIsRefused() throws Exception {
        Admin admin = enrolledAdmin();
        SoftwarePasskey device = new SoftwarePasskey(ADMIN_ORIGIN);
        assertThat(addPasskey(admin, device, "Laptop").getStatusCode()).isEqualTo(HttpStatus.OK);

        User user = userRepository.findById(admin.id()).orElseThrow();
        user.setStatus(User.STATUS_SUSPENDED);
        userRepository.save(user);

        JsonNode signIn = startSignIn();
        ResponseEntity<String> refused = finishSignIn(signIn.get("ceremonyId").asText(), device.signIn(signIn.get("options")));
        assertThat(refused.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(refused.getHeaders().get(HttpHeaders.SET_COOKIE)).isNull();
        assertThat(body(refused).at("/data/token").isMissingNode()).isTrue();
    }

    @Test
    @DisplayName("A ceremony started for adding a passkey cannot be used to sign in, and an unknown one is refused")
    void ceremoniesAreNotInterchangeable() throws Exception {
        Admin admin = enrolledAdmin();
        SoftwarePasskey device = new SoftwarePasskey(ADMIN_ORIGIN);
        assertThat(addPasskey(admin, device, "Laptop").getStatusCode()).isEqualTo(HttpStatus.OK);

        TotpStepHeadroom.await();
        ResponseEntity<String> registerStart = post(admin.session(), "/api/v1/admin-passkeys/register/start",
                "{\"currentPassword\":\"" + PASSWORD + "\",\"code\":\"" + TotpGenerator.codeAt(admin.secret(), Instant.now().plusSeconds(30)) + "\"}");
        assertThat(registerStart.getStatusCode()).as("%s", registerStart.getBody()).isEqualTo(HttpStatus.OK);
        String registerCeremony = body(registerStart).at("/data/ceremonyId").asText();
        JsonNode signIn = startSignIn();
        assertThat(finishSignIn(registerCeremony, device.signIn(signIn.get("options"))).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
        assertThat(finishSignIn(UUID.randomUUID().toString(), device.signIn(signIn.get("options"))).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
        // The real ceremony still works: the refused tries did not spend it.
        ResponseEntity<String> ok = finishSignIn(signIn.get("ceremonyId").asText(), device.signIn(signIn.get("options")));
        assertThat(ok.getStatusCode()).as("%s", ok.getBody()).isEqualTo(HttpStatus.OK);
    }
}
