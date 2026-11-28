-- The customer's own answer to "who was on the other side" (who-is-this design, 2026-11-28).
--
-- Until now counterparty_type (V142) was only ever derived from the narration. A customer can now
-- say who a payee is. The answer is stamped onto the rows and marked here, so every reader of
-- counterparty_type picks it up unchanged, and every writer (import confirm, statement refresh,
-- edits, the backfill sweep) knows to leave it alone -- the same role category_manually_set plays
-- for the category columns.
ALTER TABLE transactions
    ADD COLUMN counterparty_type_set_by_customer BOOLEAN NOT NULL DEFAULT false;

-- One answer per customer per payee key, so rows imported later arrive already answered. No
-- direction column: who someone is does not depend on which way the money moved. Only keys that
-- identify one payee (CounterpartyIdentity.identifiesOnePayee) are ever written here.
--
-- A CHECK, unlike V142's plain VARCHAR: UNKNOWN is never an answer a customer gives, and only the
-- answer service writes this table, so refusing anything else costs no forward-compatibility.
CREATE TABLE user_counterparty_answers (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users (id),
    counterparty_key  VARCHAR(120) NOT NULL,
    counterparty_type VARCHAR(32) NOT NULL
        CHECK (counterparty_type IN ('PERSON', 'BUSINESS', 'FINANCIAL_INSTITUTION', 'GOVERNMENT')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_user_counterparty_answers_user_key UNIQUE (user_id, counterparty_key)
);
