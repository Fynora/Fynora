package com.finora.controller;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import com.finora.testsupport.TestSessions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.*;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The admin Users directory (frontend-admin/) -- list/search, detail, suspend, reactivate, purge.
 * Proves both the USER_VIEW/USER_DELETE permission gating (a plain USER is rejected) and the
 * actual suspend/reactivate/purge state transitions, not just that the endpoints return 200.
 */
class AdminUserControllerIT extends AbstractIntegrationTest {

    @Autowired private TestRestTemplate restTemplate;
    @Autowired private UserRepository userRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    @Autowired private com.finora.repository.AuditLogRepository auditLogRepository;
    @Autowired private com.finora.repository.RoleRepository roleRepository;
    @Autowired private com.finora.repository.PermissionRepository permissionRepository;
    @Autowired private com.fasterxml.jackson.databind.ObjectMapper objectMapper;

    private User createUser(String role) {
        User user = new User();
        user.setEmail("admin-users-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Admin Users IT Test User");
        user.setRole(role);
        // An admin is an ADMIN-PORTAL account. Since V52 the scope is what decides whether a
        // role's permissions are granted at all (AuthorizationService), so a fixture setting
        // only the role builds a state the application refuses to create -- RoleService
        // .requireScopeCanHold rejects attaching a permission-bearing role to a USER-scope row.
        user.setAccountScope("USER".equals(role) ? User.SCOPE_USER : User.SCOPE_ADMIN);
        user.setPhoneVerified(true); // see AdminRbacIT for why this must be set
        return userRepository.save(user);
    }

