-- People Part 7b (docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md): "Got it" on the new
-- Insights question PART_CHECK "<credit id>|<split part id>" (is this money paying their part of a split
-- bill?). Answering "Got it" falls back to the usual question about that money.
ALTER TABLE insight_acknowledgements DROP CONSTRAINT insight_acknowledgements_kind_check;
ALTER TABLE insight_acknowledgements ADD CONSTRAINT insight_acknowledgements_kind_check CHECK (kind IN (
    'CATEGORY_HIGH', 'AMOUNT_CHANGED', 'CARD_STATEMENT_MISSING',
    'SHARE_CHECK', 'LENT_CHECK', 'PAYBACK_CHECK', 'SETTLE', 'EVERY_MONTH', 'ALWAYS_PERSON', 'LEFTOVER_CHECK',
    'REPAY_CHECK', 'SETTLE_OWED', 'PART_CHECK'));
