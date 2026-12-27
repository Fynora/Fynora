-- "Undo" after "Only this one" on a payment's category (transactions web redesign, section 8.4). One
-- row per payment: the category choice it had before its last such change, and the category it was
-- changed to. The server keeps it, so a client never sends the old values and cannot say who decided a
-- category. Undo works for ten minutes; CategoryUndoRetentionSweep removes older rows every day.
--
-- No foreign key on the category and rule columns: either may be deleted within the ten minutes, and
-- the undo then decides what to do (TransactionService.restoreCategoryChoice).
CREATE TABLE transaction_category_undo (
    txn_id UUID PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id UUID,
    manually_set BOOLEAN NOT NULL,
    needs_review BOOLEAN NOT NULL,
    decision_source VARCHAR(30) NOT NULL,
    decision_rule_id UUID,
    decision_confidence INTEGER,
    changed_to UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_transaction_category_undo_user ON transaction_category_undo (user_id);
