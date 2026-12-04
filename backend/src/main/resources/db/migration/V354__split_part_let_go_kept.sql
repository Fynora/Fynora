-- People spec Part 7: what "Paid in cash" and "Let go" on the person's page had closed of a part when
-- the user let the rest of it go. That much still lowers the bill; only the rest comes back to the user.
ALTER TABLE split_parts ADD COLUMN let_go_page_closed NUMERIC(15, 2) CHECK (let_go_page_closed IS NULL OR let_go_page_closed >= 0);
