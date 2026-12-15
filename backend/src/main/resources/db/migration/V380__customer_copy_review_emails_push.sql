-- Customer copy review, area 1: email and push wording (Sid approved, 2026-12-15).
--
-- Every customer-facing email and push was reviewed for plain English, literal truth and no
-- promise the product cannot keep. These rows are the database half; the emails built in code
-- (ResendEmailProvider, ResendRequestEmail, PeopleMonthlyEmail, EmailLayout) changed in the same
-- change, and for the types EmailNotificationProvider sends from code (held, ready, rejected,
-- confirm reminder, resend request, support received/resolved/closed) the email rows below are kept
-- word for word with the code so the two cannot drift.
--
-- What changed and why, briefly:
--   * held: "to check that every transaction was read correctly" (was "make sure", which reads as a
--     guarantee). The 48-hour promise, "by hand" and "we'll notify you" are unchanged, and the held
--     screens (HELD_DETAIL in frontend and mobile lib/importJob.ts) changed with it -- see V263.
--     The push now makes the same promise as the email ("up to 48 hours").
--   * ready: "review and confirm", the words the app uses for that step.
--   * rejected: no "if we're able to import it later" -- nothing reopens a rejected statement on
--     its own. The email's support footer ("Questions? Reply to this email.") is the way to ask.
--   * confirm reminder: says imported statements are not affected; the push no longer implies a
--     full day is left.
--   * opened for fix (push): a title that does not alarm on a lock screen.
--   * refresh available: an update is ready, not "reads more accurately" -- the notice is sent when
--     a re-read would change a statement, which is not proof each one is better.
--   * month start: no claim that the bank has issued the statement, no time estimate. The has-data
--     nudge is sent on any day of the month (34+ days after an account's latest statement period
--     ended -- see StatementMonthStartNudge), so its push says that, not "a new month has started".
--   * new sign-in, sign-in codes paused: active wording; the push names the device step.
--   * referrals: "3 of 7", not "3/7"; a reversed referral is "progress updated", not "refunded".
--   * support: no "our team is working on it" on a request nobody has picked up yet; "marked as
--     resolved"; a duplicate is explained, not labelled.
--   * people: plainer monthly summary title and upload-news push.
--
-- Retire-and-insert, not UPDATE, as in V230 and V263: these types have rendered to real users, so
-- the old rows stay inactive and past renders stay attributable to the copy they used.
-- The dashes in customer-facing strings are real em dashes (U+2014), as in V136.

UPDATE notification_templates
   SET active = false
 WHERE active = true
   AND ((type, channel) IN (
        ('IMPORT_RESEND_REQUESTED', 'EMAIL'),
        ('IMPORT_STATEMENT_CONFIRM_REMINDER', 'EMAIL'),
        ('IMPORT_STATEMENT_CONFIRM_REMINDER', 'PUSH'),
        ('IMPORT_STATEMENT_HELD', 'EMAIL'),
        ('IMPORT_STATEMENT_HELD', 'PUSH'),
        ('IMPORT_STATEMENT_OPENED_FOR_FIX', 'PUSH'),
        ('IMPORT_STATEMENT_READY', 'EMAIL'),
        ('IMPORT_STATEMENT_READY', 'PUSH'),
        ('IMPORT_STATEMENT_REJECTED', 'EMAIL'),
        ('NEW_SIGN_IN', 'EMAIL'),
        ('NEW_SIGN_IN', 'PUSH'),
        ('PEOPLE_MONTHLY', 'EMAIL'),
        ('PEOPLE_UPLOAD_NEWS', 'PUSH'),
        ('REFERRAL_FRIEND_SUBSCRIBED', 'EMAIL'),
        ('REFERRAL_FRIEND_SUBSCRIBED', 'PUSH'),
        ('REFERRAL_REVERSED', 'EMAIL'),
        ('REFERRAL_REVERSED', 'PUSH'),
        ('SIGN_IN_CODE_PAUSED', 'EMAIL'),
        ('SIGN_IN_CODE_PAUSED', 'PUSH'),
        ('STATEMENT_MONTH_START_FIRST', 'PUSH'),
        ('STATEMENT_MONTH_START_NEXT', 'PUSH'),
        ('STATEMENT_REFRESH_AVAILABLE', 'EMAIL'),
        ('STATEMENT_REFRESH_AVAILABLE', 'PUSH'),
        ('SUPPORT_TICKET_DUPLICATE', 'EMAIL'),
        ('SUPPORT_TICKET_RECEIVED', 'EMAIL'),
        ('SUPPORT_TICKET_RESOLVED', 'EMAIL')));

INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'IMPORT_RESEND_REQUESTED', 'EMAIL',
     'Please send us your statement again',
     'Your statement upload didn''t go through. Choose the same statement in Fynora''s Import, and '
     'when you see "We''d like to take a closer look", tap Keep password and send for review. '
     'We''ll check it within 48 hours.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_CONFIRM_REMINDER', 'EMAIL',
     '{{waiting}} waiting to be confirmed',
     '{{waiting}} ready and waiting for you. Transactions are added to your accounts only when you '
     'review and confirm them, and statements that aren''t confirmed are removed 48 hours after '
     'they''re ready. Statements you''ve already imported aren''t affected. There''s less than a day '
     'left — confirm in Fynora, or upload again later.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_CONFIRM_REMINDER', 'PUSH',
     'Waiting to be confirmed',
     '{{waiting}} ready for you to confirm. Less than a day is left; after that, you''ll need to '
     'upload again.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_HELD', 'EMAIL',
     'We''re double-checking your statement',
     'We''re double-checking your statement by hand to check that every transaction was read '
     'correctly. This takes up to 48 hours, and we''ll notify you as soon as it''s done. There''s '
     'nothing you need to do, and you can keep using Fynora in the meantime.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_HELD', 'PUSH',
     'Checking your statement',
     'We''re double-checking it by hand. This takes up to 48 hours, and we''ll notify you when '
     'it''s done.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_OPENED_FOR_FIX', 'PUSH',
     'Update on your statement',
     'On {{date}}, our team opened your statement to fix a reading problem.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_READY', 'EMAIL',
     'Your {{bank}} statement is ready',
     'Good news — we''ve finished double-checking your {{bank}} statement. It''s ready for you to '
     'review and confirm in Fynora.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_READY', 'PUSH',
     'Statement ready',
     'Your {{bank}} statement is ready to review and confirm.'),
    (gen_random_uuid(), 'IMPORT_STATEMENT_REJECTED', 'EMAIL',
     'Your statement wasn''t imported',
     'We''ve finished double-checking your statement. We couldn''t confirm that every transaction in '
     'it was read correctly, so to keep your accounts accurate we haven''t imported it. Nothing was '
     'added to your accounts.'),
    (gen_random_uuid(), 'NEW_SIGN_IN', 'EMAIL',
     'New sign-in to your Fynora account',
     'There was a new sign-in to your Fynora account on {{time}}. Device: {{device}}. App or '
     'browser: {{browser}}. IP address: {{ip}} (shared networks and VPNs can make an address look '
     'unfamiliar). If this was you, there is nothing to do. If it was not you, change your password '
     'now, then open Settings, Security, and sign out any device you do not recognise.'),
    (gen_random_uuid(), 'NEW_SIGN_IN', 'PUSH',
     'New sign-in to your account',
     'New sign-in to your Fynora account on {{device}}. Not you? Change your password and sign out '
     'devices you don''t know in Settings.'),
    (gen_random_uuid(), 'PEOPLE_MONTHLY', 'EMAIL',
     'Your monthly summary of money with people',
     'Your monthly summary of money with people is ready.'),
    (gen_random_uuid(), 'PEOPLE_UPLOAD_NEWS', 'PUSH',
     'Money with people',
     'Your latest statement has updates about money with people. Tap to see them.'),
    (gen_random_uuid(), 'REFERRAL_FRIEND_SUBSCRIBED', 'EMAIL',
     'A friend just subscribed!',
     'Great news — a friend you referred just subscribed to Fynora. You''re at {{count}} of 7 '
     'toward a free month of Fynora Plus.'),
    (gen_random_uuid(), 'REFERRAL_FRIEND_SUBSCRIBED', 'PUSH',
     'Referral progress',
     '{{count}} of 7 toward a free month of Plus.'),
    (gen_random_uuid(), 'REFERRAL_REVERSED', 'EMAIL',
     'A referral no longer counts',
     'A payment from a friend you referred was refunded, so that referral no longer counts toward '
     'your free month of Fynora Plus. You''re now at {{count}} of 7.'),
    (gen_random_uuid(), 'REFERRAL_REVERSED', 'PUSH',
     'Referral progress updated',
     'A friend''s payment was refunded — you''re now at {{count}} of 7.'),
    (gen_random_uuid(), 'SIGN_IN_CODE_PAUSED', 'EMAIL',
     'Sign-in by emailed code is paused on your Fynora account',
     'An incorrect sign-in code was entered {{count}} times for your Fynora account in the last 24 '
     'hours, most recently on {{time}} from IP address {{ip}}. To keep anyone from guessing a code, '
     'we have paused sign-in by emailed code for your account. It will work again within 24 hours. '
     'Your password still works, and so does signing in with Google or Apple if you use them. If you '
     'were not the one entering codes, someone may be trying to get into your account: open '
     'Settings, Security, sign out any device you do not recognise, and change your password.'),
    (gen_random_uuid(), 'SIGN_IN_CODE_PAUSED', 'PUSH',
     'Sign-in codes are paused',
     'Too many incorrect sign-in codes were entered for your Fynora account. Codes are paused for up '
     'to 24 hours. Your password still works.'),
    (gen_random_uuid(), 'STATEMENT_MONTH_START_FIRST', 'PUSH',
     'Ready to add your {{month}} statement?',
     'If your {{month}} statement is available, add it to get started.'),
    (gen_random_uuid(), 'STATEMENT_MONTH_START_NEXT', 'PUSH',
     'A new statement',
     'Your latest statement for one of your accounts is more than a month old. If your bank has sent '
     'a newer one, add it to keep your spending up to date.'),
    (gen_random_uuid(), 'STATEMENT_REFRESH_AVAILABLE', 'EMAIL',
     'Some of your statements can be updated',
     'We''ve improved how Fynora reads bank statements, and an update is ready for some of the '
     'statements you imported. Open Fynora and tap Update on your Statements page — nothing is '
     're-uploaded, and you''ll see what changes.'),
    (gen_random_uuid(), 'STATEMENT_REFRESH_AVAILABLE', 'PUSH',
     'Statements can be updated',
     'Updates are ready for some of your statements. Tap to review them.'),
    (gen_random_uuid(), 'SUPPORT_TICKET_DUPLICATE', 'EMAIL',
     'Update on your support request {{ticketNumber}}',
     'We''ve closed {{ticketNumber}} because it''s about the same thing as {{referenceNumber}}, which '
     'you raised earlier, so that everything about this stays in one place. You can find '
     '{{referenceNumber}} in the Fynora app; you do not need to raise it again. If {{ticketNumber}} '
     'was about something different, reply to this email and mention your reference.'),
    (gen_random_uuid(), 'SUPPORT_TICKET_RECEIVED', 'EMAIL',
     'We received your support request {{ticketNumber}}',
     'Thanks for contacting Fynora support. We have received your request, reference '
     '{{ticketNumber}}. We''ll email you when we have an update. Questions? Reply to this email.'),
    (gen_random_uuid(), 'SUPPORT_TICKET_RESOLVED', 'EMAIL',
     'Your support request {{ticketNumber}} is resolved',
     'We''ve marked your support request {{ticketNumber}} as resolved. If you still need help with '
     'it, reply to this email and mention your reference.');
