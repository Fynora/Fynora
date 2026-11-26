-- Open item 1 from the 2026-11-20 security audit, the same kind of rule as V336 (amount and type).
-- Nothing in the schema said what a transaction's reconciliation_status or source may be: both are
-- free VARCHAR(20) columns, and V119 noted that reconciliation_status "has no DB-level CHECK".
-- A value the application does not know would fail to load the row at all (JPA reads both as
-- enums), and both decide what the app does with a transaction: reconciliation_status keeps
-- duplicates, transfers and superseded rows out of totals, and source tells an imported row from
-- one a person typed in.
--
-- The lists are the two enums in Transaction, stored by name (EnumType.STRING). Every write today
-- goes through that entity; no native SQL writes either column. A new enum value needs a
-- migration here, in the same change.
--
-- Existing rows are checked as each rule is added. A row that breaks one fails this migration
-- instead of being left in place unseen.
--
-- Adding a rule takes a brief exclusive lock on transactions. If something else is holding that
-- table, give up after a short wait and fail the deploy cleanly, instead of queueing every request
-- that touches transactions behind this migration.
SET LOCAL lock_timeout = '15s';

ALTER TABLE transactions
    ADD CONSTRAINT chk_transactions_reconciliation_status CHECK (reconciliation_status IN
        ('OK', 'DUPLICATE', 'TRANSFER', 'REFUND', 'REVERSAL', 'INVESTMENT_TRANSFER', 'SUPERSEDED'));

ALTER TABLE transactions
    ADD CONSTRAINT chk_transactions_source CHECK (source IN
        ('MANUAL', 'CSV_IMPORT', 'GMAIL_IMPORT', 'ACCOUNT_AGGREGATOR'));

-- V1's and V20's column comments listed only the values that existed then.
COMMENT ON COLUMN transactions.reconciliation_status IS
    'Transaction.ReconciliationStatus by name; the allowed list is chk_transactions_reconciliation_status (V339).';
COMMENT ON COLUMN transactions.source IS
    'Transaction.Source by name; the allowed list is chk_transactions_source (V339).';
