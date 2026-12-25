-- The new Insights page (docs/superpowers/specs/2026-12-24-insights-redesign-design.md, section 13).
--
-- Three new findings a customer can mark "Got it":
--   EQUAL_PAYMENTS  "<account id>|<payee, lower-cased>|<date>|<amount>"
--   BANK_CHARGE     "<account id>|<yyyy-MM>|<amount>"
--   PRICE_CHANGE    "<payee, lower-cased>|<date>|<amount>"
-- Never a payment's id: "Update statements" can replace a payment, and an answered finding must stay answered.
ALTER TABLE insight_acknowledgements DROP CONSTRAINT insight_acknowledgements_kind_check;
ALTER TABLE insight_acknowledgements ADD CONSTRAINT insight_acknowledgements_kind_check CHECK (kind IN (
    'CATEGORY_HIGH', 'AMOUNT_CHANGED', 'CARD_STATEMENT_MISSING',
    'SHARE_CHECK', 'LENT_CHECK', 'PAYBACK_CHECK', 'SETTLE', 'EVERY_MONTH', 'ALWAYS_PERSON', 'LEFTOVER_CHECK',
    'REPAY_CHECK', 'SETTLE_OWED', 'PART_CHECK', 'REPEAT_CHECK', 'UPLOAD_NEWS',
    'EQUAL_PAYMENTS', 'BANK_CHARGE', 'PRICE_CHANGE'));

-- "Check later". Its own table, not another value above: installed apps hide every row they find in the
-- "Got it" list, so a row kept for later would vanish for them. The kinds are checked by the server only
-- (InsightSavedRowDto); a row whose kind or key no longer matches anything is simply never shown.
--
-- ON DELETE CASCADE as insight_acknowledgements; the account purge deletes these rows itself, because it
-- anonymizes the users row rather than deleting it (AccountPurgeSweepService).
CREATE TABLE insight_saved_rows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(40) NOT NULL,
    item_key VARCHAR(300) NOT NULL,
    saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, kind, item_key)
);

-- Usage of the new page: that it happened on a day, never an amount, a name or which row. One row per user,
-- event and day, as the import moments (V275).
ALTER TABLE import_funnel_days DROP CONSTRAINT import_funnel_days_event_valid;
ALTER TABLE import_funnel_days ADD CONSTRAINT import_funnel_days_event_valid CHECK (event IN (
    'IMPORT_SCREEN_OPENED', 'FILE_CHOSEN', 'REVIEW_OPENED',
    'INSIGHTS_OPENED', 'INSIGHTS_CATEGORY_OPENED', 'INSIGHTS_PAYMENTS_OPENED', 'INSIGHTS_ROW_DONE',
    'INSIGHTS_ROW_UNDONE', 'INSIGHTS_ROW_SAVED', 'INSIGHTS_QUESTION_TAPPED', 'INSIGHTS_IMPORT_TAPPED'));

-- Off: each can be wrong about someone's bank or shop, so its matches are read by hand first.
INSERT INTO feature_flags (key, description, enabled) VALUES
    ('INSIGHT_EQUAL_PAYMENTS', 'Insights: point out two equal payments to one shop on one day', false),
    ('INSIGHT_BANK_CHARGES', 'Insights: add up what the bank took in charges in a month', false);
