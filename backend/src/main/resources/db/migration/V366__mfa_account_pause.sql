-- FYN-17, PR 1: a per-account pause for two-step sign-in.
--
-- Ten wrong codes within an hour, across however many sign-in challenges they came from, pause
-- two-step sign-in for the account for an hour (AdminMfaService.verifyChallenge). The five-per-
-- challenge cap alone did not bound guessing: every fresh challenge brought five more. Null when
-- the account is not paused. Read and set only while the row is locked, so two requests cannot
-- both decide they were the tenth wrong code. A plain nullable column: the build before this one
-- never maps it, so rolling back to it needs nothing.
ALTER TABLE admin_totp_credentials ADD COLUMN paused_until TIMESTAMPTZ;
