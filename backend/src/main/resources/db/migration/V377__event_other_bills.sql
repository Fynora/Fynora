-- People spec Part 16 (trips and events), PR 3: a bill someone else paid, typed by the user ("Priya paid
-- the dinner"). No bank row exists for it. Only the user's own part opens anything: money the user owes the
-- payer. The payer's own part is the total less every stored part, and is never stored.
CREATE TABLE event_other_bills (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id    UUID NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    payer_key   VARCHAR(200) NOT NULL,
    bill_date   DATE NOT NULL,
    total       NUMERIC(15, 2) NOT NULL CHECK (total > 0),
    note        VARCHAR(60) NOT NULL,
    category_id UUID REFERENCES categories (id) ON DELETE SET NULL,
    mode        VARCHAR(10) NOT NULL CHECK (mode IN ('EQUAL', 'AMOUNT', 'PARTS')),
    payer_parts INT CHECK (payer_parts IS NULL OR payer_parts > 0),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_event_other_bills_event ON event_other_bills (event_id);
CREATE INDEX idx_event_other_bills_user ON event_other_bills (user_id);

-- One part per person other than the payer. person_key NULL: the user's own part, at most one per bill.
CREATE TABLE event_other_bill_parts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    other_bill_id UUID NOT NULL REFERENCES event_other_bills (id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    person_key    VARCHAR(200),
    position      INT NOT NULL,
    amount        NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    -- No unique (bill, person), as split_parts has none: a payee key change (PayeeKeyCarry) can make two
    -- people on one bill the same person, and the carry must not fail. The service refuses one person twice.
    parts         INT CHECK (parts IS NULL OR parts > 0)
);
CREATE UNIQUE INDEX uq_event_other_bill_parts_user_part ON event_other_bill_parts (other_bill_id) WHERE person_key IS NULL;
CREATE INDEX idx_event_other_bill_parts_bill ON event_other_bill_parts (other_bill_id);
CREATE INDEX idx_event_other_bill_parts_user ON event_other_bill_parts (user_id);