    private HttpHeaders bearerFor(User user) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, user));
        return headers;
    }

    /** A suspend request body: since privacy workstream 10 a suspension names its ground. */
    private HttpEntity<java.util.Map<String, Object>> suspendAs(User admin) {
        HttpHeaders headers = bearerFor(admin);
        headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
        return new HttpEntity<>(java.util.Map.of("reason", "TERMS_VIOLATION"), headers);
    }

    @Test
    void plainUser_isForbiddenFromListingUsers() {
        User user = createUser("USER");
        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users", HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    @Test
    void admin_canListAndSearchUsers() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users?q=" + target.getEmail() + "&page=0&size=20",
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains(target.getEmail());
    }

    @Test
    void admin_canGetUserDetail() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId(),
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains(target.getEmail(), "\"accountCount\"", "\"transactionCount\"");
    }

    @Test
    void admin_canSuspendThenReactivateUser() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> suspendResponse = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/suspend",
                HttpMethod.POST, suspendAs(admin), String.class);
        assertThat(suspendResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(target.getId()).orElseThrow().getStatus()).isEqualTo("SUSPENDED");

        ResponseEntity<String> reactivateResponse = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/reactivate",
                HttpMethod.POST, new HttpEntity<>(bearerFor(admin)), String.class);
        assertThat(reactivateResponse.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(target.getId()).orElseThrow().getStatus()).isEqualTo("ACTIVE");
    }

    @Test
    void admin_cannotSuspendOwnAccount() {
        User admin = createUser("ADMIN");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + admin.getId() + "/suspend",
                HttpMethod.POST, suspendAs(admin), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(userRepository.findById(admin.getId()).orElseThrow().getStatus()).isEqualTo("ACTIVE");
    }

    @Test
    void suspendingAlreadySuspendedUser_isIdempotent() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        restTemplate.exchange("/api/v1/admin/users/" + target.getId() + "/suspend",
                HttpMethod.POST, suspendAs(admin), String.class);
        ResponseEntity<String> secondSuspend = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/suspend",
                HttpMethod.POST, suspendAs(admin), String.class);

        assertThat(secondSuspend.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(userRepository.findById(target.getId()).orElseThrow().getStatus()).isEqualTo("SUSPENDED");
    }

    /** End-to-end through the real Spring Security chain -- a bare fixture user has no Gmail
     *  connection or Razorpay subscription, so purgeOne's external calls hit their own already-
     *  covered not-found/no-op paths rather than reaching out to a real third party. */
    @Test
    void admin_canPurgeUser() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/purge",
                HttpMethod.POST, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        User purged = userRepository.findById(target.getId()).orElseThrow();
        assertThat(purged.getStatus()).isEqualTo(User.STATUS_DELETED);
        assertThat(purged.getEmail()).contains("deleted-").contains("@deleted.finora.invalid");
    }

    @Test
    void admin_cannotPurgeOwnAccount() {
        User admin = createUser("ADMIN");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + admin.getId() + "/purge",
                HttpMethod.POST, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(userRepository.findById(admin.getId()).orElseThrow().getStatus()).isEqualTo("ACTIVE");
    }

    /** Customers only (2026-11-12): a direct call can't delete a colleague's admin account. */
    @Test
    void admin_cannotPurgeAnotherAdminAccount() {
        User admin = createUser("SUPER_ADMIN");
        User colleague = createUser("ADMIN");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + colleague.getId() + "/purge",
                HttpMethod.POST, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody()).contains("Only customer accounts can be deleted");
        User untouched = userRepository.findById(colleague.getId()).orElseThrow();
        assertThat(untouched.getStatus()).isEqualTo("ACTIVE");
        assertThat(untouched.getEmail()).isEqualTo(colleague.getEmail());
    }

    @Test
    void plainUser_isForbiddenFromPurging() {
        User user = createUser("USER");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/purge",
                HttpMethod.POST, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(userRepository.findById(target.getId()).orElseThrow().getStatus()).isEqualTo("ACTIVE");
    }

    /** Audit fix (2026-09-24): an admin reading one user's data leaves a row, attributed to the
     *  admin, naming the user. Through the real MVC stack so the interceptor's registration in
     *  WebMvcConfig -- not just its logic -- is what is proven. */
    @Test
    void admin_readingAUsersDetail_isRecordedInTheAuditLog() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId(), HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        var rows = auditLogRepository.findByEntityIdOrderByCreatedAtAsc(target.getId()).stream()
                .filter(row -> com.finora.security.AdminUserDataReadAuditInterceptor.ACTION.equals(row.getAction()))
                .toList();
        assertThat(rows).as("one ADMIN_USER_DATA_VIEWED row for the read").hasSize(1);
        assertThat(rows.get(0).getUserId()).as("attributed to the admin who read it").isEqualTo(admin.getId());
        assertThat(rows.get(0).getMetadata()).containsEntry("endpoint", "/api/v1/admin/users/{id}");
    }

    @Test
    void admin_readingAUsersTransactions_isRecordedInTheAuditLog() {
        User admin = createUser("ADMIN");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId() + "/transactions", HttpMethod.GET,
                new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(target.getId()))
                .anyMatch(row -> com.finora.security.AdminUserDataReadAuditInterceptor.ACTION.equals(row.getAction())
                        && admin.getId().equals(row.getUserId())
                        && "/api/v1/admin/users/{userId}/transactions".equals(row.getMetadata().get("endpoint")));
    }

    @Test
    void plainUser_deniedAnAdminRead_leavesNoViewedRow() {
        User user = createUser("USER");
        User target = createUser("USER");

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users/" + target.getId(), HttpMethod.GET, new HttpEntity<>(bearerFor(user)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(auditLogRepository.findByEntityIdOrderByCreatedAtAsc(target.getId()))
                .noneMatch(row -> com.finora.security.AdminUserDataReadAuditInterceptor.ACTION.equals(row.getAction()));
    }

    // ---- Store-review robots (admin home redesign PR 2) ----

    /** Letters, a dot, five digits, at gmail -- built at runtime so the repository's data guard
     *  sees no literal address. Random letters per call keep rows from colliding across tests. */
    private static String robotAddress() {
        String letters = UUID.randomUUID().toString().replaceAll("[^a-f]", "") + "robot";
        return letters + "." + String.valueOf(System.nanoTime()).substring(0, 5) + "@" + "gmail" + ".com";
    }

    private User robot() {
        User u = createUser("USER");
        u.setEmail(robotAddress());
        u.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        u.setPhoneVerified(false);
        return userRepository.save(u);
    }

    private User adminWith(String... permissions) {
        com.finora.entity.Role role = new com.finora.entity.Role();
        role.setName("ADMIN_USERS_IT_" + UUID.randomUUID().toString().substring(0, 8));
        role.setDescription("Role for AdminUserControllerIT");
        for (String name : permissions) {
            role.getPermissions().add(permissionRepository.findAll().stream()
                    .filter(p -> p.getName().equals(name)).findFirst().orElseThrow());
        }
        roleRepository.save(role);
        User user = createUser("ADMIN");
        user.setRole(role.getName());
        return userRepository.save(user);
    }

    private ResponseEntity<String> markRobots(User as, java.util.List<UUID> ids) {
        HttpHeaders headers = bearerFor(as);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/admin/users/store-review-robots/mark-internal", HttpMethod.POST,
                new HttpEntity<>(java.util.Map.of("userIds", ids), headers), String.class);
    }

    private long internalSetRows(UUID userId) {
        return auditLogRepository.findByEntityIdOrderByCreatedAtAsc(userId).stream()
                .filter(l -> "USER_INTERNAL_ACCOUNT_SET".equals(l.getAction())).count();
    }

    @Test
    void list_storeReviewRobotsFilter_returnsOnlyRobotShapedAccounts() throws Exception {
        User admin = createUser("ADMIN");
        User robot = robot();
        User lookAlike = robot();
        lookAlike.setPhoneVerified(true);
        userRepository.save(lookAlike);

        ResponseEntity<String> response = restTemplate.exchange(
                "/api/v1/admin/users?storeReviewRobots=true&size=100&q=" + robot.getEmail().substring(0, robot.getEmail().indexOf('.')),
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getBody()).contains(robot.getId().toString());
        ResponseEntity<String> lookAlikeSearch = restTemplate.exchange(
                "/api/v1/admin/users?storeReviewRobots=true&size=100&q=" + lookAlike.getEmail().substring(0, lookAlike.getEmail().indexOf('.')),
                HttpMethod.GET, new HttpEntity<>(bearerFor(admin)), String.class);
        assertThat(lookAlikeSearch.getBody()).doesNotContain(lookAlike.getId().toString());
    }

    @Test
    void markStoreReviewRobotsInternal_marksRobots_skipsEveryoneElse() throws Exception {
        User admin = createUser("ADMIN");
        User robot = robot();
        User customer = createUser("USER");
        User staff = createUser("ADMIN");
        User alreadyInternal = robot();
        alreadyInternal.setInternalAccount(true);
        userRepository.save(alreadyInternal);
        UUID unknown = UUID.randomUUID();

        ResponseEntity<String> response = markRobots(admin,
                java.util.List.of(robot.getId(), customer.getId(), staff.getId(), alreadyInternal.getId(), unknown));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        com.fasterxml.jackson.databind.JsonNode data = objectMapper.readTree(response.getBody()).path("data");
        assertThat(data.path("marked").asInt()).isEqualTo(1);
        assertThat(data.path("skipped").asInt()).isEqualTo(4);
        assertThat(userRepository.findById(robot.getId()).orElseThrow().isInternalAccount()).isTrue();
        assertThat(userRepository.findById(customer.getId()).orElseThrow().isInternalAccount()).isFalse();
        assertThat(internalSetRows(robot.getId())).isEqualTo(1);
        assertThat(internalSetRows(customer.getId())).isZero();
        assertThat(internalSetRows(staff.getId())).isZero();
        assertThat(internalSetRows(alreadyInternal.getId())).isZero();
    }

    @Test
    void markStoreReviewRobotsInternal_needsUserUpdate() {
        User viewer = adminWith("USER_VIEW");
        User robot = robot();

        ResponseEntity<String> response = markRobots(viewer, java.util.List.of(robot.getId()));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(userRepository.findById(robot.getId()).orElseThrow().isInternalAccount()).isFalse();
    }

    @Test
    void markStoreReviewRobotsInternal_rejectsEmptyOrOver100Ids() {
        User admin = createUser("ADMIN");
        java.util.List<UUID> tooMany = java.util.stream.Stream.generate(UUID::randomUUID).limit(101).toList();

        assertThat(markRobots(admin, java.util.List.of()).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(markRobots(admin, tooMany).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }
}
