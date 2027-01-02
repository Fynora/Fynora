-- The welcome email now goes out when a customer's phone number is first verified, not at sign-up
-- (WelcomeEmail). This records that it has gone, so it goes once: a number can be verified again
-- later, when it is changed.
ALTER TABLE users ADD COLUMN welcome_email_at TIMESTAMPTZ;

-- Every account that exists today counts as welcomed. Those who signed up with an email address were
-- sent the old welcome at sign-up, and nobody who has used Fynora for months should be welcomed
-- because they changed their phone number.
UPDATE users SET welcome_email_at = created_at;

-- The record kept of an email says what the email said. These three are built in code
-- (ResendEmailProvider) and were reworded with the new design, so their rows are too. "Statement
-- ready" also stops naming the bank in its subject, which shows on a locked phone. Retired, not
-- deleted, like every earlier wording (V263, V380).
UPDATE notification_templates SET active = false
WHERE active = true AND channel = 'EMAIL'
  AND type IN ('IMPORT_STATEMENT_READY', 'NEW_SIGN_IN', 'SIGN_IN_CODE_PAUSED');

INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'IMPORT_STATEMENT_READY', 'EMAIL',
     'Your statement is ready to review',
     'We''ve finished double-checking your {{bank}} statement. Look through the transactions, then '
     'confirm to add them to Fynora.'),
    (gen_random_uuid(), 'NEW_SIGN_IN', 'EMAIL',
     'New sign-in to your Fynora account',
     'Your account was signed in to from a browser or device we didn''t recognise. If this was you, '
     'there''s nothing to do. When: {{time}}. Device: {{device}}. App or browser: {{browser}}. IP '
     'address: {{ip}} (can look unfamiliar on shared networks and VPNs). Wasn''t you? Change your '
     'password, then sign out any device you don''t know.'),
    (gen_random_uuid(), 'SIGN_IN_CODE_PAUSED', 'EMAIL',
     'Sign-in by emailed code is paused on your Fynora account',
     'Too many incorrect codes were entered, so we paused this way of signing in to keep anyone from '
     'guessing one. It will work again within 24 hours. Your password still works, and so does '
     'signing in with Google or Apple if you use them. {{count}} incorrect codes in 24 hours, the '
     'last one on {{time}} from IP address {{ip}}. Wasn''t you? Someone may be trying to get in to '
     'your account. Change your password, then sign out any device you don''t know.');
