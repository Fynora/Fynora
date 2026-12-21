package com.finora.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Role;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.RoleRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.FakePhoneVerificationProvider;
import com.finora.testsupport.TestPhoneVerificationConfig;
import com.finora.testsupport.TestSessions;
import org.springframework.context.annotation.Import;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The Admins page end to end (AdminTeamController): customers and admins listed apart, adding an
 * admin, and the handover it exists for -- a new Super Admin signs in, the old one retires their
 * own account, and the old account's phone number becomes free for the new one.
 */
@Import(TestPhoneVerificationConfig.class)
class AdminTeamControllerIT extends AbstractIntegrationTest {

    private static final String NEW_ADMIN_PASSWORD = "Handover-check-7319-pass";

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private RoleRepository roleRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private PasswordEncoder passwordEncoder;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    private com.finora.service.EmailProvider emailProvider;
    @Autowired private com.finora.config.EmailProperties emailProperties;
    @Autowired private com.finora.repository.AuditLogRepository auditLogs;

    /** Active admin-portal Super Admins that have signed in, other than the two given: the
     *  accounts AdminTeamService.retire counts as "another Super Admin". */
    private long otherSignedInSuperAdmins(UUID... excluded) {
        java.util.Set<UUID> skip = java.util.Set.of(excluded);
        return userRepository.findActiveUsersWithRole(User.SUPER_ADMIN_ROLE, User.STATUS_ACTIVE).stream()
                .filter(u -> !skip.contains(u.getId()))
                .filter(u -> User.SCOPE_ADMIN.equals(u.getAccountScope()))
                .filter(u -> auditLogs.countByUserIdAndActionAndCreatedAtAfter(u.getId(), "USER_LOGIN",
                        java.time.Instant.EPOCH) > 0)
                .count();
    }
    private final ObjectMapper mapper = new ObjectMapper();

    /** A synthetic Indian mobile number, different on every call. */
    private static String samplePhone() {
        return "+919" + String.format("%09d", ThreadLocalRandom.current().nextInt(1_000_000_000));
    }

    private User account(String scope, String roleName) {
        User user = new User();
        user.setEmail("admin-team-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash(passwordEncoder.encode("irrelevant-" + UUID.randomUUID()));
        user.setFullName("Admin Team Sample");
        user.setAccountScope(scope);
        user.setPhoneNumber(samplePhone());
        user.setPhoneVerified(true);
        if (roleName != null) {
            Role role = roleRepository.findByName(roleName).orElseThrow();
            user.setRole(roleName);
            user.getRoles().add(role);
        }
        return userRepository.save(user);
    }

    private HttpHeaders bearer(String token) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(token);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return headers;
    }

