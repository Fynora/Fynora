-- Admin "Gift Plus": a free stretch of Plus an admin gives one customer, ending on its own.
--
-- Reuses referral_grants (V207) rather than a new table: EntitlementService already counts an
-- ACTIVE grant there as the customer's plan, the admin Users list already shows it, and
-- ReferralGrantSweepService already moves it to EXPIRED once expires_at passes. A gift is written
-- straight to ACTIVE with its own expires_at; the sweep never activates it (it only activates
-- PENDING rows), so a gift's length is whatever the admin chose, not the sweep's fixed 30 days.
--
-- source tells the two kinds apart, so the customer's Referrals page lists only what referrals
-- earned. Every existing row is a referral grant, hence the default.
ALTER TABLE referral_grants ADD COLUMN source VARCHAR(20) NOT NULL DEFAULT 'REFERRAL';
ALTER TABLE referral_grants ADD CONSTRAINT chk_referral_grants_source
    CHECK (source IN ('REFERRAL', 'ADMIN_GIFT'));

-- The admin who gave a gift. Null for every referral grant. SET NULL, not CASCADE: purging the
-- admin's own account must not take a customer's running gift with it (the audit row still names
-- the admin).
ALTER TABLE referral_grants ADD COLUMN granted_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- When the gift email was sent. Claimed with a conditional UPDATE before the send, so a double
-- click sends one email, not two; cleared again if the send fails.
ALTER TABLE referral_grants ADD COLUMN gift_email_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN referral_grants.source IS
    'REFERRAL (earned by referrals) or ADMIN_GIFT (given by an admin) -- see ReferralGrant.SOURCE_*.';
COMMENT ON COLUMN referral_grants.granted_by IS 'The admin who gave an ADMIN_GIFT grant; null for referral grants.';
COMMENT ON COLUMN referral_grants.gift_email_sent_at IS 'When the ADMIN_GIFT email went out; null until then.';
