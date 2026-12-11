package com.finora.people;

import static org.assertj.core.api.Assertions.assertThat;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.LoanEntry;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.CounterpartyType;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * People Part 17 PR 2: the hourly daytime job sends one reminder a day. Money is lent relative to the real
 * today (so each reminder's day falls after the launch day V368 recorded), and the job runs in 2031, when
 * every reminder here is due. Invented people and amounts.
 */
class PeopleRemindersPushIT extends AbstractIntegrationTest {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final String ASHA = "vpa:asha.verma.p17r";
    private static final String RAVI = "vpa:ravi.menon.p17r";
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @Autowired private PeopleRemindersPush job;
    @Autowired private PeopleService people;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;

    private static Instant ist(int day, int hour, int minute) {
        return LocalDateTime.of(2031, 5, day, hour, minute).atZone(IST).toInstant();
    }

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("people-reminders-push-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Reminders Push User");
        u.setPhoneVerified(true);
        UUID saved = userRepository.save(u).getId();
        // An id starting with 0: Postgres orders uuids as unsigned bytes (see PeopleUploadNewsPushIT).
        userId = UUID.fromString("0" + saved.toString().substring(1));
        jdbc.update("UPDATE users SET id = ? WHERE id = ?", userId, saved);
        jdbc.update("INSERT INTO device_tokens (id, user_id, platform, encrypted_token, encryption_key_id, "
                        + "token_fingerprint, created_at, last_seen_at) VALUES (gen_random_uuid(), ?, 'ANDROID', "
                        + "'synthetic-ciphertext', 'v1', ?, now(), now())",
                userId, UUID.randomUUID().toString().replace("-", ""));
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Reminders Push Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        lent(ASHA, 1000, today.plusDays(1));
        lent(RAVI, 700, null);
    }

    private void lent(String key, int amount, LocalDate due) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(today.minusDays(5));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        t = transactionRepository.save(t);
        PeopleDtos.EntryDto e = people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), LoanEntry.Direction.LENT));
        if (due != null) people.setEntryDueDate(userId, e.id(), due);
    }

    private List<String> sentTypes() {
        return jdbc.queryForList("SELECT type FROM notifications WHERE user_id = ? ORDER BY created_at, type",
                String.class, userId);
    }

    @Test
    void sendsAtTenOClock() {
        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).containsExactly("PEOPLE_DUE_PASSED");
        assertThat(jdbc.queryForObject("SELECT params->>'personKey' FROM notifications WHERE user_id = ?",
                String.class, userId)).isEqualTo(ASHA);
    }

    @Test
    void nothingAt0959OrAt2000() {
        job.runDue(ist(5, 9, 59));
        job.runDue(ist(5, 20, 0));

        assertThat(sentTypes()).isEmpty();
    }

    @Test
    void secondRunSameDaySendsNothing() {
        job.runDue(ist(5, 10, 0));
        job.runDue(ist(5, 11, 0));

        assertThat(sentTypes()).containsExactly("PEOPLE_DUE_PASSED");
    }

    @Test
    void nextDaySendsTheNextReminder() {
        job.runDue(ist(5, 10, 0));
        job.runDue(ist(6, 10, 0));
        job.runDue(ist(7, 10, 0));

        assertThat(sentTypes()).containsExactly("PEOPLE_DUE_PASSED", "PEOPLE_OWED_A_WHILE");
    }

    @Test
    void afterUploadPushTakesTheDay() {
        jdbc.update("INSERT INTO people_push_days (user_id, day, notification_key) VALUES (?, ?, 'PEOPLE_UPLOAD_NEWS_x')",
                userId, LocalDate.of(2031, 5, 5));

        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).isEmpty();
    }

    @Test
    void switchOffSendsNothing() {
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled)"
                + " VALUES (gen_random_uuid(), ?, 'PEOPLE', 'PUSH', false)", userId);

        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM people_push_days WHERE user_id = ?", Integer.class, userId)).isZero();
    }

    @Test
    void noDeviceSendsNothing() {
        jdbc.update("UPDATE device_tokens SET revoked_at = now() WHERE user_id = ?", userId);

        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).isEmpty();
    }

    @Test
    void suspendedSendsNothing() {
        jdbc.update("UPDATE users SET status = ? WHERE id = ?", User.STATUS_SUSPENDED, userId);

        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).isEmpty();
    }

    @Test
    void alreadySentKeySkippedForNext() {
        String dueKey = people.reminders(userId, LocalDate.of(2031, 5, 5), today).get(0).outboxKey();
        jdbc.update("INSERT INTO notifications (id, user_id, type, category, channel, priority, notification_key, title,"
                        + " message, next_attempt_at, created_at) VALUES (gen_random_uuid(), ?, 'PEOPLE_DUE_PASSED', 'PEOPLE',"
                        + " 'PUSH', 'NORMAL', ?, 't', 'm', now(), now() - interval '1 day')",
                userId, dueKey + ":PUSH");

        job.runDue(ist(5, 10, 0));

        assertThat(sentTypes()).containsExactly("PEOPLE_DUE_PASSED", "PEOPLE_OWED_A_WHILE");
    }

    @Test
    void twoRunsAtOnceSendOne() {
        CompletableFuture<Integer> a = CompletableFuture.supplyAsync(() -> job.runDue(ist(5, 10, 0)));
        CompletableFuture<Integer> b = CompletableFuture.supplyAsync(() -> job.runDue(ist(5, 10, 0)));
        CompletableFuture.allOf(a, b).join();

        assertThat(sentTypes()).hasSize(1);
    }
}