    private HttpHeaders bearerFor(User user) {
        return bearer(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
    }

    private ResponseEntity<String> call(HttpMethod method, String path, HttpHeaders headers, String body) {
        return restTemplate.exchange(path, method, new HttpEntity<>(body, headers), String.class);
    }

    private String addBody(String email, String roleName) {
        return "{\"email\":\"" + email + "\",\"fullName\":\"Handover Sample\",\"roleName\":\"" + roleName
                + "\",\"password\":\"" + NEW_ADMIN_PASSWORD + "\"}";
    }

    @Test
    void usersListShowsCustomersOnly_andAdminsListShowsAdminsOnly() throws Exception {
        User superAdmin = account(User.SCOPE_ADMIN, User.SUPER_ADMIN_ROLE);
        User customer = account(User.SCOPE_USER, null);

        ResponseEntity<String> users = call(HttpMethod.GET,
                "/api/v1/admin/users?size=100&q=" + superAdmin.getEmail(), bearerFor(superAdmin), null);
        ResponseEntity<String> customers = call(HttpMethod.GET,
                "/api/v1/admin/users?size=100&q=" + customer.getEmail(), bearerFor(superAdmin), null);
        ResponseEntity<String> admins = call(HttpMethod.GET, "/api/v1/admin/admins", bearerFor(superAdmin), null);

        assertThat(users.getStatusCode()).as(users.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(users.getBody()).at("/data/totalElements").asLong()).isZero();
        assertThat(mapper.readTree(customers.getBody()).at("/data/totalElements").asLong()).isEqualTo(1);
        assertThat(admins.getStatusCode()).as(admins.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(admins.getBody()).contains(superAdmin.getEmail()).doesNotContain(customer.getEmail());
    }

    @Test
    void onlyASuperAdminInTheAdminPortal_mayAddOrRetire() {
        User plainAdmin = account(User.SCOPE_ADMIN, "ADMIN");
        User customer = account(User.SCOPE_USER, null);
        String body = addBody("admin-team-it-" + UUID.randomUUID() + "@example.com", "ADMIN");

        assertThat(call(HttpMethod.POST, "/api/v1/admin/admins", bearerFor(plainAdmin), body).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, "/api/v1/admin/admins", bearerFor(customer), body).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.POST, "/api/v1/admin/admins/" + plainAdmin.getId() + "/retire",
                bearerFor(plainAdmin), null).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(call(HttpMethod.GET, "/api/v1/admin/admins", bearerFor(customer), null).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void addingAnEmailAlreadyUsedByAnAdmin_isRefused() {
        User superAdmin = account(User.SCOPE_ADMIN, User.SUPER_ADMIN_ROLE);
        User other = account(User.SCOPE_ADMIN, "ADMIN");

        ResponseEntity<String> response = call(HttpMethod.POST, "/api/v1/admin/admins", bearerFor(superAdmin),
                addBody(other.getEmail().toUpperCase(), "ADMIN"));

        assertThat(response.getStatusCode().is4xxClientError()).as(response.getBody()).isTrue();
    }

    /** The customer account under the same email is a different identity and does not block it. */
    @Test
    void addingAnEmailUsedOnlyByACustomer_isAllowed() throws Exception {
        User superAdmin = account(User.SCOPE_ADMIN, User.SUPER_ADMIN_ROLE);
        User customer = account(User.SCOPE_USER, null);

        ResponseEntity<String> response = call(HttpMethod.POST, "/api/v1/admin/admins", bearerFor(superAdmin),
                addBody(customer.getEmail(), "ADMIN"));

        assertThat(response.getStatusCode()).as(response.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(customer.getId()).orElseThrow().getAccountScope()).isEqualTo(User.SCOPE_USER);
    }

    @Test
    void handover_newSuperAdminSignsIn_oldRetiresSelf_andTheOldPhoneMovesToTheNewAccount() throws Exception {
        User old = account(User.SCOPE_ADMIN, User.SUPER_ADMIN_ROLE);
        String oldPhone = old.getPhoneNumber();
        String oldToken = TestSessions.accessTokenFor(jwtService, refreshTokens, old);
        String newEmail = "admin-team-it-" + UUID.randomUUID() + "@example.com";

        // 1. Add the new Super Admin: admin scope, no phone, the role granted.
        ResponseEntity<String> added = call(HttpMethod.POST, "/api/v1/admin/admins", bearer(oldToken),
                addBody(newEmail, User.SUPER_ADMIN_ROLE));
        assertThat(added.getStatusCode()).as(added.getBody()).isEqualTo(HttpStatus.OK);
        JsonNode addedRow = mapper.readTree(added.getBody()).get("data");
        UUID newId = UUID.fromString(addedRow.get("id").asText());
        assertThat(addedRow.get("roleNames").toString()).contains(User.SUPER_ADMIN_ROLE);
        assertThat(addedRow.get("hasPhone").asBoolean()).isFalse();
        assertThat(addedRow.get("hasSignedIn").asBoolean()).isFalse();
        User created = userRepository.findById(newId).orElseThrow();
        assertThat(created.getAccountScope()).isEqualTo(User.SCOPE_ADMIN);
        assertThat(created.getPhoneNumber()).isNull();

        // 2. Until the new one has signed in, the old one cannot retire itself. The rule counts every
        // signed-in Super Admin in the database, and this database is shared by every IT class, some
        // of which sign in Super Admins of their own (measured: the full run had one, and the
        // retire went through). So the refusal is checked here only when no other one exists;
        // AdminTeamServiceTest checks it with nothing else in the way.
        if (otherSignedInSuperAdmins(old.getId(), newId) == 0) {
            ResponseEntity<String> tooEarly = call(HttpMethod.POST, "/api/v1/admin/admins/" + old.getId() + "/retire",
                    bearer(oldToken), null);
            assertThat(tooEarly.getStatusCode()).as(tooEarly.getBody()).isEqualTo(HttpStatus.CONFLICT);
        }

        // 3. The new admin signs in with the starting password.
        HttpHeaders noAuth = new HttpHeaders();
        noAuth.setContentType(MediaType.APPLICATION_JSON);
        ResponseEntity<String> login = call(HttpMethod.POST, "/api/v1/auth/login", noAuth,
                "{\"identifier\":\"" + newEmail + "\",\"password\":\"" + NEW_ADMIN_PASSWORD + "\",\"scope\":\"ADMIN\"}");
        assertThat(login.getStatusCode()).as(login.getBody()).isEqualTo(HttpStatus.OK);
        String newToken = mapper.readTree(login.getBody()).at("/data/token").asText();

        // The new admin's address starts unverified, and a link to the admin portal's own
        // /verify-email page was sent. It works only from the new admin's own session.
        assertThat(created.isEmailVerified()).isFalse();
        org.mockito.ArgumentCaptor<String> link = org.mockito.ArgumentCaptor.forClass(String.class);
        org.mockito.Mockito.verify(emailProvider, org.mockito.Mockito.timeout(5000))
                .sendAdminEmailVerificationEmail(org.mockito.ArgumentMatchers.eq(newEmail), link.capture());
        assertThat(link.getValue()).startsWith(emailProperties.getAdminAppBaseUrl() + "/verify-email?token=");
        String firstLinkBody = "{\"token\":\"" + link.getValue().substring(link.getValue().indexOf("token=") + 6) + "\"}";
        ResponseEntity<String> signedOut = call(HttpMethod.POST, "/api/v1/auth/verify-email", noAuth, firstLinkBody);
        assertThat(signedOut.getStatusCode()).as(signedOut.getBody()).isEqualTo(HttpStatus.FORBIDDEN);

        // While the old account holds the number, the new one cannot take it.
        ResponseEntity<String> taken = call(HttpMethod.POST, "/api/v1/users/me/phone-change/start",
                bearer(newToken), "{\"newPhoneNumber\":\"" + oldPhone + "\"}");
        assertThat(taken.getStatusCode().is4xxClientError()).as(taken.getBody()).isTrue();

        // The old admin has a passkey (inserted directly: a real one needs a browser).
        jdbcTemplate.update("INSERT INTO admin_passkeys (user_id, credential_id, public_key_cose, signature_count, "
                + "user_handle, name, backup_eligible, backed_up) VALUES (?, ?, ?, 0, ?, 'Sample laptop', false, false)",
                old.getId(), new byte[] {11, 12, 13}, new byte[] {14, 15, 16}, new byte[] {17, 18, 19});

        // 4. The old admin retires itself.
        ResponseEntity<String> retired = call(HttpMethod.POST, "/api/v1/admin/admins/" + old.getId() + "/retire",
                bearer(oldToken), null);
        assertThat(retired.getStatusCode()).as(retired.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(mapper.readTree(retired.getBody()).at("/data/status").asText()).isEqualTo("RETIRED");
        User oldAfter = userRepository.findById(old.getId()).orElseThrow();
        assertThat(oldAfter.isDeleted()).isTrue();
        assertThat(oldAfter.getPhoneNumber()).isNull();
        assertThat(oldAfter.getEmail()).doesNotContain("example.com");
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM admin_passkeys WHERE user_id = ?",
                Integer.class, old.getId())).as("a retired account keeps no passkey").isZero();

        // Its session is over.
        assertThat(call(HttpMethod.GET, "/api/v1/admin/admins", bearer(oldToken), null).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);

        // 5. The new admin adds the released number and is verified.
        ResponseEntity<String> start = call(HttpMethod.POST, "/api/v1/users/me/phone-change/start",
                bearer(newToken), "{\"newPhoneNumber\":\"" + oldPhone + "\"}");
        assertThat(start.getStatusCode()).as(start.getBody()).isEqualTo(HttpStatus.OK);
        String sessionId = mapper.readTree(start.getBody()).at("/data/sessionId").asText();
        String proof = FakePhoneVerificationProvider.tokenFor(oldPhone, UUID.randomUUID().toString());
        ResponseEntity<String> verify = call(HttpMethod.POST, "/api/v1/users/me/phone-change/verify-otp",
                bearer(newToken), "{\"sessionId\":\"" + sessionId + "\",\"firebaseIdToken\":\"" + proof + "\"}");
        assertThat(verify.getStatusCode()).as(verify.getBody()).isEqualTo(HttpStatus.OK);
        ResponseEntity<String> complete = call(HttpMethod.POST, "/api/v1/users/me/phone-change/complete",
                bearer(newToken), "{\"sessionId\":\"" + sessionId + "\"}");
        assertThat(complete.getStatusCode()).as(complete.getBody()).isEqualTo(HttpStatus.OK);

        User newAfter = userRepository.findById(newId).orElseThrow();
        assertThat(newAfter.getPhoneNumber()).isEqualTo(oldPhone);
        assertThat(newAfter.isPhoneVerified()).isTrue();

        // 6. Settings' "Send the link again" also links to the admin portal, and the new link
        //    verifies the address from the new admin's own session.
        ResponseEntity<String> resent = call(HttpMethod.POST, "/api/v1/users/me/email-verification/resend",
                bearer(newToken), null);
        assertThat(resent.getStatusCode()).as(resent.getBody()).isEqualTo(HttpStatus.OK);
        org.mockito.Mockito.verify(emailProvider, org.mockito.Mockito.timeout(5000).times(2))
                .sendAdminEmailVerificationEmail(org.mockito.ArgumentMatchers.eq(newEmail), link.capture());
        String secondLink = link.getAllValues().get(link.getAllValues().size() - 1);
        // Both went out with the admin wording, never the customer email's.
        org.mockito.Mockito.verify(emailProvider, org.mockito.Mockito.never())
                .sendEmailVerificationEmail(org.mockito.ArgumentMatchers.eq(newEmail), org.mockito.ArgumentMatchers.anyString());
        assertThat(secondLink).startsWith(emailProperties.getAdminAppBaseUrl() + "/verify-email?token=");
        ResponseEntity<String> verified = call(HttpMethod.POST, "/api/v1/auth/verify-email", bearer(newToken),
                "{\"token\":\"" + secondLink.substring(secondLink.indexOf("token=") + 6) + "\"}");
        assertThat(verified.getStatusCode()).as(verified.getBody()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(newId).orElseThrow().isEmailVerified()).isTrue();

        // The retired account is listed last, retired, and cannot be retired twice.
        ResponseEntity<String> again = call(HttpMethod.POST, "/api/v1/admin/admins/" + old.getId() + "/retire",
                bearer(newToken), null);
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }
}
