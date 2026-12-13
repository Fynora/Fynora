-- "Why did you stop your paid plan?" (spec: docs/superpowers/specs/2026-12-12-subscription-exit-survey-design.md)
--
-- One row per customer per paid plan that ended, written by SubscriptionExitSurveyFinder from records that
-- already exist. It holds the whole life of one survey: when it was shown, put off and answered. The server owns
-- that state, so web and phone cannot each ask.
--
-- paid_until is the day the paid period ended (subscriptions.renewal_date when the row was written). It stays the
-- original paid date even if free Plus follows. A plan bought again and ended again has another date, so it gets a
-- row of its own.
--
-- ended_reason is what our own records say; reason is what the customer picked. Kept apart on purpose: a failed
-- payment on record is not always why the customer left.
--
-- No CHECK on ended_reason, provider or reason, for the reason FeedbackEntry.Context gives: these lists grow, and
-- the values are validated in code (SubscriptionExitSurvey).
--
-- ON DELETE CASCADE, but AccountPurgeSweepService deletes these rows explicitly: it anonymizes the users row rather
-- than deleting it, so the cascade never fires on that path.
CREATE TABLE subscription_exit_surveys (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paid_until         DATE NOT NULL,
    plan_code          VARCHAR(30),
    billing_cycle      VARCHAR(10),
    provider           VARCHAR(20) NOT NULL,
    ended_reason       VARCHAR(30) NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    first_shown_at     TIMESTAMPTZ,
    shown_count        SMALLINT NOT NULL DEFAULT 0,
    dismissed_count    SMALLINT NOT NULL DEFAULT 0,
    last_dismissed_at  TIMESTAMPTZ,
    answered_at        TIMESTAMPTZ,
    reason             VARCHAR(30),
    comment            VARCHAR(1000),
    answer_platform    VARCHAR(20),
    answer_app_version VARCHAR(32),
    CONSTRAINT subscription_exit_surveys_one_per_ending UNIQUE (user_id, paid_until),
    CONSTRAINT subscription_exit_surveys_at_most_two CHECK (shown_count BETWEEN 0 AND 2
        AND dismissed_count BETWEEN 0 AND shown_count),
    CONSTRAINT subscription_exit_surveys_answer_has_reason CHECK ((answered_at IS NULL) = (reason IS NULL))
);
-- The UNIQUE index leads with user_id, which covers the customer's own lookups and the purge. This one is for the
-- admin page's date range.
CREATE INDEX idx_subscription_exit_surveys_paid_until ON subscription_exit_surveys(paid_until);

-- What is left of a row once SubscriptionExitSurveyRetentionSweep deletes it after 12 months: plain counts, so the
-- admin page keeps its history. No customer, no plan, no store and nothing finer than the year the plan ended, so a
-- count cannot be matched back to one person's billing record. measure is ELIGIBLE, SEEN, RESPONSES or a reason.
CREATE TABLE subscription_exit_survey_totals (
    ended_year SMALLINT NOT NULL,
    measure    VARCHAR(30) NOT NULL,
    total      BIGINT NOT NULL,
    PRIMARY KEY (ended_year, measure)
);

-- Store purchases never write a payments row; their events are the only record that a customer paid. The finder
-- reads one customer's events at a time.
CREATE INDEX idx_webhook_events_revenuecat_user ON webhook_events ((payload ->> 'app_user_id'))
    WHERE provider = 'REVENUECAT';

INSERT INTO feature_flags (key, description, enabled) VALUES
    ('SUBSCRIPTION_EXIT_SURVEY',
     'Asks customers whose paid plan has ended why they did not continue, in a card on the dashboard. When off, no '
     'one is asked and no reminder is shown.',
     false);
