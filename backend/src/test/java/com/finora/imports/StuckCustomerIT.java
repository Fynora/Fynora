package com.finora.imports;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.imports.StuckCustomerService.StuckCustomer;
import com.finora.repository.AccountRepository;
import com.finora.repository.UserRepository;
import com.finora.service.SubscriptionService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * A customer stuck on an upload, against Postgres and the real failed-upload path: three failed
 * reads of one file within ten minutes, nothing imported since. Every value is synthetic; each
 * test's file carries a random column, so no other test's uploads share its hash.
 *
 * <p>Other tests' episodes may be open in the shared database, so the list is always filtered to
 * this test's own episodes.
 */
class StuckCustomerIT extends AbstractIntegrationTest {

    @Autowired private ImportService importService;
    @Autowired private StuckCustomerService stuckCustomers;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private SubscriptionService subscriptionService;
    @Autowired private JdbcTemplate jdbc;
    @MockitoBean private LayoutReviewAlertService layoutAlerts;
    @MockitoBean private StuckCustomerAlertService alerts;

    private User user() {
        User user = new User();
        user.setEmail("stuck-customer-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Stuck Customer IT");
        user.setPhoneVerified(true);
        User saved = userRepository.save(user);
        subscriptionService.provisionFreeSubscription(saved.getId());
        return saved;
    }

    private User admin() {
        User user = new User();
        user.setEmail("stuck-customer-admin-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("Stuck Customer IT Admin");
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

    private String latestReference(User user) {
        return jdbc.queryForObject("SELECT reference FROM statement_analysis_sessions WHERE user_id = ? "
                + "ORDER BY created_at DESC, reference DESC LIMIT 1", String.class, user.getId());
    }

    /** A confirmed import of some other statement, timed by the application's clock like a real one. */
    private void imported(User user) {
        Account account = new Account();
        account.setUserId(user.getId());
        account.setName("Stuck Customer IT Savings");
        account.setAccountType(Account.Type.SAVINGS);
        account.setBalance(BigDecimal.ZERO);
        UUID accountId = accountRepository.save(account).getId();
        jdbc.update("INSERT INTO statement_imports (user_id, account_id, file_name, file_content, created_at) "
                        + "VALUES (?, ?, ?, ?, ?)", user.getId(), accountId, "statement.csv",
                "Date,Description,Amount\n".getBytes(StandardCharsets.UTF_8), Instant.now().atOffset(ZoneOffset.UTC));
    }

    private List<UUID> episodeIds(User user) {
        return jdbc.queryForList("SELECT id FROM stuck_customer_episodes WHERE user_id = ? ORDER BY detected_at",
                UUID.class, user.getId());
    }

    private List<StuckCustomer> listed(User user) {
        List<UUID> mine = episodeIds(user);
        return stuckCustomers.open().stream().filter(s -> mine.contains(s.id())).toList();
    }

    @Test
    void theThirdFailureOfOneFile_opensOneEpisode_andAlertsOnce() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        assertThat(episodeIds(user)).isEmpty();
        verify(alerts, never()).alertCustomerStuck(any());

        fail(user, file);
        String third = latestReference(user);
        assertThat(episodeIds(user)).hasSize(1);
        ArgumentCaptor<StuckCustomerService.Opened> opened = ArgumentCaptor.forClass(StuckCustomerService.Opened.class);
        verify(alerts, times(1)).alertCustomerStuck(opened.capture());
        assertThat(opened.getValue().attempts()).isEqualTo(3);
        assertThat(opened.getValue().references()).hasSize(3).last().isEqualTo(third);
        assertThat(opened.getValue().newAccount()).isTrue();
        assertThat(opened.getValue().lastFailureCode()).isNotBlank();
        assertThat(opened.getValue().layout()).isNotBlank();
        assertThat(opened.getValue().lastFailedAt()).isAfterOrEqualTo(opened.getValue().firstFailedAt());

        // A fourth failure is the same episode: no second alert, and the list counts it.
        fail(user, file);
        String fourth = latestReference(user);
        assertThat(episodeIds(user)).hasSize(1);
        verify(alerts, times(1)).alertCustomerStuck(any());
        List<StuckCustomer> listed = listed(user);
        assertThat(listed).hasSize(1);
        assertThat(listed.get(0).attempts()).isEqualTo(4);
        assertThat(listed.get(0).lastReference()).isEqualTo(fourth);
        assertThat(listed.get(0).newAccount()).isTrue();
        assertThat(listed.get(0).firstFailedAt()).isEqualTo(opened.getValue().firstFailedAt());
    }

    @Test
    void anOlderAccount_isNotNew() {
        User user = user();
        jdbc.update("UPDATE users SET created_at = now() - interval '10 days' WHERE id = ?", user.getId());
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        fail(user, file);
        assertThat(listed(user)).singleElement().extracting(StuckCustomer::newAccount).isEqualTo(false);
    }

    @Test
    void differentFiles_andOtherCustomers_doNotAddUp() {
        User user = user();
        User other = user();
        byte[] fileA = unreadFile();
        byte[] fileB = unreadFile();
        fail(user, fileA);
        fail(user, fileA);
        fail(user, fileB);
        fail(user, fileB);
        fail(other, fileA);
        assertThat(episodeIds(user)).isEmpty();
        assertThat(episodeIds(other)).isEmpty();
        verify(alerts, never()).alertCustomerStuck(any());
    }

    @Test
    void failuresMoreThanTenMinutesApart_doNotMakeACustomerStuck() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        // Both earlier failures a little more than ten minutes before the next one.
        jdbc.update("UPDATE statement_analysis_sessions SET created_at = created_at - interval '10 minutes 5 seconds' "
                + "WHERE user_id = ?", user.getId());
        fail(user, file);
        assertThat(episodeIds(user)).isEmpty();

        // Two more now: three within the window.
        fail(user, file);
        assertThat(episodeIds(user)).isEmpty();
        fail(user, file);
        assertThat(episodeIds(user)).hasSize(1);
        assertThat(listed(user)).singleElement().extracting(StuckCustomer::attempts).isEqualTo(3L);
    }

