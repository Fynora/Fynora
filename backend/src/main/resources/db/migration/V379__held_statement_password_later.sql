-- A locked statement held for review can be given its password afterwards.
--
-- A locked PDF staged on the synchronous endpoint keeps no password, so its hold could only be
-- rejected (V258). The customer can now add the password to the held statement
-- (POST /api/v1/import/jobs/{jobId}/password). These columns carry that:
--
--   held_statements.password_requested_at -- when the customer was first asked for it. Set at the
--       hold only while customers are asked (app.locked-hold.ask-customer.enabled); null otherwise,
--       including every hold open when this runs: they are asked, and stamped, when asking starts.
--       The 7-day wait for the password counts from here, so it never runs for a customer nobody
--       asked.
--   held_statements.password_added_at -- the first working password the customer added. The
--       48-hour review promise of a locked hold counts from here (owner's decision, 2026-12-15).
--   held_statements.rejection_cause -- why a rejection was made, when it was for a reason the
--       product acts on: PASSWORD_NOT_PROVIDED reopens the review once the password arrives. Null
--       for an ordinary rejection.
--   statement_passwords.review_only -- a password given for a held review, kept only for that
--       review and deleted when it ends (owner's decision, 2026-12-15). FALSE for a password kept
--       under the ordinary "Keep this password" consent.
ALTER TABLE held_statements
    ADD COLUMN password_requested_at TIMESTAMPTZ,
    ADD COLUMN password_added_at TIMESTAMPTZ,
    ADD COLUMN rejection_cause VARCHAR(32);

ALTER TABLE statement_passwords
    ADD COLUMN review_only BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN held_statements.password_requested_at IS
    'When the customer was first asked for the password of a locked hold; the 7-day wait counts from here.';
COMMENT ON COLUMN held_statements.password_added_at IS
    'When the customer first added a working password to a locked hold; its 48-hour review promise counts from here.';
COMMENT ON COLUMN held_statements.rejection_cause IS
    'PASSWORD_NOT_PROVIDED when rejected because no password arrived; null for an ordinary rejection.';
COMMENT ON COLUMN statement_passwords.review_only IS
    'TRUE for a password given for one held review, deleted when that review ends.';
