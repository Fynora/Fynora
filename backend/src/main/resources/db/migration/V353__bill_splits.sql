-- Split a bill (people spec Part 7). A split says what each person owes of one of the user's bills;
-- PeopleLedger reads it at read time: each part lowers the bill and opens that person's balance on the
-- bill's day, and a payment closes the part. Nothing in transactions or any other table changes, and
-- deleting the split undoes all of it (its parts and payments go with it).
--
-- ON DELETE CASCADE to users and transactions, as share_links (V281): the account purge anonymizes the
-- users row, so PeopleData deletes these rows itself. A bill or credit that is superseded or a duplicate
-- stays here and PeopleLedger ignores it.

-- mode: how the user divided it (EQUAL, AMOUNT, PARTS); the amounts are always stored. user_parts: the
-- user's own parts in PARTS mode, null otherwise.
CREATE TABLE bill_splits (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bill_txn_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    mode        VARCHAR(10) NOT NULL CHECK (mode IN ('EQUAL', 'AMOUNT', 'PARTS')),
    user_parts  INT CHECK (user_parts IS NULL OR user_parts >= 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_bill_splits_bill UNIQUE (bill_txn_id)
);
CREATE INDEX idx_bill_splits_user ON bill_splits (user_id);

-- One person's part. person_key is read through PayeeJoins like every other person key, and carried by
-- PayeeKeyCarry. position: the order parts are counted in when shares leave less of the bill than they
-- add up to. let_go_at: the user let the unpaid rest go; it goes back into their own share.
CREATE TABLE split_parts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    split_id   UUID NOT NULL REFERENCES bill_splits (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    person_key VARCHAR(200) NOT NULL,
    position   INT NOT NULL,
    amount     NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    parts      INT CHECK (parts IS NULL OR parts > 0),
    let_go_at  TIMESTAMPTZ
);
CREATE INDEX idx_split_parts_split ON split_parts (split_id);
CREATE INDEX idx_split_parts_user_person ON split_parts (user_id, person_key);

-- Money that paid a part: a credit (counted for what is left of it beside its shares) or, with no
-- credit, cash on the day it was saved.
CREATE TABLE split_payments (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    part_id       UUID NOT NULL REFERENCES split_parts (id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    credit_txn_id UUID REFERENCES transactions (id) ON DELETE CASCADE,
    amount        NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_split_payments_part_credit UNIQUE (part_id, credit_txn_id)
);
CREATE INDEX idx_split_payments_part ON split_payments (part_id);
CREATE INDEX idx_split_payments_user ON split_payments (user_id);
CREATE INDEX idx_split_payments_credit ON split_payments (credit_txn_id);
