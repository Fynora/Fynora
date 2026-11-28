-- People Part 3 (docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md): paying back what you
-- borrowed.
--
-- A cash settle can now close either side. FALSE (every existing row): they paid the user back in cash,
-- closing what they owed. TRUE: the user paid them in cash, closing what the user owed. A flag rather
-- than a new direction, so the history still reads CASH_SETTLED for apps that don't know the side.
ALTER TABLE loan_entries ADD COLUMN cash_from_user BOOLEAN NOT NULL DEFAULT FALSE;

-- "Got it" on the two new Insights questions: REPAY_CHECK "<transaction id>" (paying back what you
-- borrowed?) and SETTLE_OWED "<person key>|<newest entry id>" (you owe them; paid in cash?).
ALTER TABLE insight_acknowledgements DROP CONSTRAINT insight_acknowledgements_kind_check;
ALTER TABLE insight_acknowledgements ADD CONSTRAINT insight_acknowledgements_kind_check CHECK (kind IN (
    'CATEGORY_HIGH', 'AMOUNT_CHANGED', 'CARD_STATEMENT_MISSING',
    'SHARE_CHECK', 'LENT_CHECK', 'PAYBACK_CHECK', 'SETTLE', 'EVERY_MONTH', 'ALWAYS_PERSON', 'LEFTOVER_CHECK',
    'REPAY_CHECK', 'SETTLE_OWED'));
