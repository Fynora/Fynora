-- Sealed passes: a customer sends a friend one question about their own bank statement, and the
-- friend's first saved statement answers it (docs/superpowers/specs/
-- 2026-12-24-sealed-pass-referral-design.md). Separate from referral codes and their counters.
--
-- The friend's name is never stored: the sender types it into their own message only.
CREATE TABLE sealed_passes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Null once a sender whose pass was already claimed deletes their account: the friend keeps it.
    sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    code VARCHAR(10) NOT NULL UNIQUE,
    question VARCHAR(20) NOT NULL CHECK (question IN ('SMALL_PAYMENTS', 'WHERE_IT_WENT', 'EATING_OUT')),
    -- Fixed when the pass is made, so a later change of plan never changes a promise already sent.
    friend_days INT NOT NULL CHECK (friend_days IN (30, 60)),
    sender_days INT NOT NULL CHECK (sender_days IN (0, 30)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Last moment to claim. A claimed pass never expires.
    expires_at TIMESTAMPTZ NOT NULL,
    -- First time only, for the admin totals.
    opened_at TIMESTAMPTZ,
    not_ready_at TIMESTAMPTZ,
    claimed_by UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    -- Kept when claimed_by is cleared by an account deletion, so the link can never be claimed again.
    claimed_at TIMESTAMPTZ,
    used_at TIMESTAMPTZ,
    statement_import_id UUID REFERENCES statement_imports(id) ON DELETE SET NULL,
    content_hash VARCHAR(64),
    friend_rewarded_at TIMESTAMPTZ,
    -- The sender's yearly limit counts these, not grants: they survive the friend's deletion.
    sender_rewarded_at TIMESTAMPTZ,
    CHECK (used_at IS NULL OR claimed_at IS NOT NULL)
);

CREATE INDEX idx_sealed_passes_sender ON sealed_passes(sender_user_id, created_at);
CREATE INDEX idx_sealed_passes_hash ON sealed_passes(content_hash) WHERE friend_rewarded_at IS NOT NULL;
CREATE INDEX idx_sealed_passes_waiting ON sealed_passes(claimed_by) WHERE claimed_by IS NOT NULL AND used_at IS NULL;

-- How long a waiting grant runs once it starts. Every grant before this was 30 days.
ALTER TABLE referral_grants ADD COLUMN days INT NOT NULL DEFAULT 30 CHECK (days > 0);
ALTER TABLE referral_grants DROP CONSTRAINT chk_referral_grants_source;
ALTER TABLE referral_grants ADD CONSTRAINT chk_referral_grants_source
    CHECK (source IN ('REFERRAL', 'ADMIN_GIFT', 'SEALED_PASS'));

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('SEALED_PASS',
     'Lets customers send a friend a sealed pass. When off, no pass can be made or claimed; passes already claimed '
     'still work.',
     false);

-- {{detail}} is one of SealedPassRewardService's fixed sentences. {{expiresAt}} is an India date
-- ("05 Mar 2027"). Never a name, a code or an amount: a push shows on the lock screen.
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'SEALED_PASS_USED', 'EMAIL', 'A pass you sent was used', '{{detail}}'),
    (gen_random_uuid(), 'SEALED_PASS_USED', 'PUSH', 'A pass you sent was used', '{{detail}}'),
    (gen_random_uuid(), 'SEALED_PASS_PLUS_STARTED', 'EMAIL', 'Your free Plus has started',
     'It runs until {{expiresAt}}. Nothing to pay and nothing to cancel.'),
    (gen_random_uuid(), 'SEALED_PASS_PLUS_STARTED', 'PUSH', 'Your free Plus has started',
     'It runs until {{expiresAt}}. Nothing to pay and nothing to cancel.');
