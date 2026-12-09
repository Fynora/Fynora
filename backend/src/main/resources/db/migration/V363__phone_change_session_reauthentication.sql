-- Changing the phone number on an account now needs proof of who is asking (security review
-- FYN-19). A phone number alone can sign an account in, so a signed-in session that could move
-- the number with no further check could be turned into lasting control of the account.
--
-- reauth_method: how the person proved themselves when this change was started.
--   PASSWORD, GOOGLE, APPLE  the account's own credential, checked again at that moment.
--   FRESH_SIGN_IN            only for an account with no verified number yet (first-time set-up):
--                            the sign-in itself happened minutes ago.
--   NULL                     a change started before this column existed. Such a change can no
--                            longer be continued: verify-otp and complete refuse it, so nothing
--                            started under the old rule can finish under the new one.
--
-- login_session_id: the sign-in session (refresh_tokens.session_id) that started the change. Only
-- that same session may continue it. No foreign key: refresh_tokens.session_id is not unique (one
-- row per rotation), and the rows are swept on their own schedule.
ALTER TABLE phone_change_sessions ADD COLUMN reauth_method VARCHAR(20);
ALTER TABLE phone_change_sessions ADD COLUMN login_session_id UUID;

ALTER TABLE phone_change_sessions ADD CONSTRAINT chk_phone_change_sessions_reauth_method
    CHECK (reauth_method IS NULL OR reauth_method IN ('PASSWORD', 'GOOGLE', 'APPLE', 'FRESH_SIGN_IN'));
