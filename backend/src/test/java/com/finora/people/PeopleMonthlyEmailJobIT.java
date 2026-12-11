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
 * People Part 17 PR 3: the job that queues the monthly email, hourly 10:00-20:00 Indian time on days 1-3.
 * It runs in 2031 (May), so "last month" is April 2031; the user's open balance keeps the summary
 * non-empty. Invented people and amounts.
 */
class PeopleMonthlyEmailJobIT extends AbstractIntegrationTest {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final String ASHA = "vpa:asha.verma.p17m";
    private final LocalDate today = LocalDate.now(com.finora.util.UserZone.DEFAULT);

    @Autowired private PeopleMonthlyEmailJob job;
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
        u.setEmail("people-monthly-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Monthly Email User");
        u.setEmailVerified(true);
        UUID saved = userRepository.save(u).getId();
        // An id starting with 0: Postgres orders uuids as unsigned bytes (see PeopleUploadNewsPushIT).
        userId = UUID.fromString("0" + saved.toString().substring(1));
        jdbc.update("UPDATE users SET id = ? WHERE id = ?", userId, saved);
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Monthly Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        lend(ASHA);
        turnOn(true);
    }

    private void lend(String key) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(1000));
        t.setTxnDate(today.minusDays(5));
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setSource(Transaction.Source.MANUAL);
        t = transactionRepository.save(t);
        people.addEntry(userId, new PeopleDtos.EntryRequest(t.getId(), LoanEntry.Direction.LENT));
    }

    private void turnOn(boolean on) {
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled) VALUES (gen_random_uuid(), ?, 'PEOPLE', 'EMAIL', ?)"
                + " ON CONFLICT (user_id, category, channel) DO UPDATE SET enabled = EXCLUDED.enabled", userId, on);
    }

    private List<String> keys() {
        return jdbc.queryForList("SELECT notification_key FROM notifications WHERE user_id = ? ORDER BY created_at",
                String.class, userId);
    }

    @Test
    void queuesOneOnTheFirstAtTen() {
        job.runDue(ist(1, 10, 0));

        assertThat(keys()).containsExactly("PEOPLE_MONTHLY_" + userId + "_2031-04:EMAIL");
        assertThat(jdbc.queryForObject("SELECT params::text FROM notifications WHERE user_id = ?", String.class, userId))
                .isEqualTo("{\"month\": \"2031-04\"}");
        assertThat(jdbc.queryForObject("SELECT type || ' ' || category || ' ' || channel FROM notifications WHERE user_id = ?",
                String.class, userId)).isEqualTo("PEOPLE_MONTHLY PEOPLE EMAIL");
        // The stored copy names nobody and shows no amount: the email is built when it is sent.
        assertThat(jdbc.queryForObject("SELECT title || ' ' || message FROM notifications WHERE user_id = ?", String.class, userId))
                .doesNotContain("asha").doesNotContain("1,000").doesNotContain("1000");
    }

    @Test
    void secondRunSameMonthQueuesNothing() {
        job.runDue(ist(1, 10, 0));
        job.runDue(ist(1, 11, 0));
        job.runDue(ist(2, 12, 0));

        assertThat(keys()).hasSize(1);
    }

    @Test
    void day2CatchesAMissedUser() {
        job.runDue(ist(2, 15, 0));

        assertThat(keys()).hasSize(1);
    }

    @Test
    void nothingOnDay4() {
        job.runDue(ist(4, 12, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void nothingAt0959OrAt2000() {
        job.runDue(ist(1, 9, 59));
        job.runDue(ist(1, 20, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void offByDefault() {
        jdbc.update("DELETE FROM notification_preferences WHERE user_id = ?", userId);

        job.runDue(ist(1, 10, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void turnedOffSendsNothing() {
        turnOn(false);

        job.runDue(ist(1, 10, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void unverifiedEmailNothing() {
        jdbc.update("UPDATE users SET email_verified = false WHERE id = ?", userId);

        job.runDue(ist(1, 10, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void suspendedNothing() {
        jdbc.update("UPDATE users SET status = ? WHERE id = ?", User.STATUS_SUSPENDED, userId);

        job.runDue(ist(1, 10, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void emptySummaryNothing() {
        // Paid back in cash: nothing open, and the cash entry is dated today, not April 2031.
        people.settle(userId, new PeopleDtos.SettleRequest(ASHA, PeopleDtos.SettleHow.CASH));

        job.runDue(ist(1, 10, 0));

        assertThat(keys()).isEmpty();
    }

    @Test
    void twoRunsAtOnceQueueOne() {
        CompletableFuture<Integer> a = CompletableFuture.supplyAsync(() -> job.runDue(ist(1, 10, 0)));
        CompletableFuture<Integer> b = CompletableFuture.supplyAsync(() -> job.runDue(ist(1, 10, 0)));
        CompletableFuture.allOf(a, b).join();

        assertThat(keys()).hasSize(1);
    }

    @Test
    void nothingToSendIsCheckedOnceADay() {
        people.settle(userId, new PeopleDtos.SettleRequest(ASHA, PeopleDtos.SettleHow.CASH));
        job.runDue(ist(1, 10, 0));
        // Something new after the day's check waits for the next day's check, not the next hour's.
        lend("vpa:ravi.menon.p17m");

        job.runDue(ist(1, 11, 0));
        job.runDue(ist(1, 19, 0));
        assertThat(keys()).isEmpty();

        job.runDue(ist(2, 10, 0));
        assertThat(keys()).containsExactly("PEOPLE_MONTHLY_" + userId + "_2031-04:EMAIL");
    }
}
