package com.finora.repository;

import com.finora.AbstractIntegrationTest;
import com.finora.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * V335: the database itself refuses a transaction, an imported statement, a relationship or a
 * bank-sync link whose owner is not the owner of the account it points at. Every write path checks this in the application; these tests go
 * around the application, straight to Postgres, because the rule is for the day a path forgets.
 */
class RowOwnerMatchesAccountOwnerIT extends AbstractIntegrationTest {

    @Autowired private UserRepository users;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private TransactionTemplate tx;

    private UUID newUser() {
        User u = new User();
        u.setEmail("row-owner-it-" + UUID.randomUUID() + "@example.com");
        u.setPasswordHash("irrelevant");
        u.setFullName("Row Owner IT");
        u.setAccountScope(User.SCOPE_USER);
        return users.save(u).getId();
    }

    private UUID newAccount(UUID userId) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO accounts (id, user_id, name, account_type) VALUES (?, ?, ?, 'SAVINGS')",
                id, userId, "Account " + id);
        return id;
    }

    private UUID insertTransaction(UUID userId, UUID accountId) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO transactions (id, user_id, account_id, txn_date, amount, txn_type)
                VALUES (?, ?, ?, DATE '2026-01-15', 10.00, 'EXPENSE')""", id, userId, accountId);
        return id;
    }

    private UUID insertImport(UUID userId, UUID accountId) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO statement_imports (id, user_id, account_id, file_name, file_content)
                VALUES (?, ?, ?, 'statement.csv', ?)""", id, userId, accountId, new byte[] {1});
        return id;
    }

    private int count(String table, UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM " + table + " WHERE id = ?", Integer.class, id);
    }

    @Test
    void aTransactionInItsOwnersAccountIsAccepted() {
        UUID owner = newUser();
        UUID id = insertTransaction(owner, newAccount(owner));
        assertThat(count("transactions", id)).isEqualTo(1);
    }

    @Test
    void aTransactionInSomeoneElsesAccountIsRefused() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID othersAccount = newAccount(other);
        assertThatThrownBy(() -> insertTransaction(owner, othersAccount))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aTransactionCannotBeMovedIntoSomeoneElsesAccount() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID othersAccount = newAccount(other);
        UUID id = insertTransaction(owner, newAccount(owner));
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET account_id = ? WHERE id = ?", othersAccount, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aTransactionCannotBeHandedToAnotherOwnerWhileItStaysInTheAccount() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID id = insertTransaction(owner, newAccount(owner));
        assertThatThrownBy(() -> jdbc.update("UPDATE transactions SET user_id = ? WHERE id = ?", other, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aTransactionCanMoveBetweenTwoAccountsOfTheSameOwner() {
        UUID owner = newUser();
        UUID second = newAccount(owner);
        UUID id = insertTransaction(owner, newAccount(owner));
        assertThat(jdbc.update("UPDATE transactions SET account_id = ? WHERE id = ?", second, id)).isEqualTo(1);
    }

    @Test
    void anAccountCannotBeHandedToAnotherOwnerWhileItHoldsRows() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID account = newAccount(owner);
        insertTransaction(owner, account);
        assertThatThrownBy(() -> jdbc.update("UPDATE accounts SET user_id = ? WHERE id = ?", other, account))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void anImportedStatementInItsOwnersAccountIsAccepted() {
        UUID owner = newUser();
        UUID id = insertImport(owner, newAccount(owner));
        assertThat(count("statement_imports", id)).isEqualTo(1);
    }

    @Test
    void anImportedStatementInSomeoneElsesAccountIsRefused() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID othersAccount = newAccount(other);
        assertThatThrownBy(() -> insertImport(owner, othersAccount))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void anImportedStatementCannotBeMovedIntoSomeoneElsesAccount() {
        UUID owner = newUser();
        UUID other = newUser();
        UUID othersAccount = newAccount(other);
        UUID id = insertImport(owner, newAccount(owner));
        assertThatThrownBy(() -> jdbc.update("UPDATE statement_imports SET account_id = ? WHERE id = ?", othersAccount, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private UUID insertRelationship(UUID userId, UUID linkedAccountId) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO relationships (id, user_id, label, relationship_type, linked_account_id)
                VALUES (?, ?, 'My other account', 'OWN_ACCOUNT', ?)""", id, userId, linkedAccountId);
        return id;
    }

    private UUID insertBankSyncLink(UUID userId, UUID accountId) {
        UUID id = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO account_aggregator_links (id, user_id, account_id, fi_type, status, link_idempotency_key)
                VALUES (?, ?, ?, 'DEPOSIT', 'ACTIVE', ?)""", id, userId, accountId, "key-" + id);
        return id;
    }

    @Test
    void aRelationshipToTheOwnersAccountOrToNoAccountIsAccepted() {
        UUID owner = newUser();
        assertThat(count("relationships", insertRelationship(owner, newAccount(owner)))).isEqualTo(1);
        assertThat(count("relationships", insertRelationship(owner, null))).isEqualTo(1);
    }

    @Test
    void aRelationshipToSomeoneElsesAccountIsRefused() {
        UUID owner = newUser();
        UUID othersAccount = newAccount(newUser());
        assertThatThrownBy(() -> insertRelationship(owner, othersAccount))
                .isInstanceOf(DataIntegrityViolationException.class);
        UUID id = insertRelationship(owner, null);
        assertThatThrownBy(() -> jdbc.update("UPDATE relationships SET linked_account_id = ? WHERE id = ?", othersAccount, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aBankSyncLinkToTheOwnersAccountOrToNoAccountIsAccepted() {
        UUID owner = newUser();
        assertThat(count("account_aggregator_links", insertBankSyncLink(owner, newAccount(owner)))).isEqualTo(1);
        assertThat(count("account_aggregator_links", insertBankSyncLink(owner, null))).isEqualTo(1);
    }

    @Test
    void aBankSyncLinkToSomeoneElsesAccountIsRefused() {
        UUID owner = newUser();
        UUID othersAccount = newAccount(newUser());
        assertThatThrownBy(() -> insertBankSyncLink(owner, othersAccount))
                .isInstanceOf(DataIntegrityViolationException.class);
        UUID id = insertBankSyncLink(owner, null);
        assertThatThrownBy(() -> jdbc.update("UPDATE account_aggregator_links SET account_id = ? WHERE id = ?", othersAccount, id))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void aBankSyncLinkToAnAccountThatDoesNotExistIsRefused() {
        UUID owner = newUser();
        assertThatThrownBy(() -> insertBankSyncLink(owner, UUID.randomUUID()))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void everyRuleIsInForceForExistingRowsToo() {
        // convalidated = false would mean "new rows only": the old rows were never checked.
        List<String> validated = jdbc.queryForList("""
                SELECT conname FROM pg_constraint
                 WHERE contype = 'f' AND convalidated
                   AND conname IN ('fk_transactions_account_owner', 'fk_statement_imports_account_owner',
                                   'fk_relationships_account_owner', 'fk_aa_links_account_owner')""", String.class);
        assertThat(validated).containsExactlyInAnyOrder(
                "fk_transactions_account_owner", "fk_statement_imports_account_owner",
                "fk_relationships_account_owner", "fk_aa_links_account_owner");
    }

    @Test
    void addingTheRuleFailsWhenARowAlreadyBreaksIt() {
        // What V335 does on a database that already holds a bad row. Run inside one transaction and
        // rolled back, so the shared schema is exactly as it was afterwards.
        UUID owner = newUser();
        UUID othersAccount = newAccount(newUser());
        tx.executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.execute("ALTER TABLE transactions DROP CONSTRAINT fk_transactions_account_owner");
            insertTransaction(owner, othersAccount);
            assertThatThrownBy(() -> jdbc.execute("""
                    ALTER TABLE transactions ADD CONSTRAINT fk_transactions_account_owner
                    FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id) ON DELETE CASCADE"""))
                    .isInstanceOf(DataIntegrityViolationException.class);
        });
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_constraint WHERE conname = 'fk_transactions_account_owner'", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void theMigrationsLockTimeoutDoesNotOutliveIt() {
        assertThat(jdbc.queryForObject("SHOW lock_timeout", String.class)).isEqualTo("0");
    }

    @Test
    void deletingAnAccountAlsoRemovesItsBankSyncLink() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        UUID link = insertBankSyncLink(owner, account);
        jdbc.update("DELETE FROM accounts WHERE id = ?", account);
        assertThat(count("account_aggregator_links", link)).isZero();
    }

    @Test
    void anAccountWithARelationshipStillCannotBeDeletedFromUnderIt() {
        // Unchanged: linked_account_id never cascaded.
        UUID owner = newUser();
        UUID account = newAccount(owner);
        insertRelationship(owner, account);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM accounts WHERE id = ?", account))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void deletingAnAccountStillRemovesItsTransactionsAndImports() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        UUID txn = insertTransaction(owner, account);
        UUID imp = insertImport(owner, account);
        jdbc.update("DELETE FROM accounts WHERE id = ?", account);
        assertThat(count("transactions", txn)).isZero();
        assertThat(count("statement_imports", imp)).isZero();
    }

    @Test
    void deletingAUserStillRemovesTheirAccountsTransactionsAndImports() {
        UUID owner = newUser();
        UUID account = newAccount(owner);
        UUID txn = insertTransaction(owner, account);
        UUID imp = insertImport(owner, account);
        jdbc.update("DELETE FROM users WHERE id = ?", owner);
        assertThat(count("accounts", account)).isZero();
        assertThat(count("transactions", txn)).isZero();
        assertThat(count("statement_imports", imp)).isZero();
    }
}
