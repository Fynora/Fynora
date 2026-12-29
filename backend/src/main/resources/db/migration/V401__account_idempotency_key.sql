-- A repeated "Add account" (a second press after a lost reply) made a second account. The form now sends
-- one key each time it is opened, and the same key returns the account it already made. The same shape as
-- V97 for transactions, which explains why the key comes from the client and why the index covers deleted
-- rows too: a key keeps naming the same request for good.
ALTER TABLE accounts ADD COLUMN idempotency_key VARCHAR(255);

CREATE UNIQUE INDEX idx_accounts_user_idempotency_key
    ON accounts (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

COMMENT ON COLUMN accounts.idempotency_key IS
    'Client-generated identifier for one opening of the "Add account" form. Null for every account made '
    'by an import, Gmail, Bank Sync or an older app.';
