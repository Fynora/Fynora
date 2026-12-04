-- "These are the same payee" (payee joins design, 2026-12-01). A bank prints one payee in more than
-- one way, and Fynora gives each its own counterparty key; the customer joins them here. Payments
-- keep the key their narration gives: every per-customer reader maps keys through these rows when it
-- reads (PayeeJoins), so deleting a row undoes the join, and nothing the customer said under either
-- key is copied or lost. The tables every customer shares never read this one.
--
-- Joins can chain (a to b, b to c); readers follow a chain to its end. Only keys that identify one
-- payee are ever written. who_type is the "who is this?" answer given while joining, kept here so
-- undoing the join takes it away and leaves each key's own answer as it was.
CREATE TABLE payee_joins (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    payee_key  VARCHAR(200) NOT NULL,
    main_key   VARCHAR(200) NOT NULL,
    who_type   VARCHAR(32)
        CHECK (who_type IN ('PERSON', 'BUSINESS', 'FINANCIAL_INSTITUTION', 'GOVERNMENT')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_payee_joins_user_key UNIQUE (user_id, payee_key),
    CONSTRAINT ck_payee_joins_not_itself CHECK (payee_key <> main_key)
);
CREATE INDEX idx_payee_joins_user_main ON payee_joins (user_id, main_key);
