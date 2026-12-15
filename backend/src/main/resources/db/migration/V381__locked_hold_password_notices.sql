-- Locked held statements: the emails and pushes that ask for the password (owner's decisions,
-- 2026-12-15, after an outside review of the wording).
--
-- A locked hold is a held PDF whose password was not kept, so our team cannot open it. Once
-- customers are asked for the password (app.locked-hold.ask-customer.enabled), the held notice's
-- "There's nothing you need to do" is untrue for it, and the rejection notice's "we couldn't
-- confirm that every transaction in it was read correctly" is untrue when the check closed because
-- the password never came: nobody opened the file. LockedHoldPasswordNoticeService sends these
-- instead:
--
--   * PASSWORD_NEEDED   30 minutes after the ask, if the password is still missing (the phone
--                       offers to keep it at the hold itself; the wait avoids an email after that).
--   * PASSWORD_REMINDER once, 2 days after the ask, if it is still missing.
--   * PASSWORD_RESUMED  in place of PASSWORD_NEEDED when saving passwords was switched off for
--                       24 hours or more after the customer was asked: a fresh 7 days.
--   * CLOSED_NO_PASSWORD in place of REJECTED when the 7-day wait closed the check.
--
-- The wording avoids the shape of a phishing email: a neutral subject, no button or link, the
-- customer opens Fynora themselves; a push never says "password" (lock screens show it). These are
-- sent from the default address, not support@: "reply to this email" must never sit next to a
-- password request.
--
-- password_ask_round numbers the asks, so a fresh 7 days gets its own notification keys instead of
-- colliding with the first ask's. locked_hold_password_wait_state records when the notice job last
-- saw saving switched off; the 7-day close waits until that gap has been applied.
--
-- {{deadline}} is the end of the 7 days in India time, e.g. "22 Dec 2026, 3:15 pm IST"
-- (StatementStatusNotifier.deadline); {{uploaded}} the India date of the upload, so a customer with
-- more than one waiting knows which (never the file name, which is the customer's own text). "48 hours" is the locked hold's promise counted from a password
-- that opens the file (HeldStatementService); if it changes, this copy changes with it.

ALTER TABLE held_statements
    ADD COLUMN password_request_sent_at  TIMESTAMPTZ,
    ADD COLUMN password_reminder_sent_at TIMESTAMPTZ,
    ADD COLUMN password_ask_round        SMALLINT NOT NULL DEFAULT 1,
    ADD COLUMN password_ask_resumed      BOOLEAN  NOT NULL DEFAULT false;

CREATE TABLE locked_hold_password_wait_state (
    id               SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    saving_off_since TIMESTAMPTZ
);
INSERT INTO locked_hold_password_wait_state (id) VALUES (1);

INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_NEEDED', 'EMAIL',
     'Action needed on your statement',
     'The statement you uploaded on {{uploaded}} is password-protected, so our team can''t open it '
     || 'to check it.' || E'\n\n'
     || 'Open Fynora, go to Statement History, open this statement and add its password by '
     || '{{deadline}}. We''ll check it within 48 hours of getting a password that opens it. On the '
     || 'phone app, update to the latest version first.' || E'\n\n'
     || 'Nothing has been added to your accounts from this upload. We keep the password only for '
     || 'this check and delete it when the check ends.' || E'\n\n'
     || 'Only enter it in Fynora. Never send it by email, and never share your banking password, '
     || 'PIN or OTP.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_NEEDED', 'PUSH',
     'Action needed on your statement',
     'Open Fynora to continue your statement check.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_REMINDER', 'EMAIL',
     'Reminder: your statement needs attention',
     'We''re still waiting for the password to open the statement you uploaded on {{uploaded}}.'
     || E'\n\n'
     || 'Open Fynora, go to Statement History, open this statement and add its password by '
     || '{{deadline}}. If we don''t get it by then, we''ll close this check. Nothing has been added '
     || 'to your accounts from this upload. On the phone app, update to the latest version first.'
     || E'\n\n'
     || 'Only enter it in Fynora. Never send it by email, and never share your banking password, '
     || 'PIN or OTP.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_REMINDER', 'PUSH',
     'Reminder about your statement',
     'Your statement check still needs you. Open Fynora for details.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_RESUMED', 'EMAIL',
     'You can now continue your statement check',
     'For a while we couldn''t accept statement passwords. You can now add the password to open the '
     || 'statement you uploaded on {{uploaded}}.' || E'\n\n'
     || 'Open Fynora, go to Statement History, open this statement and add its password by '
     || '{{deadline}}. We''ll check it within 48 hours of getting a password that opens it. On the '
     || 'phone app, update to the latest version first.' || E'\n\n'
     || 'Only enter it in Fynora. Never send it by email, and never share your banking password, '
     || 'PIN or OTP.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_PASSWORD_RESUMED', 'PUSH',
     'Your statement check can continue',
     'Open Fynora to continue your statement check.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_CLOSED_NO_PASSWORD', 'EMAIL',
     'We closed the check on your statement',
     'We didn''t receive the password needed to open the statement you uploaded on {{uploaded}}, so '
     || 'we closed the check. '
     || 'Nothing has been added to your accounts from this upload.' || E'\n\n'
     || 'You can reopen it: open Fynora, go to Statement History, open this statement and add its '
     || 'password. We''ll check it within 48 hours of getting a password that opens it. On the phone '
     || 'app, update to the latest version first.' || E'\n\n'
     || 'Only enter it in Fynora. Never send it by email.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_CLOSED_NO_PASSWORD', 'PUSH',
     'Statement check closed',
     'We couldn''t complete your statement check. Open Fynora for details.');
