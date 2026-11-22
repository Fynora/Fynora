-- Audit DB-02 (2026-11-20). Nothing in the schema said what a transaction's amount or type may be.
-- The application treats amount as a size and lets txn_type carry the direction, so a negative
-- amount turns the balance sum around: an EXPENSE of -500 adds 500. Every write path keeps both
-- true in the application; these two rules are the second layer, for the day a path forgets.
--
-- amount >= 0, not > 0. Manual entry requires more than zero, but statement import keeps a zero
-- row on purpose (a waived fee, a charge reversed to nothing -- see TransactionNormalizer).
--
-- txn_type is Transaction.Type, stored by name. A new value there needs a migration here.
--
-- Existing rows are checked as each rule is added. A row that breaks one fails this migration
-- instead of being left in place unseen.
--
-- Adding a rule takes a brief exclusive lock on transactions. If something else is holding that
-- table, give up after a short wait and fail the deploy cleanly, instead of queueing every request
-- that touches transactions behind this migration.
SET LOCAL lock_timeout = '15s';

ALTER TABLE transactions
    ADD CONSTRAINT chk_transactions_amount_not_negative CHECK (amount >= 0);

ALTER TABLE transactions
    ADD CONSTRAINT chk_transactions_txn_type CHECK (txn_type IN ('INCOME', 'EXPENSE'));
