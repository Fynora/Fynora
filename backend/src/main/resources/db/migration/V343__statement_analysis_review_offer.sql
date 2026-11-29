-- A statement Fynora could not read, uploaded with a password the customer did not let it keep,
-- goes to the synchronous path, which keeps nothing. For such a file both apps offer to keep the
-- password and send it to the team instead. Until now nothing recorded whether that offer was
-- made or taken, so a stuck customer and a declined offer looked the same.
--
-- review_offered_at: the failure met the apps' rule for the offer (an unread statement layout, a
--   password given, and a queue that keeps passwords on this deployment). Recorded by the server
--   from the same inputs the apps use; an app too old to have the offer shows the old message.
-- review_offer_client: which app and build the failure went back to ("MOBILE_ANDROID 1.2.2",
--   "WEB 1a2b3c4"), from its own X-Client-Platform / X-App-Version headers. What tells an offer
--   the app showed from one an old build could not: phone builds before 2026-10-04 lack the offer,
--   and builds either side of that date both call themselves 1.0.0.
-- review_offer_accepted_at: the same customer then queued the same file (same content_hash) with
--   its password kept, within a day of the offer.
ALTER TABLE statement_analysis_sessions
    ADD COLUMN review_offered_at TIMESTAMPTZ,
    ADD COLUMN review_offer_client VARCHAR(48),
    ADD COLUMN review_offer_accepted_at TIMESTAMPTZ;
