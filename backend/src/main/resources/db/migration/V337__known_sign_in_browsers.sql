-- Browsers an account has already signed in on (KnownSignInBrowsers).
--
-- V332's "New sign-in to your Fynora account" alert went out on every sign-in, because the server
-- had no way to tell a returning browser from a new one: it only had labels such as "Chrome" on
-- "Mac", which anyone on the same kind of browser shares, and the IP address, which changes on its
-- own (IPv6 privacy addresses, mobile networks). An owner signing in several times a day on their
-- own laptop got an email every time.
--
-- Each browser that signs in is now given a random token in an HttpOnly cookie. Only its SHA-256
-- hash is kept here, against the account it signed in to. A sign-in that presents a token this
-- account already has a row for, used within the last 30 days, is the same browser and is not
-- alerted. Anything else -- another browser, another device, cleared cookies, a token older than
-- the window -- is alerted as before.
--
-- No IP address, user agent or other label is stored: the row exists only to recognise the token.
-- session_id is the session the browser's latest sign-in created, so signing that session out from
-- Settings also forgets the browser.
CREATE TABLE known_sign_in_browsers (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash         VARCHAR(64) NOT NULL,
    session_id         UUID,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_sign_in_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_known_sign_in_browsers_user_token UNIQUE (user_id, token_hash)
);

CREATE INDEX idx_known_sign_in_browsers_user_session ON known_sign_in_browsers (user_id, session_id);
