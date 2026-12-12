-- FYN-05 phase 2a (owner's yes 2026-12-12): one random data key per customer, per purpose.
-- Each key is stored wrapped (AES-256-GCM) under the master key, whose id sits in encryption_key_id so
-- the existing re-key sweep rewraps these rows when the master rotates. Nothing uses these keys yet.
-- Deleting the customer deletes their keys, which makes anything encrypted under them unreadable.
CREATE TABLE user_data_keys (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose           VARCHAR(16) NOT NULL CHECK (purpose IN ('ROW')),
    key_version       INTEGER NOT NULL CHECK (key_version >= 1),
    wrapped_key       BYTEA NOT NULL,
    encryption_key_id VARCHAR(64) NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_user_data_keys_user_purpose_version UNIQUE (user_id, purpose, key_version)
);