    @Test
    void aCustomerWhoImportedSomethingBetweenTheFailures_isNotStuck() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        imported(user);
        fail(user, file);
        fail(user, file);
        assertThat(episodeIds(user)).isEmpty();
        verify(alerts, never()).alertCustomerStuck(any());
    }

    @Test
    void anImportAfterwards_takesTheCustomerOffTheList_andALaterEpisodeAlertsAgain() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        fail(user, file);
        assertThat(listed(user)).hasSize(1);

        imported(user);
        assertThat(listed(user)).isEmpty();

        // Stuck on the same file again later: the old episode closes as IMPORTED and a new one opens.
        clearInvocations(alerts);
        fail(user, file);
        fail(user, file);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM stuck_customer_episodes WHERE user_id = ? "
                + "AND closed_at IS NULL", Long.class, user.getId())).isEqualTo(1);
        fail(user, file);
        assertThat(jdbc.queryForList("SELECT close_reason FROM stuck_customer_episodes WHERE user_id = ? "
                + "ORDER BY detected_at", String.class, user.getId())).containsExactly("IMPORTED", null);
        verify(alerts, times(1)).alertCustomerStuck(any());
        assertThat(listed(user)).singleElement().extracting(StuckCustomer::attempts).isEqualTo(3L);
    }

    @Test
    void handled_leavesTheList_isAudited_andOnlyThreeNewFailuresBringItBack() {
        User user = user();
        User admin = admin();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        fail(user, file);
        UUID episode = episodeIds(user).get(0);

        assertThat(stuckCustomers.markHandled(episode, admin.getId())).isTrue();
        assertThat(listed(user)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM audit_logs WHERE action = 'STUCK_CUSTOMER_HANDLED' "
                + "AND entity_id = ? AND user_id = ?", Long.class, episode, admin.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT closed_by FROM stuck_customer_episodes WHERE id = ?", UUID.class, episode))
                .isEqualTo(admin.getId());
        // Twice is refused: it is no longer open.
        assertThat(stuckCustomers.markHandled(episode, admin.getId())).isFalse();
        assertThat(stuckCustomers.markHandled(UUID.randomUUID(), admin.getId())).isFalse();

        // The customer keeps trying: the failures before "handled" belong to that episode.
        clearInvocations(alerts);
        fail(user, file);
        fail(user, file);
        assertThat(episodeIds(user)).hasSize(1);
        fail(user, file);
        assertThat(episodeIds(user)).hasSize(2);
        verify(alerts, times(1)).alertCustomerStuck(any());
        assertThat(listed(user)).singleElement().extracting(StuckCustomer::attempts).isEqualTo(3L);
    }

    private int failedReads(User user) {
        Integer n = jdbc.queryForObject("SELECT count(*) FROM statement_analysis_sessions WHERE user_id = ? "
                + "AND source = 'CUSTOMER_IMPORT' AND outcome = 'FAILED'", Integer.class, user.getId());
        return n == null ? 0 : n;
    }

    @Test
    void aTesterOrStaffAccount_retryingOneFile_isNoCustomerStuck() {
        User tester = user();
        tester.setInternalAccount(true);
        userRepository.save(tester);
        User staff = user();
        staff.setAccountScope(User.SCOPE_ADMIN);
        userRepository.save(staff);
        byte[] file = unreadFile();

        for (User account : List.of(tester, staff)) {
            fail(account, file);
            fail(account, file);
            fail(account, file);
            // The failed reads were recorded: it is the customer rule that keeps them off.
            assertThat(failedReads(account)).isEqualTo(3);
            assertThat(episodeIds(account)).isEmpty();
        }
        verify(alerts, never()).alertCustomerStuck(any());
    }

    @Test
    void aCustomerMarkedInternal_orAskingForDeletion_leavesTheListAtOnce() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        fail(user, file);
        assertThat(listed(user)).hasSize(1);

        jdbc.update("UPDATE users SET internal_account = true WHERE id = ?", user.getId());
        assertThat(listed(user)).isEmpty();
        jdbc.update("UPDATE users SET internal_account = false WHERE id = ?", user.getId());
        assertThat(listed(user)).hasSize(1);

        jdbc.update("UPDATE users SET status = ? WHERE id = ?", User.STATUS_PENDING_DELETION, user.getId());
        assertThat(listed(user)).isEmpty();
    }

    @Test
    void forgetUser_removesTheEpisodes() {
        User user = user();
        byte[] file = unreadFile();
        fail(user, file);
        fail(user, file);
        fail(user, file);
        assertThat(episodeIds(user)).hasSize(1);

        assertThat(stuckCustomers.forgetUser(user.getId())).isEqualTo(1);
        assertThat(episodeIds(user)).isEmpty();
    }

    @Test
    void theList_carriesNoUserIdHashOrFileName() {
        assertThat(java.util.Arrays.stream(StuckCustomer.class.getRecordComponents()).map(c -> c.getName()))
                .containsExactly("id", "firstFailedAt", "lastFailedAt", "attempts", "lastReference",
                        "lastFailureCode", "layout", "newAccount", "detectedAt",
                        // When the customer was last asked to resend (V352): a time, nothing about who.
                        "lastAskedAt");
    }
}
