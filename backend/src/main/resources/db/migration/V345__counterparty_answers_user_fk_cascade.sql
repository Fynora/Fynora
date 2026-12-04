-- V341 gave user_counterparty_answers.user_id a plain REFERENCES users (id), which defaults to
-- NO ACTION: the same gap V106, V157, V165 and V236_1 fixed for earlier tables, caught by
-- e2e/tests/workflow/isolation.spec.ts ("records which user_id foreign keys still block account
-- deletion") on the nightly full E2E run.
--
-- The answers are the user's own choices, not an audit trail that must outlive them. The account
-- purge already deletes them explicitly (AccountPurgeSweepService.purgeOne); this makes a raw
-- DELETE FROM users agree with it.
ALTER TABLE user_counterparty_answers DROP CONSTRAINT user_counterparty_answers_user_id_fkey;
ALTER TABLE user_counterparty_answers ADD CONSTRAINT user_counterparty_answers_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;
