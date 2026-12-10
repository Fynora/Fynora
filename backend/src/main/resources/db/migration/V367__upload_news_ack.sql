-- People Part 15: "Got it" on the after-upload card, UPLOAD_NEWS "<statement import id>". The next upload
-- has a new key, so its card shows again.
ALTER TABLE insight_acknowledgements DROP CONSTRAINT insight_acknowledgements_kind_check;
ALTER TABLE insight_acknowledgements ADD CONSTRAINT insight_acknowledgements_kind_check CHECK (kind IN (
    'CATEGORY_HIGH', 'AMOUNT_CHANGED', 'CARD_STATEMENT_MISSING',
    'SHARE_CHECK', 'LENT_CHECK', 'PAYBACK_CHECK', 'SETTLE', 'EVERY_MONTH', 'ALWAYS_PERSON', 'LEFTOVER_CHECK',
    'REPAY_CHECK', 'SETTLE_OWED', 'PART_CHECK', 'REPEAT_CHECK', 'UPLOAD_NEWS'));
