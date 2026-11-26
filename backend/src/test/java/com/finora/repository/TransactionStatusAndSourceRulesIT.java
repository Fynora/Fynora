package com.finora.repository;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.Transaction;
import com.finora.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V339: the database refuses a transaction whose reconciliation_status or source is not one of
 * Transaction's own values. The application only ever writes those enums by name; these tests go
 * around it, straight to Postgres, because the rules are for the day a path forgets.
 *
 * <p>Each list is checked against the Java enum itself, both ways: every value the enum has is
 * accepted, so an enum value added without a migration fails here before it fails in production.
 */
class TransactionStatusAndSourceRulesIT extends AbstractIntegrationTest {

    @Autowired private UserRepository users;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;

    private UUID newUser() {
        User u = new User();
        u.setEmail("status-rule-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Status Rule IT");
        u.setAccountScope(User.SCOPE_USER);
        return users.save(u).getId();
    }

    private UUID newAccount(UUID userId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO accounts (id, user_id, name, account_type) VALUES (?, ?, ?, 'SAVINGS')",
                id, userId, "Account " + id);
        return id;
    }

    private UUID insert(UUID userId, UUID accountId, String reconciliationStatus, String source) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO transactions (id, user_id, account_id, txn_date, amount, txn_type,
                                          reconciliation_status, source)
                VALUES (?, ?, ?, DATE '2026-01-15', 10.00, 'EXPENSE', ?, ?)""",
                id, userId, accountId, reconciliationStatus, source);
        return id;
    }

    private int count(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM transactions WHERE id = ?", Integer.class, id);
    }

    private static List<String> names(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).toList();
    }

    @Test
    void everyReconciliationStatusTheApplicationHasIsAccepted() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        for (String status : names(Transaction.ReconciliationStatus.values())) {
            assertThat(count(insert(owner, account, status, "MANUAL"))).as("status %s", status).isEqualTo(1);
        }
    }

    @Test
    void everySourceTheApplicationHasIsAccepted() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        for (String source : names(Transaction.Source.values())) {
            assertThat(count(insert(owner, account, "OK", source))).as("source %s", source).isEqualTo(1);
        }
    }

    @Test
    void aRowWrittenWithoutEitherColumnStillGetsTheDefaults() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO transactions (id, user_id, account_id, txn_date, amount, txn_type)
                VALUES (?, ?, ?, DATE '2026-01-15', 10.00, 'INCOME')""", id, owner, account);
        assertThat(jdbc.queryForObject("SELECT reconciliation_status || '/' || source FROM transactions WHERE id = ?",
                String.class, id)).isEqualTo("OK/MANUAL");
    }

    @Test
    void anUnknownReconciliationStatusIsRefused() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        for (String status : List.of("PENDING", "ok", "", "Duplicate", "MATCHED")) {
            assertThatThrownBy(() -> insert(owner, account, status, "MANUAL"))
                    .as("status '%s'", status)
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void anUnknownSourceIsRefused() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        for (String source : List.of("PDF_IMPORT", "manual", "", "SMS", "IMPORT")) {
            assertThatThrownBy(() -> insert(owner, account, "OK", source))
                    .as("source '%s'", source)
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void neitherCanBeEditedToAnUnknownValue() {
        UUID owner = newUser();
        UUID id = insert(owner, newAccount(owner), "OK", "CSV_IMPORT");
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET reconciliation_status = 'HIDDEN' WHERE id = ?", id))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET source = 'BANK' WHERE id = ?", id))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.update("UPDATE transactions SET reconciliation_status = 'SUPERSEDED' WHERE id = ?", id))
                .isEqualTo(1);
    }

    @Test
    void bothRulesAreInForceForExistingRowsToo() {
        // convalidated = false would mean "new rows only": the old rows were never checked.
        List<String> validated = jdbc.queryForList("""
                SELECT conname FROM pg_constraint
                 WHERE contype = 'c' AND convalidated AND conrelid = 'transactions'::regclass
                   AND conname IN ('chk_transactions_reconciliation_status', 'chk_transactions_source')""",
                String.class);
        assertThat(validated).containsExactlyInAnyOrder(
                "chk_transactions_reconciliation_status", "chk_transactions_source");
    }

    @Test
    void addingTheRuleFailsWhenARowAlreadyBreaksIt() {
        // What V339 does on a database that already holds a bad row. Run inside one transaction and
        // rolled back, so the shared schema is exactly as it was afterwards.
        UUID owner = newUser();
        UUID account = newAccount(owner);
        tx.executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.execute("ALTER TABLE transactions DROP CONSTRAINT chk_transactions_source");
            insert(owner, account, "OK", "NOT_A_SOURCE");
            assertThatThrownBy(() -> jdbc.execute("""
                    ALTER TABLE transactions ADD CONSTRAINT chk_transactions_source
                    CHECK (source IN ('MANUAL', 'CSV_IMPORT', 'GMAIL_IMPORT', 'ACCOUNT_AGGREGATOR'))"""))
                    .isInstanceOf(DataIntegrityViolationException.class);
        });
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_constraint WHERE conname = 'chk_transactions_source'",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void theMigrationsLockTimeoutDoesNotOutliveIt() {
        assertThat(jdbc.queryForObject("SHOW lock_timeout", String.class)).isEqualTo("0");
    }
}
