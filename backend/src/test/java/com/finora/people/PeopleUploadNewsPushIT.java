package com.finora.people;

import static org.assertj.core.api.Assertions.assertThat;

import com.finora.AbstractIntegrationTest;
import com.finora.dto.InsightAcknowledgementDto;
import com.finora.entity.Account;
import com.finora.entity.Category;
import com.finora.entity.SplitRule;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.CategoryRepository;
import com.finora.repository.SplitRuleRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import com.finora.service.InsightAcknowledgementService;
import com.finora.util.CounterpartyType;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * People Part 17 PR 1 (Sid, 2026-12-10): about 3 hours after an upload, a push if its Part 15 card is
 * still showing. Times are in 2031 so they are after the launch instant V368 recorded.
 */
class PeopleUploadNewsPushIT extends AbstractIntegrationTest {

    private static final ZoneId IST = ZoneId.of("Asia/Kolkata");
    private static final String FLATMATE = "vpa:flatmate.p17";
    private static final String OWNER = "vpa:owner.p17";
    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);
    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);

    @Autowired private PeopleUploadNewsPush sweep;
    @Autowired private InsightAcknowledgementService acks;
    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private CategoryRepository categoryRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private StatementImportRepository statementImports;
    @Autowired private SplitRuleRepository splitRules;
    @Autowired private JdbcTemplate jdbc;

    private UUID userId;
    private UUID accountId;
    private Category rent;

    private static Instant ist(int month, int day, int hour, int minute) {
        return LocalDateTime.of(2031, month, day, hour, minute).atZone(IST).toInstant();
    }

    /** Confirmed at 10:00 IST on 5 May 2031; the push is due from 13:00. */
    private static final Instant CONFIRMED = ist(5, 5, 10, 0);

    /**
     * The imports here are dated 2031, later than any other test's, and every IT shares one database.
     * Left behind, they fill the top of any newest-first list: AdminSystemControllerIT's recent
     * imports (the 20 newest, all users) lost its own rows to them. Remove this test's rows.
     */
    @AfterEach
    void removeFutureDatedImports() {
        jdbc.update("DELETE FROM transactions WHERE user_id = ?", userId);
        jdbc.update("DELETE FROM statement_imports WHERE user_id = ?", userId);
    }

    @BeforeEach
    void setUp() {
        User u = new User();
        u.setEmail("people-upload-push-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("not-used");
        u.setFullName("Upload Push User");
        u.setPhoneVerified(true);
        UUID saved = userRepository.save(u).getId();
        // An id starting with 0: Postgres orders uuids as unsigned bytes, and a sweep paging from Java's
        // smallest uuid (80000000-...) skipped every such user.
        userId = UUID.fromString("0" + saved.toString().substring(1));
        jdbc.update("UPDATE users SET id = ? WHERE id = ?", userId, saved);
        jdbc.update("INSERT INTO device_tokens (id, user_id, platform, encrypted_token, encryption_key_id, "
                        + "token_fingerprint, created_at, last_seen_at) VALUES (gen_random_uuid(), ?, 'ANDROID', "
                        + "'synthetic-ciphertext', 'v1', ?, now(), now())",
                userId, UUID.randomUUID().toString().replace("-", ""));
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Upload Push Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.valueOf(100000));
        accountId = accountRepository.save(a).getId();
        rent = new Category();
        rent.setUserId(userId);
        rent.setName("Rent");
        rent = categoryRepository.save(rent);
        StatementImport september = upload(SEP_1, CONFIRMED.minus(Duration.ofDays(30)));
        txn(Transaction.Type.EXPENSE, 30000, OWNER, SEP_1, september);
        txn(Transaction.Type.INCOME, 7500, FLATMATE, SEP_1.plusDays(3), september);
        splitRules.save(new SplitRule(userId, FLATMATE, rent.getId(), OWNER, null));
    }

    private StatementImport upload(LocalDate from, Instant at) {
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(accountId);
        s.setFileName("statement.csv");
        s.setObjectKey("statements/" + UUID.randomUUID());
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(from.plusMonths(1).minusDays(1));
        s.setImportedAt(at);
        return statementImports.save(s);
    }

    private void txn(Transaction.Type type, int amount, String key, LocalDate day, StatementImport from) {
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(type);
        t.setAmount(BigDecimal.valueOf(amount));
        t.setTxnDate(day);
        t.setDescription("UPI " + key);
        t.setCounterpartyKey(key);
        t.setCounterpartyType(CounterpartyType.PERSON);
        t.setCategoryId(rent.getId());
        t.setCategoryManuallySet(true);
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setStatementImportId(from.getId());
        transactionRepository.save(t);
    }

    /** October's statement, with the rent and the flatmate's share: the card shows one share that came in. */
    private StatementImport october(Instant at) {
        StatementImport oct = upload(OCT_1, at);
        txn(Transaction.Type.EXPENSE, 30000, OWNER, OCT_1, oct);
        txn(Transaction.Type.INCOME, 7500, FLATMATE, OCT_1.plusDays(3), oct);
        return oct;
    }

    private List<String> pushKeys() {
        return jdbc.queryForList("SELECT notification_key FROM notifications WHERE user_id = ? AND type = 'PEOPLE_UPLOAD_NEWS'",
                String.class, userId);
    }

    @Test
    void sendsOnceTheCardHasBeenShowingThreeHours() {
        StatementImport oct = october(CONFIRMED);

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).containsExactly("PEOPLE_UPLOAD_NEWS_" + oct.getId() + ":PUSH");
    }

    @Test
    void waitsUntilThreeHoursHavePassed() {
        october(CONFIRMED);

        sweep.runDue(ist(5, 5, 12, 59));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void givesUpAfterTwoDays() {
        october(CONFIRMED);

        sweep.runDue(ist(5, 7, 10, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void noPushOnceGotItWasTapped() {
        StatementImport oct = october(CONFIRMED);
        acks.acknowledge(userId, new InsightAcknowledgementDto("UPLOAD_NEWS", oct.getId().toString()));

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void switchOffSendsNothing() {
        october(CONFIRMED);
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled)"
                + " VALUES (gen_random_uuid(), ?, 'PEOPLE', 'PUSH', false)", userId);

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void allPushesOffMeansNoPeoplePush() {
        october(CONFIRMED);
        jdbc.update("INSERT INTO notification_preferences (id, user_id, category, channel, enabled)"
                + " VALUES (gen_random_uuid(), ?, 'FINANCIAL', 'PUSH', false)", userId);

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void nightWaitsForMorning() {
        StatementImport late = october(ist(5, 5, 19, 0));

        sweep.runDue(ist(5, 5, 23, 0));
        assertThat(pushKeys()).isEmpty();

        sweep.runDue(ist(5, 6, 9, 0));
        assertThat(pushKeys()).containsExactly("PEOPLE_UPLOAD_NEWS_" + late.getId() + ":PUSH");
    }

    @Test
    void ninePmIsAlreadyNight() {
        october(ist(5, 5, 17, 0));

        sweep.runDue(ist(5, 5, 21, 0));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void secondRunSendsNothing() {
        october(CONFIRMED);

        sweep.runDue(ist(5, 5, 13, 1));
        sweep.runDue(ist(5, 5, 13, 16));

        assertThat(pushKeys()).hasSize(1);
    }

    @Test
    void uploadBeforeStartIsIgnored() {
        // Daytime in 2020, years before the launch instant V368 recorded.
        Instant before = LocalDateTime.of(2020, 5, 5, 10, 0).atZone(IST).toInstant();
        october(before);

        sweep.runDue(before.plus(Duration.ofHours(3)).plus(Duration.ofMinutes(1)));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void deletedNewestUploadSendsNothing() {
        StatementImport oct = october(CONFIRMED);
        jdbc.update("UPDATE statement_imports SET deleted_at = now() WHERE id = ?", oct.getId());

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void anEmptyCardSendsNothing() {
        // An October statement with nothing to do with people: no card.
        StatementImport oct = upload(OCT_1, CONFIRMED);
        Transaction t = new Transaction();
        t.setUserId(userId);
        t.setAccountId(accountId);
        t.setTxnType(Transaction.Type.EXPENSE);
        t.setAmount(BigDecimal.valueOf(450));
        t.setTxnDate(OCT_1.plusDays(5));
        t.setDescription("Grocery store");
        t.setSource(Transaction.Source.CSV_IMPORT);
        t.setStatementImportId(oct.getId());
        transactionRepository.save(t);
        jdbc.update("DELETE FROM split_rules WHERE user_id = ?", userId);

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }

    @Test
    void aPhoneWithoutPushCannotGetOne() {
        october(CONFIRMED);
        jdbc.update("DELETE FROM device_tokens WHERE user_id = ?", userId);

        sweep.runDue(ist(5, 5, 13, 1));

        assertThat(pushKeys()).isEmpty();
    }
}
