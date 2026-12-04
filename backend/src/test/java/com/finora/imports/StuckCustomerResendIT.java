package com.finora.imports;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.finora.AbstractIntegrationTest;
import com.finora.entity.Permission;
import com.finora.entity.Role;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.StuckCustomerResendService.Blocked;
import com.finora.imports.StuckCustomerResendService.ResendPreview;
import com.finora.imports.StuckCustomerResendService.ResendSent;
import com.finora.imports.StuckCustomerService.StuckCustomer;
import com.finora.notification.api.NotificationService;
import com.finora.repository.AccountRepository;
import com.finora.repository.PermissionRepository;
import com.finora.repository.RefreshTokenRepository;
import com.finora.repository.RoleRepository;
import com.finora.repository.UserRepository;
import com.finora.service.ResendRequestEmail;
import com.finora.security.JwtService;
import com.finora.service.SubscriptionService;
import com.finora.testsupport.TestSessions;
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
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;

/**
 * "Ask the customer to resend" on a stuck customer, against Postgres and the real failed-upload
 * path: the email is queued once, recorded and audited, and every safeguard refuses before anything
 * is written. Every value is synthetic; each test's file carries a random column, so no other
 * test's uploads share its hash.
 */
class StuckCustomerResendIT extends AbstractIntegrationTest {

    private static final String REASON = "Stuck on this layout four times, file not kept";

    @Autowired private ImportService importService;
    @Autowired private StuckCustomerService stuckCustomers;
    @Autowired private StuckCustomerResendService resend;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TestRestTemplate restTemplate;
    @Autowired private RoleRepository roleRepository;
    @Autowired private PermissionRepository permissionRepository;
    @Autowired private JwtService jwtService;
    @Autowired private RefreshTokenRepository refreshTokens;
    private final ObjectMapper mapper = new ObjectMapper();
    @MockitoBean private LayoutReviewAlertService layoutAlerts;
    @MockitoBean private StuckCustomerAlertService alerts;
    @MockitoSpyBean private NotificationService notifications;

    private User user(String fullName) {
        User user = new User();
        user.setEmail("stuck-resend-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName(fullName);
        user.setPhoneVerified(true);
        user.setEmailVerified(true);
        User saved = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(saved.getId());
        return saved;
    }

    private User admin() {
        User user = new User();
        user.setEmail("stuck-resend-admin-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Stuck Resend IT Admin");
        user.setRole("ADMIN");
        user.setAccountScope(User.SCOPE_ADMIN);
        user.setPhoneVerified(true);
        return userRepository.save(user);
    }

    /** A file whose header the reader finds and whose dates it cannot read: it fails. */
    private static byte[] unreadFile() {
        String column = "Remark" + UUID.randomUUID().toString().substring(0, 6);
        return ("Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance," + column + "\n"
                + "30th of Oct,SYNTHETIC PAYEE,100.00,,1900.00,x\n"
                + "31st of Oct,SYNTHETIC SHOP,200.00,,1700.00,y\n").getBytes(StandardCharsets.UTF_8);
    }

    private void fail(User user, byte[] file) {
        assertThatThrownBy(() -> importService.parseAndStageWithSession(user.getId(), "statement.csv", file))
                .isInstanceOf(ApiException.class);
    }

    /** Three failed reads of one file: one open episode, returned. */
    private UUID stuck(User user, byte[] file) {
        fail(user, file);
        fail(user, file);
        fail(user, file);
        List<UUID> open = jdbc.queryForList("SELECT id FROM stuck_customer_episodes WHERE user_id = ? "
                + "AND closed_at IS NULL", UUID.class, user.getId());
        assertThat(open).hasSize(1);
        return open.get(0);
    }

    private void imported(User user) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Stuck Resend IT Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accountRepository.save(account).getId();
        jdbc.update("INSERT INTO statement_imports (user_id, account_id, file_name, file_content, created_at) "
                        + "VALUES (?, ?, ?, ?, ?)", user.getId(), accountId, "statement.csv",
                "Date,Description,Amount\n".getBytes(StandardCharsets.UTF_8), Instant.now().atOffset(ZoneOffset.UTC));
    }

