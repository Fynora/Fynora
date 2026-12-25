-- Ask Fyn: before the first typed question a person is told what typing sends to the AI, and agrees to that
-- (their earlier yes to "AI features" was given before their category names and earlier questions were part of it).
--
-- fyn_notice_version: which wording they agreed to. NULL, or a version other than the current one, means they are asked
-- before the next typed question. Cleared when AI features are turned off. Nobody is backfilled: nobody has seen it.
ALTER TABLE users ADD COLUMN fyn_notice_version VARCHAR(32);
ALTER TABLE users ADD COLUMN fyn_notice_agreed_at TIMESTAMPTZ;
