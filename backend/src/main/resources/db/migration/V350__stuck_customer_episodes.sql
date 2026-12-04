-- A customer stuck on an upload: the same file failed to read for them at least 3 times within
-- 10 minutes, and they had imported nothing since the first of those failures
-- (StuckCustomerService). One row per episode. It puts the customer on the admin "Needs a
-- decision" page and sends one email when it opens, not one per upload.
--
-- An episode stays open until an admin marks it handled (closed_by names who). One the customer
-- got past by importing anything is left out of the list as soon as that import exists, and is
-- closed as IMPORTED when the same file makes them stuck again (counting only failures after
-- their latest import).
--
-- At most one open episode per customer and file: the unique index is what makes the alert go out
-- once even when two failed uploads are recorded at the same moment.
--
-- Personal-data handling: content_hash is the same value as statement_analysis_sessions.content_hash
-- (hex SHA-256 of the file as uploaded). Account deletion anonymizes users rather than deleting
-- them, so AccountPurgeSweepService deletes these rows itself; the CASCADE covers a user row that
-- is deleted outright.
CREATE TABLE stuck_customer_episodes (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    content_hash       VARCHAR(64)  NOT NULL,
    first_failed_at    TIMESTAMPTZ  NOT NULL,
    detected_at        TIMESTAMPTZ  NOT NULL,
    detected_reference VARCHAR(24)  NOT NULL,
    closed_at          TIMESTAMPTZ,
    close_reason       VARCHAR(16)  CHECK (close_reason IN ('HANDLED', 'IMPORTED')),
    closed_by          UUID         REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT ck_stuck_customer_closed CHECK ((closed_at IS NULL) = (close_reason IS NULL))
);

CREATE UNIQUE INDEX ux_stuck_customer_open ON stuck_customer_episodes (user_id, content_hash)
    WHERE closed_at IS NULL;

CREATE INDEX ix_stuck_customer_user ON stuck_customer_episodes (user_id);
