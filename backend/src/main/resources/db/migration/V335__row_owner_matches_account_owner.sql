-- Audit DB-01 (2026-11-20). Four tables carry both an owner (user_id) and an account:
-- transactions, statement_imports, relationships (linked_account_id) and
-- account_aggregator_links. Nothing said the account has to belong to that owner, so the database
-- would accept one person's row attached to another person's account. Every write path checks
-- ownership in the application; this is the second layer, for the day a path forgets.
--
-- The rule is a foreign key on the pair (account, owner). It needs the pair to be unique on
-- accounts first; it always is, because id alone is the primary key.
--
-- A row with no account (relationships and account_aggregator_links allow that) is not checked:
-- a foreign key with a NULL column is skipped.
--
-- The original single-column links stay. The rest of the schema knows them by name, and the pair
-- follows the same delete rule as the link it sits beside:
--   transactions, statement_imports  CASCADE, as their account_id link already is.
--   relationships                    no action, as linked_account_id already is.
--   account_aggregator_links         had no link to accounts at all. CASCADE: a bank-sync link to
--                                    an account that no longer exists means nothing.
-- The application never hard-deletes an accounts row (accounts are soft-deleted, and the purge
-- anonymises them in place), so none of these delete rules fire in normal running.
--
-- Existing rows are checked as each constraint is added. A row that breaks the rule fails this
-- migration instead of being left in place unseen.
--
-- Adding the unique constraint takes a brief exclusive lock on accounts. If something else is
-- holding that table, give up after a short wait and fail the deploy cleanly, instead of queueing
-- every request that touches accounts behind this migration.
SET LOCAL lock_timeout = '15s';

ALTER TABLE accounts
    ADD CONSTRAINT uq_accounts_id_user UNIQUE (id, user_id);

ALTER TABLE transactions
    ADD CONSTRAINT fk_transactions_account_owner
    FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id) ON DELETE CASCADE;

ALTER TABLE statement_imports
    ADD CONSTRAINT fk_statement_imports_account_owner
    FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id) ON DELETE CASCADE;

ALTER TABLE relationships
    ADD CONSTRAINT fk_relationships_account_owner
    FOREIGN KEY (linked_account_id, user_id) REFERENCES accounts (id, user_id);

ALTER TABLE account_aggregator_links
    ADD CONSTRAINT fk_aa_links_account_owner
    FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id) ON DELETE CASCADE;
