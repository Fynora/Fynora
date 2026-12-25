-- Sticky "not this purchase" marker, same shape and same reason as transfer_rejected_at (V191).
-- Reconciliation runs after every create, edit, delete and import, so without it a refund link the
-- user undid would only stay undone until the next run found the same purchase again. The mark is on
-- the credit, so it covers every purchase, not only the one the user rejected.
ALTER TABLE transactions ADD COLUMN refund_rejected_at TIMESTAMPTZ;
