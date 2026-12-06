-- Admin "Gift Plus" (V358): the push the customer gets the moment an admin gives the gift
-- (PlusGiftService.grant). Copy approved by Sid on 2026-12-06. PUSH only -- no EMAIL row, so a
-- request for any other channel would dead-letter; the gift email is its own admin action and is
-- sent by ResendEmailProvider directly.
--
-- {{length}} is "1 month" or "N months"; {{endsAt}} is the India date the gift ends ("05 Mar 2027",
-- ReferralGrantSweepService.EXPIRY_DATE_FORMAT, the same one the gift email uses). Nothing else:
-- a push shows on the lock screen.
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'PLUS_GIFT_GRANTED', 'PUSH',
     'You have Fynora Plus',
     'A gift from Fynora: {{length}} of Plus, free until {{endsAt}}. Nothing to pay and nothing to cancel.');
