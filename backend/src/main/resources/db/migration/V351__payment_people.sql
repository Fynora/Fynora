-- "Whose payment is this?" (people spec Part 5). A payment whose bank line does not name one payee can
-- be said to be one person's: a clear payee key, or a person typed in by name (person_key 'manual:<id>',
-- named in person_settings). People reads a payment's person through these rows (PersonKeys); nothing in
-- transactions changes, and deleting a row undoes the choice. The tables every customer shares never
-- read this one.
CREATE TABLE payment_people (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    txn_id     UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    person_key VARCHAR(200) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_payment_people_txn UNIQUE (user_id, txn_id)
);
CREATE INDEX idx_payment_people_user_person ON payment_people (user_id, person_key);