    private List<Map<String, Object>> emails(User user) {
        return jdbc.queryForList("SELECT channel, category, params::text AS params, notification_key FROM notifications "
                + "WHERE user_id = ? AND type = 'IMPORT_RESEND_REQUESTED'", user.getId());
    }

    private long requests(User user) {
        return jdbc.queryForObject("SELECT count(*) FROM import_resend_requests WHERE user_id = ?", Long.class, user.getId());
    }

    private StuckCustomer listed(UUID episodeId) {
        return stuckCustomers.open().stream().filter(s -> s.id().equals(episodeId)).findFirst().orElse(null);
    }

    private static void refused(Runnable call, HttpStatus status, String messagePart) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class, e -> {
            assertThat(e.getStatus()).isEqualTo(status);
            if (messagePart != null) assertThat(e.getMessage()).contains(messagePart);
        });
    }

    @Test
    void theEmailIsQueuedOnce_recorded_audited_andShownOnTheRow() {
        User user = user("Asha Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());

        ResendPreview preview = resend.preview(episode);
        assertThat(preview.blocked()).isNull();
        assertThat(preview.lastAskedAt()).isNull();
        // The page never shows the name: the preview greets the placeholder.
        assertThat(preview.email().greeting()).isEqualTo("Hi " + ResendRequestEmail.NAME_PLACEHOLDER + ",");
        String today = java.time.format.DateTimeFormatter.ofPattern("d MMMM", java.util.Locale.ENGLISH)
                .format(LocalDate.now(ZoneId.of("Asia/Kolkata")));
        assertThat(preview.email().intro().get(0)).contains("upload on " + today);

        ResendSent sent = resend.request(episode, admin.getId(), "  " + REASON + "  ", false);
        assertThat(sent.markedHandled()).isFalse();

        List<Map<String, Object>> emails = emails(user);
        assertThat(emails).hasSize(1);
        assertThat(emails.get(0).get("channel")).isEqualTo("EMAIL");
        assertThat(emails.get(0).get("category")).isEqualTo("FINANCIAL");
        assertThat(emails.get(0).get("notification_key")).isEqualTo("IMPORT_RESEND_REQUEST_" + sent.requestId() + ":EMAIL");
        assertThat((String) emails.get(0).get("params")).contains("\"firstName\": \"Asha\"")
                .contains("\"failedOn\": \"" + LocalDate.now(ZoneId.of("Asia/Kolkata")) + "\"");

        Map<String, Object> row = jdbc.queryForMap("SELECT episode_id, requested_by, reason FROM import_resend_requests "
                + "WHERE user_id = ?", user.getId());
        assertThat(row.get("episode_id")).isEqualTo(episode);
        assertThat(row.get("requested_by")).isEqualTo(admin.getId());
        assertThat(row.get("reason")).isEqualTo(REASON);

        Map<String, Object> audit = jdbc.queryForMap("SELECT user_id, entity_id, metadata->>'subjectUserId' AS subject, "
                + "metadata->>'reason' AS reason FROM audit_logs WHERE action = 'IMPORT_RESEND_REQUESTED' AND entity_id = ?",
                episode);
        assertThat(audit.get("user_id")).isEqualTo(admin.getId());
        assertThat(audit.get("subject")).isEqualTo(user.getId().toString());
        assertThat(audit.get("reason")).isEqualTo(REASON);

        // Not marked handled: still on the list, now saying when it was asked.
        StuckCustomer onList = listed(episode);
        assertThat(onList).isNotNull();
        assertThat(onList.lastAskedAt()).isCloseTo(sent.requestedAt(), org.assertj.core.api.Assertions.within(1, ChronoUnit.SECONDS));
    }

    @Test
    void sendingCanAlsoMarkItHandled() {
        User user = user("Ravi Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());

        ResendSent sent = resend.request(episode, admin.getId(), REASON, true);

        assertThat(sent.markedHandled()).isTrue();
        assertThat(listed(episode)).isNull();
        assertThat(jdbc.queryForObject("SELECT close_reason FROM stuck_customer_episodes WHERE id = ?", String.class, episode))
                .isEqualTo("HANDLED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action = 'STUCK_CUSTOMER_HANDLED' "
                + "AND entity_id = ?", Long.class, episode)).isEqualTo(1);
    }

    @Test
    void aSecondRequestWithinSevenDays_isRefused_evenForANewEpisodeOfTheSameFile_andAllowedAfter() {
        User user = user("Meera Synthetic");
        User admin = admin();
        byte[] file = unreadFile();
        UUID first = stuck(user, file);
        ResendSent sent = resend.request(first, admin.getId(), REASON, true);

        // Handled, then stuck again on the same file: a new episode, but the same file was asked about.
        UUID second = stuck(user, file);
        assertThat(second).isNotEqualTo(first);
        ResendPreview preview = resend.preview(second);
        assertThat(preview.blocked()).isEqualTo(Blocked.RECENTLY_ASKED);
        assertThat(preview.lastAskedAt()).isCloseTo(sent.requestedAt(), org.assertj.core.api.Assertions.within(1, ChronoUnit.SECONDS));
        refused(() -> resend.request(second, admin.getId(), REASON, false), HttpStatus.CONFLICT, "last 7 days");
        assertThat(requests(user)).isEqualTo(1);
        assertThat(emails(user)).hasSize(1);

        // Eight days later it may be asked again.
        jdbc.update("UPDATE import_resend_requests SET requested_at = requested_at - INTERVAL '8 days' WHERE user_id = ?",
                user.getId());
        assertThat(resend.preview(second).blocked()).isNull();
        resend.request(second, admin.getId(), REASON, false);
        assertThat(requests(user)).isEqualTo(2);
        assertThat(emails(user)).hasSize(2);
    }

    @Test
    void anotherFileOfTheSameLayout_isTheSameAsk_butAnotherLayoutIsNot() {
        User user = user("Kiran Synthetic");
        User admin = admin();
        UUID first = stuck(user, unreadFile());
        resend.request(first, admin.getId(), REASON, true);

        // Another file: its own hash. Whether it is the same ask depends only on the layout.
        UUID other = stuck(user, unreadFile());
        String otherLayout = jdbc.queryForObject("SELECT layout_fingerprint FROM statement_analysis_sessions "
                + "WHERE user_id = ? ORDER BY created_at DESC, reference DESC LIMIT 1", String.class, user.getId());
        assertThat(otherLayout).isNotNull();

        jdbc.update("UPDATE import_resend_requests SET layout_fingerprint = ? WHERE user_id = ?", otherLayout, user.getId());
        assertThat(resend.preview(other).blocked()).isEqualTo(Blocked.RECENTLY_ASKED);

        jdbc.update("UPDATE import_resend_requests SET layout_fingerprint = 'FP-1-00000000' WHERE user_id = ?", user.getId());
        assertThat(resend.preview(other).blocked()).isNull();

        // An earlier request with no layout matches only its own file.
        jdbc.update("UPDATE import_resend_requests SET layout_fingerprint = NULL WHERE user_id = ?", user.getId());
        assertThat(resend.preview(other).blocked()).isNull();
    }

    /** A file where no table was located has no layout: the ask is per file only, and works. */
    @Test
    void aFileWithNoLayout_canBeAskedAbout_andBlocksOnlyItself() {
        User user = user("Nisha Synthetic");
        User admin = admin();
        UUID first = stuck(user, unreadFile());
        jdbc.update("UPDATE statement_analysis_sessions SET layout_fingerprint = NULL WHERE user_id = ?", user.getId());

        assertThat(listed(first).layout()).isNull();
        assertThat(resend.preview(first).blocked()).isNull();
        ResendSent sent = resend.request(first, admin.getId(), REASON, false);
        assertThat(jdbc.queryForObject("SELECT layout_fingerprint FROM import_resend_requests WHERE id = ?", String.class,
                sent.requestId())).isNull();
        assertThat(emails(user)).hasSize(1);
        assertThat(resend.preview(first).blocked()).isEqualTo(Blocked.RECENTLY_ASKED);

        // Another file with no layout either: two unknown layouts are not the same layout.
        stuckCustomers.markHandled(first, admin.getId());
        UUID other = stuck(user, unreadFile());
        jdbc.update("UPDATE statement_analysis_sessions SET layout_fingerprint = NULL WHERE user_id = ?", user.getId());
        assertThat(resend.preview(other).blocked()).isNull();
    }

    @Test
    void aCustomerWhoTurnedStatementEmailsOff_isNotEmailed() {
        User user = user("Divya Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled) "
                + "VALUES (gen_random_uuid(), ?, 'FINANCIAL', 'EMAIL', false)", user.getId());

        assertThat(resend.preview(episode).blocked()).isEqualTo(Blocked.EMAILS_OFF);
        refused(() -> resend.request(episode, admin.getId(), REASON, true), HttpStatus.CONFLICT, "turned off statement emails");
        assertThat(requests(user)).isZero();
        assertThat(emails(user)).isEmpty();
        assertThat(listed(episode)).isNotNull();
    }

    @Test
    void aCustomerWhoNeverVerifiedTheirEmail_isNotEmailed_untilTheyDo() {
        User user = user("Farah Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());
        jdbc.update("UPDATE users SET email_verified = false WHERE id = ?", user.getId());

        assertThat(resend.preview(episode).blocked()).isEqualTo(Blocked.EMAIL_UNVERIFIED);
        refused(() -> resend.request(episode, admin.getId(), REASON, true), HttpStatus.CONFLICT,
                "hasn't verified their email address");
        assertThat(requests(user)).isZero();
        assertThat(emails(user)).isEmpty();
        assertThat(listed(episode)).isNotNull();

        jdbc.update("UPDATE users SET email_verified = true WHERE id = ?", user.getId());
        assertThat(resend.preview(episode).blocked()).isNull();
        resend.request(episode, admin.getId(), REASON, false);
        assertThat(requests(user)).isEqualTo(1);
        assertThat(emails(user)).hasSize(1);
    }

    @Test
    void aSuspendedOrInternalAccount_isNotEmailed() {
        User admin = admin();
        User suspended = user("Suspended Synthetic");
        UUID suspendedEpisode = stuck(suspended, unreadFile());
        jdbc.update("UPDATE users SET status = 'SUSPENDED' WHERE id = ?", suspended.getId());
        assertThat(resend.preview(suspendedEpisode).blocked()).isEqualTo(Blocked.NOT_REACHABLE);
        refused(() -> resend.request(suspendedEpisode, admin.getId(), REASON, false), HttpStatus.CONFLICT,
                "isn't an active customer");

        User internal = user("Internal Synthetic");
        UUID internalEpisode = stuck(internal, unreadFile());
        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", internal.getId());
        assertThat(resend.preview(internalEpisode).blocked()).isEqualTo(Blocked.NOT_REACHABLE);
        refused(() -> resend.request(internalEpisode, admin.getId(), REASON, false), HttpStatus.CONFLICT, null);

        assertThat(requests(suspended) + requests(internal)).isZero();
        assertThat(emails(suspended)).isEmpty();
        assertThat(emails(internal)).isEmpty();
    }

    @Test
    void aReasonOutside15To500Characters_isRefused_andNothingIsWritten() {
        User user = user("Neha Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());

        refused(() -> resend.request(episode, admin.getId(), "too short", false), HttpStatus.BAD_REQUEST, "15 to 500");
        refused(() -> resend.request(episode, admin.getId(), "x".repeat(501), false), HttpStatus.BAD_REQUEST, "15 to 500");
        refused(() -> resend.request(episode, admin.getId(), null, false), HttpStatus.BAD_REQUEST, "15 to 500");
        assertThat(requests(user)).isZero();
        assertThat(emails(user)).isEmpty();
    }

    @Test
    void anEmailTheOutboxDidNotQueue_writesNothing_andSaysSo() {
        User user = user("Kiran Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());
        // NotificationService never throws: an empty list is its "not queued".
        doReturn(List.of()).when(notifications).request(any());

        refused(() -> resend.request(episode, admin.getId(), REASON, true), HttpStatus.SERVICE_UNAVAILABLE,
                "Nothing was sent");

        assertThat(requests(user)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action = 'IMPORT_RESEND_REQUESTED' "
                + "AND entity_id = ?", Long.class, episode)).isZero();
        StuckCustomer onList = listed(episode);
        assertThat(onList).isNotNull();
        assertThat(onList.lastAskedAt()).isNull();
        assertThat(resend.preview(episode).blocked()).isNull();
    }

    @Test
    void anEpisodeNoLongerOnTheList_isNotFound() {
        User admin = admin();
        User handled = user("Handled Synthetic");
        UUID handledEpisode = stuck(handled, unreadFile());
        stuckCustomers.markHandled(handledEpisode, admin.getId());
        refused(() -> resend.preview(handledEpisode), HttpStatus.NOT_FOUND, null);
        refused(() -> resend.request(handledEpisode, admin.getId(), REASON, false), HttpStatus.NOT_FOUND, null);

        User importedSince = user("Imported Synthetic");
        UUID importedEpisode = stuck(importedSince, unreadFile());
        imported(importedSince);
        refused(() -> resend.request(importedEpisode, admin.getId(), REASON, false), HttpStatus.NOT_FOUND, null);

        refused(() -> resend.preview(UUID.randomUUID()), HttpStatus.NOT_FOUND, null);
        assertThat(requests(handled) + requests(importedSince)).isZero();
    }

    @Test
    void twoAdminsAtOnce_sendOneEmail() throws Exception {
        User user = user("Arjun Synthetic");
        User first = admin();
        User second = admin();
        UUID episode = stuck(user, unreadFile());

        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            List<Future<String>> results = new ArrayList<>();
            for (User admin : List.of(first, second)) {
                Callable<String> call = () -> {
                    go.await();
                    try {
                        resend.request(episode, admin.getId(), REASON, false);
                        return "sent";
                    } catch (ApiException e) {
                        return String.valueOf(e.getStatus());
                    }
                };
                results.add(pool.submit(call));
            }
            go.countDown();
            List<String> outcomes = new ArrayList<>();
            for (Future<String> f : results) outcomes.add(f.get());
            assertThat(outcomes).containsExactlyInAnyOrder("sent", HttpStatus.CONFLICT.toString());
        } finally {
            pool.shutdownNow();
        }
        assertThat(requests(user)).isEqualTo(1);
        assertThat(emails(user)).hasSize(1);
    }

    @Test
    void accountDeletion_removesTheRequests() {
        User user = user("Forget Synthetic");
        User admin = admin();
        UUID episode = stuck(user, unreadFile());
        resend.request(episode, admin.getId(), REASON, false);
        assertThat(requests(user)).isEqualTo(1);

        stuckCustomers.forgetUser(user.getId());

        assertThat(requests(user)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stuck_customer_episodes WHERE user_id = ?", Long.class,
                user.getId())).isZero();
    }

    private User adminWithOnly(String permission) {
        Permission p = permissionRepository.findAll().stream()
                .filter(x -> x.getName().equals(permission)).findFirst().orElseThrow();
        Role role = new Role();
        role.setName("RESEND_IT_" + UUID.randomUUID().toString().substring(0, 8));
        role.setDescription("Role for the resend request IT");
        role.getPermissions().add(p);
        roleRepository.save(role);
        User user = admin();
        user.setRole(role.getName());
        return userRepository.save(user);
    }

    private ResponseEntity<String> http(User caller, HttpMethod method, String path, String body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setBearerAuth(TestSessions.accessTokenFor(jwtService, refreshTokens, caller));
        headers.setContentType(MediaType.APPLICATION_JSON);
        return restTemplate.exchange("/api/v1/admin/stuck-customers" + path, method, new HttpEntity<>(body, headers),
                String.class);
    }

    @Test
    void overHttp_theTriageAdminPreviewsAndSends_theNameNeverReachesThePage_andTheReadIsLogged() throws Exception {
        User user = user("Meera Synthetic");
        User admin = adminWithOnly("IMPORT_TRIAGE_MANAGE");
        UUID episode = stuck(user, unreadFile());

        ResponseEntity<String> preview = http(admin, HttpMethod.GET, "/" + episode + "/resend-request", null);
        assertThat(preview.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode data = mapper.readTree(preview.getBody()).get("data");
        assertThat(data.get("email").get("greeting").asText()).isEqualTo("Hi [first name],");
        assertThat(data.get("email").get("steps")).hasSize(4);
        assertThat(data.get("blocked").isNull()).isTrue();
        assertThat(preview.getBody()).doesNotContain("Meera").doesNotContain(user.getEmail())
                .doesNotContain(user.getId().toString());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action = 'ADMIN_USER_DATA_VIEWED' "
                + "AND user_id = ? AND entity_id = ?", Long.class, admin.getId(), user.getId())).isEqualTo(1);

        ResponseEntity<String> sent = http(admin, HttpMethod.POST, "/" + episode + "/resend-request",
                mapper.writeValueAsString(Map.of("reason", REASON, "markHandled", false)));
        assertThat(sent.getStatusCode()).isEqualTo(HttpStatus.OK);
        JsonNode sentData = mapper.readTree(sent.getBody()).get("data");
        assertThat(sentData.get("requestId").asText()).isNotBlank();
        assertThat(sentData.get("markedHandled").asBoolean()).isFalse();
        assertThat(emails(user)).hasSize(1);

        ResponseEntity<String> list = http(admin, HttpMethod.GET, "", null);
        JsonNode row = null;
        for (JsonNode r : mapper.readTree(list.getBody()).get("data")) {
            if (r.get("id").asText().equals(episode.toString())) row = r;
        }
        assertThat(row).isNotNull();
        assertThat(row.get("lastAskedAt").isNull()).isFalse();

        ResponseEntity<String> again = http(admin, HttpMethod.POST, "/" + episode + "/resend-request",
                mapper.writeValueAsString(Map.of("reason", REASON, "markHandled", false)));
        assertThat(again.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(again.getBody()).contains("already asked to resend this statement, or another of the same layout, in the last 7 days");
        assertThat(emails(user)).hasSize(1);
    }

    @Test
    void overHttp_anAdminWithoutTriage_canNeitherPreviewNorSend() throws Exception {
        User user = user("Isha Synthetic");
        User admin = adminWithOnly("PLATFORM_DIAGNOSTICS_VIEW");
        UUID episode = stuck(user, unreadFile());

        assertThat(http(admin, HttpMethod.GET, "/" + episode + "/resend-request", null).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(http(admin, HttpMethod.POST, "/" + episode + "/resend-request",
                mapper.writeValueAsString(Map.of("reason", REASON, "markHandled", true))).getStatusCode())
                .isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(requests(user)).isZero();
        assertThat(emails(user)).isEmpty();
    }
}
