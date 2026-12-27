package com.finora.imports.migration;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Account;
import com.finora.entity.StatementImport;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import com.finora.repository.AccountRepository;
import com.finora.repository.StatementImportRepository;
import com.finora.repository.TransactionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V397 marks the statements already imported as only their latest month, and no others. Flyway has
 * already applied the file to the empty test database, so its UPDATE runs here again over rows put
 * back to how they stood before it. Every value is synthetic.
 */
class V397StatementLatestMonthOnlyIT extends AbstractIntegrationTest {

    private static final LocalDate JUNE_1 = LocalDate.of(2026, 6, 1);
    private static final LocalDate JUNE_30 = LocalDate.of(2026, 6, 30);
    private static final Instant STAMPED = Instant.parse("2026-12-01T10:00:00Z");

    @Autowired private UserRepository userRepository;
    @Autowired private AccountRepository accountRepository;
    @Autowired private StatementImportRepository statementImportRepository;
    @Autowired private TransactionRepository transactionRepository;
    @Autowired private JdbcTemplate jdbc;

    private final String hash = UUID.randomUUID().toString().replace("-", "");

    private UUID user() {
        User user = new User();
        user.setEmail("v397-it-" + UUID.randomUUID() + "@example.com");
        user.setPasswordHash("irrelevant-for-this-test");
        user.setFullName("V397 IT User");
        user.setPhoneVerified(true);
        return userRepository.save(user).getId();
    }

    private UUID statement(UUID userId, LocalDate from, LocalDate to, Instant importedAt, LocalDate... rowDates) {
        Account a = new Account();
        a.setUserId(userId);
        a.setName("Savings");
        a.setAccountType(Account.Type.SAVINGS);
        a.setBalance(BigDecimal.ZERO);
        a = accountRepository.save(a);
        StatementImport s = new StatementImport();
        s.setUserId(userId);
        s.setAccountId(a.getId());
        s.setFileName("statement.csv");
        s.setFileContent(new byte[]{1});
        s.setContentHash(hash);
        s.setStatementPeriodStart(from);
        s.setStatementPeriodEnd(to);
        s.setImportedAt(importedAt);
        UUID id = statementImportRepository.save(s).getId();
        for (LocalDate date : rowDates) {
            Transaction t = new Transaction();
            t.setUserId(userId);
            t.setAccountId(a.getId());
            t.setStatementImportId(id);
            t.setTxnDate(date);
            t.setAmount(BigDecimal.TEN);
            t.setTxnType(Transaction.Type.EXPENSE);
            t.setDescription("SAMPLE SHOP");
            t.setSource(Transaction.Source.CSV_IMPORT);
            transactionRepository.save(t);
        }
        return id;
    }

    private void uploadRecord(UUID userId, Instant latestMonthImportedAt) {
        jdbc.update("""
                INSERT INTO statement_analysis_sessions (id, reference, user_id, source, outcome, content_hash,
                                                         latest_month_imported_at)
                VALUES (?, ?, ?, 'CUSTOMER_IMPORT', 'PARSED', ?, ?)
                """, UUID.randomUUID(), "T-" + UUID.randomUUID().toString().substring(0, 12), userId, hash,
                latestMonthImportedAt == null ? null : Timestamp.from(latestMonthImportedAt));
    }

    private boolean markedAfterMigration(UUID statementId) throws Exception {
        String sql = new ClassPathResource("db/migration/V397__statement_latest_month_only.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        jdbc.update(sql.substring(sql.indexOf("UPDATE statement_imports")));
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT latest_month_only FROM statement_imports WHERE id = ?", Boolean.class, statementId));
    }

    @Test
    void aLatestMonthImport_isMarked() throws Exception {
        UUID userId = user();
        UUID id = statement(userId, JUNE_1, JUNE_30, STAMPED.minusSeconds(2), JUNE_1, JUNE_30);
        uploadRecord(userId, STAMPED);

        assertThat(markedAfterMigration(id)).isTrue();
    }

    @Test
    void anOrdinaryImportOfOneMonth_isNotMarked() throws Exception {
        UUID userId = user();
        UUID id = statement(userId, JUNE_1, JUNE_30, STAMPED.minusSeconds(2), JUNE_1);
        uploadRecord(userId, null);

        assertThat(markedAfterMigration(id)).isFalse();
    }

    @Test
    void theSameFileImportedInFullAtAnotherTime_isNotMarked() throws Exception {
        UUID userId = user();
        UUID later = statement(userId, JUNE_1, JUNE_30, STAMPED.plus(1, ChronoUnit.HOURS), JUNE_1);
        UUID earlier = statement(userId, JUNE_1, JUNE_30, STAMPED.minus(1, ChronoUnit.HOURS), JUNE_1);
        UUID wholePeriod = statement(userId, LocalDate.of(2026, 4, 1), JUNE_30, STAMPED.minusSeconds(2), JUNE_1);
        uploadRecord(userId, STAMPED);

        assertThat(markedAfterMigration(later)).isFalse();
        assertThat(markedAfterMigration(earlier)).isFalse();
        assertThat(markedAfterMigration(wholePeriod)).isFalse();
    }

    @Test
    void oneThatHasSinceGainedAnotherMonth_isNotMarked() throws Exception {
        UUID userId = user();
        UUID id = statement(userId, JUNE_1, JUNE_30, STAMPED.minusSeconds(2), JUNE_1, LocalDate.of(2026, 5, 31));
        uploadRecord(userId, STAMPED);

        assertThat(markedAfterMigration(id)).isFalse();
    }

    @Test
    void anotherPersonsCopyOfTheSameFile_isNotMarked() throws Exception {
        UUID id = statement(user(), JUNE_1, JUNE_30, STAMPED.minusSeconds(2), JUNE_1);
        uploadRecord(user(), STAMPED);

        assertThat(markedAfterMigration(id)).isFalse();
    }
}
