-- People Part 17 PR 2 (Sid, 2026-12-11): daily reminders about money with people. Lock-screen wording:
-- no friend's name, no amount (D10), and never "failed to pay".
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'PEOPLE_DUE_PASSED', 'PUSH', 'Money with people',
     'A date you set for money with someone has passed. Tap to see it.'),
    (gen_random_uuid(), 'PEOPLE_REPAY_DUE_PASSED', 'PUSH', 'Money with people',
     'A date you set to pay someone back has passed. Tap to see it.'),
    (gen_random_uuid(), 'PEOPLE_OWED_A_WHILE', 'PUSH', 'Money with people',
     'Someone has owed you money for a while. Tap to see it.'),
    (gen_random_uuid(), 'PEOPLE_REIMBURSEMENT_WAITING', 'PUSH', 'Money with people',
     'A reimbursement has been waiting for a month. Tap to see it.');
