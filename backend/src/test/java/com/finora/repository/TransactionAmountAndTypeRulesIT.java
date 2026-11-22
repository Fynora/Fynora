package com.finora.repository;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V336: the database itself refuses a transaction with a negative amount, or a type that is neither
 * INCOME nor EXPENSE. The application keeps both true on every path; these tests go around it,
 * straight to Postgres, because the rules are for the day a path forgets.
 */
class TransactionAmountAndTypeRulesIT extends AbstractIntegrationTest {

    @Autowired private UserRepository users;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;

    private UUID newUser() {
        User u = new User();
        u.setEmail("amount-rule-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Amount Rule IT");
        u.setAccountScope(User.SCOPE_USER);
        return users.save(u).getId();
    }

    private UUID newAccount(UUID userId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO accounts (id, user_id, name, account_type) VALUES (?, ?, ?, 'SAVINGS')",
                id, userId, "Account " + id);
        return id;
    }

    private UUID insert(UUID userId, UUID accountId, String amount, String type) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO transactions (id, user_id, account_id, txn_date, amount, txn_type)
                VALUES (?, ?, ?, DATE '2026-01-15', ?, ?)""", id, userId, accountId, new BigDecimal(amount), type);
        return id;
    }

    private int count(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM transactions WHERE id = ?", Integer.class, id);
    }

    @Test
    void aPositiveAmountOfEitherTypeIsAccepted() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        assertThat(count(insert(owner, account, "10.00", "EXPENSE"))).isEqualTo(1);
        assertThat(count(insert(owner, account, "0.01", "INCOME"))).isEqualTo(1);
    }

    @Test
    void aZeroAmountIsAccepted() {
        // Statement import keeps a zero row on purpose: a waived fee, a charge reversed to nothing.
        UUID owner = newUser();
        assertThat(count(insert(owner, newAccount(owner), "0.00", "EXPENSE"))).isEqualTo(1);
    }

    @Test
    void aNegativeAmountIsRefused() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        assertThatThrownBy(() -> insert(owner, account, "-0.01", "EXPENSE"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(owner, account, "-500.00", "INCOME"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void anAmountCannotBeEditedToNegative() {
        UUID owner = newUser();
        UUID id = insert(owner, newAccount(owner), "10.00", "EXPENSE");
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET amount = -10.00 WHERE id = ?", id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aTypeThatIsNeitherIncomeNorExpenseIsRefused() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        for (String type : List.of("TRANSFER", "income", "", "CREDIT")) {
            assertThatThrownBy(() -> insert(owner, account, "10.00", type))
                    .as("type '%s'", type)
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void aTypeCannotBeEditedToSomethingElse() {
        UUID owner = newUser();
        UUID id = insert(owner, newAccount(owner), "10.00", "EXPENSE");
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET txn_type = 'REFUND' WHERE id = ?", id))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(jdbc.update("UPDATE transactions SET txn_type = 'INCOME' WHERE id = ?", id)).isEqualTo(1);
    }

    @Test
    void bothRulesAreInForceForExistingRowsToo() {
        // convalidated = false would mean "new rows only": the old rows were never checked.
        List<String> validated = jdbc.queryForList("""
                SELECT conname FROM pg_constraint
                 WHERE contype = 'c' AND convalidated AND conrelid = 'transactions'::regclass
                   AND conname IN ('chk_transactions_amount_not_negative', 'chk_transactions_txn_type')""",
                String.class);
        assertThat(validated).containsExactlyInAnyOrder(
                "chk_transactions_amount_not_negative", "chk_transactions_txn_type");
    }

    @Test
    void addingTheRuleFailsWhenARowAlreadyBreaksIt() {
        // What V336 does on a database that already holds a bad row. Run inside one transaction and
        // rolled back, so the shared schema is exactly as it was afterwards.
        UUID owner = newUser();
        UUID account = newAccount(owner);
        tx.executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.execute("ALTER TABLE transactions DROP CONSTRAINT chk_transactions_amount_not_negative");
            insert(owner, account, "-1.00", "EXPENSE");
            assertThatThrownBy(() -> jdbc.execute("""
                    ALTER TABLE transactions ADD CONSTRAINT chk_transactions_amount_not_negative
                    CHECK (amount >= 0)"""))
                    .isInstanceOf(DataIntegrityViolationException.class);
        });
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_constraint WHERE conname = 'chk_transactions_amount_not_negative'",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void theMigrationsLockTimeoutDoesNotOutliveIt() {
        assertThat(jdbc.queryForObject("SHOW lock_timeout", String.class)).isEqualTo("0");
    }
}
