-- The gift letter: a customer given Plus by an admin sees it once on the web and once on the phone.
-- Kept on the gift, not on the device, so a new browser or a reinstall does not replay it, and so a
-- later gift plays again. Null until the letter opens there; gifts already running start as null and
-- are shown too. Always null on a referral grant.
ALTER TABLE referral_grants ADD COLUMN gift_seen_web_at TIMESTAMPTZ;
ALTER TABLE referral_grants ADD COLUMN gift_seen_phone_at TIMESTAMPTZ;

COMMENT ON COLUMN referral_grants.gift_seen_web_at IS 'When the customer first saw this ADMIN_GIFT''s letter on the web; null until then.';
COMMENT ON COLUMN referral_grants.gift_seen_phone_at IS 'When the customer first saw this ADMIN_GIFT''s letter in the phone app; null until then.';
