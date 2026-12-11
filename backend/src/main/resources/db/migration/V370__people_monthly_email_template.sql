-- People Part 17 PR 3 (Sid, 2026-12-11): the monthly "With people" email, off unless the user turns it on.
-- The outbox renders a stored template for every request; this one holds no names or amounts. The email
-- itself is built from People data when it is sent (PeopleMonthlyEmail) and replaces this copy.
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'PEOPLE_MONTHLY', 'EMAIL', 'Your month with people',
     'Your monthly summary of money with people is ready.');
