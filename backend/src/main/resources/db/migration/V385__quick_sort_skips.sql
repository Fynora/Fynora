-- Quick sort questions the customer skipped (QuickSortService.skip). Before this table, a skip lived
-- only in the open screen: a refresh asked the skipped question again at once.
--
-- question_key is the question's own id as the batch sends it (QuickSortDto.Question.id): the payee's
-- main key and direction ("<key>|EXPENSE"), or "row:" and one payment's id for a key that names no
-- single payee. A question is recomputed on every request, so this is its only stable name.
--
-- snoozed_until: when the question may be asked again. NULL means not until the customer chooses
-- "Ask the skipped ones again", which deletes the user's rows. A skip after the snooze ran out counts
-- again (skip_count), and each one snoozes for longer.
--
-- ON DELETE CASCADE, as recurring_dismissals: this is the customer's own preference, not an audit
-- trail. The account purge anonymizes the users row rather than deleting it, so it also deletes these
-- rows itself (AccountPurgeSweepService).
CREATE TABLE quick_sort_skips (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_key VARCHAR(300) NOT NULL,
    skip_count INT NOT NULL DEFAULT 1 CHECK (skip_count >= 1),
    skipped_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    snoozed_until TIMESTAMPTZ,
    UNIQUE (user_id, question_key)
);
CREATE INDEX idx_quick_sort_skips_user_id ON quick_sort_skips(user_id);
