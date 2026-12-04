-- An admin asked a customer stuck on an upload (V350) to send their statement again
-- (StuckCustomerResendService): one row per email asked for. It backs the limit of one request per
-- customer and file, or customer and layout, every 7 days, and the "asked on" line on the
-- "Needs a decision" row.
--
-- reason is the admin's own words, for the team; the customer never sees it. The audit row
-- (IMPORT_RESEND_REQUESTED) records the same request with the customer as subjectUserId, which is
-- what puts it on the customer's admin page.
--
-- Personal-data handling: content_hash is the same value as stuck_customer_episodes.content_hash.
-- Account deletion anonymizes users rather than deleting them, so AccountPurgeSweepService deletes
-- these rows itself (StuckCustomerService.forgetUser); the CASCADE covers a user row that is
-- deleted outright.
CREATE TABLE import_resend_requests (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    episode_id         UUID         REFERENCES stuck_customer_episodes (id) ON DELETE SET NULL,
    content_hash       VARCHAR(64)  NOT NULL,
    layout_fingerprint VARCHAR(64),
    requested_by       UUID         REFERENCES users (id) ON DELETE SET NULL,
    reason             VARCHAR(500) NOT NULL,
    requested_at       TIMESTAMPTZ  NOT NULL
);

CREATE INDEX ix_import_resend_requests_user ON import_resend_requests (user_id, requested_at DESC);
CREATE INDEX ix_import_resend_requests_episode ON import_resend_requests (episode_id);

-- NotificationType.IMPORT_RESEND_REQUESTED. The EMAIL row is what the outbox renders and stores;
-- the email itself is built as branded HTML by EmailProvider.sendResendRequestEmail from
-- ResendRequestEmail, whose subject this title matches. Email only: no PUSH row.
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'IMPORT_RESEND_REQUESTED', 'EMAIL',
     'Let''s get your statement into Fynora',
     'Your statement upload didn''t go through. Choose the same statement in Fynora''s Import, and '
     'when you see "We''d like to take a closer look", tap Keep password and send for review. '
     'We''ll check it within 48 hours.');
