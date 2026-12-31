-- Quick note (design: docs/superpowers/specs/2026-12-31-quick-note-design.md).
--
-- A note is what a person typed at the moment of paying: an amount and a few words. It is NOT a payment.
-- No total, balance, report or budget reads this table, and QuickNoteIsolationTest fails the build if code
-- outside the notes feature names it.
--
-- deleted_at: removing a note blanks its words and hides the row. The row stays so that a late repeat of the
-- same save (same idempotency_key) cannot bring the note back, which is also why the unique index below covers
-- removed rows: a key keeps naming the same save for good (the rule V97 and V401 follow).
--
-- No CHECK on paid_with, for the reason V375 gives: the values are validated in code (QuickNote.PaidWith), and a
-- CHECK would turn the next new value into a migration that has to land before the code.
--
-- ON DELETE CASCADE, but AccountPurgeSweepService deletes these rows itself: it makes the users row anonymous
-- rather than deleting it, so the cascade never fires on that path.
CREATE TABLE quick_notes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount          NUMERIC(11,2) NOT NULL,
    words           VARCHAR(140) NOT NULL DEFAULT '',
    paid_with       VARCHAR(10) NOT NULL,
    note_date       DATE NOT NULL,
    idempotency_key VARCHAR(255),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at      TIMESTAMPTZ,
    CONSTRAINT quick_notes_amount_positive CHECK (amount > 0)
);

CREATE UNIQUE INDEX idx_quick_notes_user_idempotency_key
    ON quick_notes (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX idx_quick_notes_user_live
    ON quick_notes (user_id, note_date DESC, created_at DESC) WHERE deleted_at IS NULL;

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('QUICK_NOTES',
     'Quick note on the phone: type an amount and a few words, kept as a note that no total reads. When off, '
     'the phone shows no way to reach it and the server answers 404; notes already written stay stored.',
     true);
