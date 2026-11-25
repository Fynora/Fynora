-- How often a customer changed a category a global rule had set (Global Rules admin page).
-- Counted from this migration on: when a customer changes such a category the transaction becomes
-- MANUAL and forgets the rule (decision_rule_id is cleared), so no earlier change can be counted.
-- The page reads this migration's installed_on from flyway_schema_history as "counted since".
ALTER TABLE category_rules ADD COLUMN override_count BIGINT NOT NULL DEFAULT 0;
ALTER TABLE category_rules ADD COLUMN last_overridden_at TIMESTAMPTZ;
