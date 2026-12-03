-- Relationships in People (docs/superpowers/specs/2026-11-28-people-relationships-design.md).
--
-- 1. The tag a customer gives a person. family stays and is kept in step by the service: true exactly
--    when the tag is one of the family tags, so every reader of family keeps working unchanged.
ALTER TABLE person_settings
    ADD COLUMN relationship VARCHAR(20)
        CHECK (relationship IN ('SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'RELATIVE',
                                'FRIEND', 'FLATMATE', 'COLLEAGUE',
                                'LANDLORD', 'TUTOR', 'DOCTOR',
                                'COOK', 'MAID', 'DRIVER', 'GARDENER', 'WATCHMAN', 'DHOBI',
                                'OTHER'));

-- Everyone already marked family becomes a Relative: the family tags all behave alike, and Relative
-- claims nothing more about who they are.
UPDATE person_settings SET relationship = 'RELATIVE' WHERE family;

-- 2. Each payment a service tag re-filed, with the category choice it had before (the fields of
--    Transaction.CategoryChoice, as V292 keeps them for a let-go), so Undo can put it back and a later
--    tag can find the rows the earlier tag filed.
CREATE TABLE person_relationship_filings (
    id                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    person_key                   VARCHAR(200) NOT NULL,
    relationship                 VARCHAR(20) NOT NULL,
    txn_id                       UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    category_id                  UUID NOT NULL,
    before_category_id           UUID,
    before_category_manually_set BOOLEAN NOT NULL,
    before_needs_category_review BOOLEAN NOT NULL,
    before_decision_source       VARCHAR(30),
    before_decision_rule_id      UUID,
    before_decision_confidence   INTEGER,
    created_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_person_relationship_filings_person ON person_relationship_filings (user_id, person_key);

-- 3. The payee's saved category (user_merchant_category_resolution, money out) as it was before the
--    latest tag, so Undo can put it back or remove a pin the tag created.
CREATE TABLE person_relationship_pin_backups (
    user_id              UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    person_key           VARCHAR(200) NOT NULL,
    existed              BOOLEAN NOT NULL,
    previous_category_id UUID,
    previous_chosen_by_user BOOLEAN,
    previous_resolved_at TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, person_key)
);

-- 4. Household help: where Cook, Maid, Driver, Gardener, Watchman and Dhobi file (Sid 2026-11-28: one
--    category, not one per role). Same pattern as V123/V247: lower(name) in NOT EXISTS, because
--    uq_categories_user_name_ci would otherwise abort the migration and stop the backend booting; a
--    customer's own category of that name is kept exactly as it is.
INSERT INTO categories (id, user_id, name, is_system, icon, color)
SELECT gen_random_uuid(), u.id, 'Household help', true, 'home', 'teal'
FROM users u
WHERE NOT EXISTS (
    SELECT 1 FROM categories c
    WHERE c.user_id = u.id AND lower(c.name) = 'household help'
);
