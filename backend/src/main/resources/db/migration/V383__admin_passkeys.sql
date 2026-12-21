-- Passkeys for admin-portal accounts (Sid, 2026-12-21): sign in with a passkey instead of the
-- password and authenticator code, which stay as the way back in if a device is lost.
--
-- admin_passkeys holds one row per passkey: the public key the browser's authenticator made, the
-- credential id it names it by, and the signature counter WebAuthn uses to spot a copied key. No
-- secret is stored; the private key never leaves the device.
CREATE TABLE admin_passkeys (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credential_id     BYTEA        NOT NULL,
    public_key_cose   BYTEA        NOT NULL,
    signature_count   BIGINT       NOT NULL DEFAULT 0,
    -- The WebAuthn user handle the passkey was made for: the account id's 16 bytes.
    user_handle       BYTEA        NOT NULL,
    name              VARCHAR(60)  NOT NULL,
    backup_eligible   BOOLEAN      NOT NULL DEFAULT FALSE,
    backed_up         BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    last_used_at      TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_admin_passkeys_credential_id ON admin_passkeys (credential_id);
CREATE INDEX idx_admin_passkeys_user_id ON admin_passkeys (user_id);

-- One row per passkey ceremony in progress (adding a passkey, or signing in with one): the
-- challenge the server sent, kept until the browser answers. Single use, and short-lived.
CREATE TABLE passkey_ceremonies (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind          VARCHAR(16)  NOT NULL CHECK (kind IN ('REGISTER', 'SIGN_IN')),
    -- The account adding a passkey; null for a sign-in, where the passkey says who it is.
    user_id       UUID         REFERENCES users (id) ON DELETE CASCADE,
    request_json  TEXT         NOT NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    expires_at    TIMESTAMPTZ  NOT NULL,
    used_at       TIMESTAMPTZ
);

CREATE INDEX idx_passkey_ceremonies_expires_at ON passkey_ceremonies (expires_at);
