-- People spec Part 7c: "Repeat every month" on a split. A repeat is copied from one bill's split; each
-- later bill that matches it (same category, and the same payee, or the same merchant when the payee key
-- names no one -- never by amount) is split the same way: SplitRepeatService saves a real bill_splits row
-- for it, so paying, letting go and undoing a part work as on any split. Equally and By parts re-divide
-- the new bill; By amount keeps each person's rupees, and a month where they add up to more than the bill
-- is not split and asked about (REPEAT_CHECK), as is one refused for any other reason. Stopping a repeat keeps the splits it already made.
--
-- ON DELETE CASCADE as bill_splits (V353); PeopleData deletes these rows on the account purge.

-- from_date: only bills dated after it are split (the bill it was set on).
CREATE TABLE split_repeats (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source_bill_txn_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    bill_category_id   UUID NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
    bill_payee_key     VARCHAR(200),
    bill_merchant      VARCHAR(300),
    from_date          DATE NOT NULL,
    mode               VARCHAR(10) NOT NULL CHECK (mode IN ('EQUAL', 'AMOUNT', 'PARTS')),
    user_parts         INT CHECK (user_parts IS NULL OR user_parts >= 0),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at         TIMESTAMPTZ,
    CHECK (bill_payee_key IS NOT NULL OR bill_merchant IS NOT NULL)
);
CREATE INDEX idx_split_repeats_user ON split_repeats (user_id);

-- One person's part of a repeat. person_key is read through PayeeJoins and carried by PayeeKeyCarry.
CREATE TABLE split_repeat_parts (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repeat_id  UUID NOT NULL REFERENCES split_repeats (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    person_key VARCHAR(200) NOT NULL,
    position   INT NOT NULL,
    amount     NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    parts      INT CHECK (parts IS NULL OR parts > 0)
);
CREATE INDEX idx_split_repeat_parts_repeat ON split_repeat_parts (repeat_id);
CREATE INDEX idx_split_repeat_parts_user ON split_repeat_parts (user_id);

-- Every bill a repeat has looked at, so it never looks twice: SPLIT (it split it, or it was the bill the
-- repeat was set on), HAND (the user had split it already), DIDNT_FIT (By amount came to more than the bill),
-- REFUSED (the split was refused for another reason, such as a typed-in person no longer having a name).
-- An undone split stays here, so the bill is not split again.
CREATE TABLE split_repeat_bills (
    repeat_id   UUID NOT NULL REFERENCES split_repeats (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bill_txn_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    outcome     VARCHAR(10) NOT NULL CHECK (outcome IN ('SPLIT', 'HAND', 'DIDNT_FIT', 'REFUSED')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (repeat_id, bill_txn_id)
);
CREATE INDEX idx_split_repeat_bills_user ON split_repeat_bills (user_id);

-- The repeat that made this split; null for a split the user made.
ALTER TABLE bill_splits ADD COLUMN repeat_id UUID REFERENCES split_repeats (id) ON DELETE SET NULL;

-- "Got it" on REPEAT_CHECK "<bill id>": a repeat could not split this bill.
ALTER TABLE insight_acknowledgements DROP CONSTRAINT insight_acknowledgements_kind_check;
ALTER TABLE insight_acknowledgements ADD CONSTRAINT insight_acknowledgements_kind_check CHECK (kind IN (
    'CATEGORY_HIGH', 'AMOUNT_CHANGED', 'CARD_STATEMENT_MISSING',
    'SHARE_CHECK', 'LENT_CHECK', 'PAYBACK_CHECK', 'SETTLE', 'EVERY_MONTH', 'ALWAYS_PERSON', 'LEFTOVER_CHECK',
    'REPAY_CHECK', 'SETTLE_OWED', 'PART_CHECK', 'REPEAT_CHECK'));
