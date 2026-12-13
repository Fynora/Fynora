-- People spec Part 16 (trips and events), PR 1: an event groups the user's own payments ("Goa trip").
-- An event only groups and adds up; it changes no figure anywhere else.
CREATE TABLE events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       VARCHAR(60) NOT NULL,
    start_date DATE,
    end_date   DATE,
    status     VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FINISHED', 'ARCHIVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_events_user ON events (user_id);

-- A payment is in at most one event.
CREATE TABLE event_bills (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id    UUID NOT NULL REFERENCES events (id) ON DELETE CASCADE,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bill_txn_id UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_event_bills_bill UNIQUE (bill_txn_id)
);
CREATE INDEX idx_event_bills_event ON event_bills (event_id);
CREATE INDEX idx_event_bills_user ON event_bills (user_id);
