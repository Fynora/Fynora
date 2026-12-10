-- A phone verification proves the phone once (security review FYN-09, second part).
--
-- Firebase hands the app a token after the code is entered, and the token stays valid for an hour.
-- The server already refuses one whose code was entered more than ten minutes ago
-- (FirebasePhoneVerificationProvider.MAX_AGE), but inside those ten minutes the same token could
-- be sent again and again, and phone sign-in accepts it as a whole sign-in. Each successful use is
-- now written here, and a second use of the same proof is refused.
--
-- proof_key: a SHA-256 of the Firebase user and the moment the code was entered, so every token
--            from one code entry shares it and a new code entry gets a new one. Holds no phone
--            number and no token.
-- used_at:   when it was used. A row is only needed while its token could still pass the ten-minute
--            check, so rows older than an hour are deleted the next time a proof is spent.
CREATE TABLE used_phone_proofs (
    proof_key VARCHAR(64) PRIMARY KEY,
    used_at   TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_used_phone_proofs_used_at ON used_phone_proofs (used_at);
