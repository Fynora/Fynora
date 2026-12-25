-- Ask Fyn: a question that got no answer must not use up the Free plan's daily questions
-- (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md, section 11).
--
-- Set on a USER row only. NULL means the question counts: every row written before this column, an
-- answered question, and one still being answered. Otherwise why it does not count: FAILED,
-- NOT_ANSWERED or GREETING. Not constrained in SQL, as feedback is not (V202).
--
-- Older failed questions are left as they are: the limit only looks back 24 hours.
ALTER TABLE chat_messages ADD COLUMN outcome VARCHAR(20);
