-- People Part 17 PR 1 (Sid, 2026-12-10): pushes about money with people.

-- When Part 17 went live. Sid: reminders cover only what happens after launch, so nobody gets a run of
-- daily pushes about old balances; every People push ignores anything before this instant.
CREATE TABLE people_push_start (
    id         SMALLINT PRIMARY KEY CHECK (id = 1),
    started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO people_push_start (id) VALUES (1);

-- At most one People push per user per Indian day. Claimed in the same transaction that queues the
-- push; notification_key says which push held the day.
CREATE TABLE people_push_days (
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day              DATE NOT NULL,
    notification_key VARCHAR(200) NOT NULL,
    PRIMARY KEY (user_id, day)
);

-- Lock-screen wording: no friend's name, no amount (D10).
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'PEOPLE_UPLOAD_NEWS', 'PUSH',
     'Money with people',
     'Your latest statement has news about money with people. Tap to see it.');
