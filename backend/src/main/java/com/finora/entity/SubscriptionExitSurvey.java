package com.finora.entity;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * One row of {@code subscription_exit_surveys} (V375): one customer, one paid plan that ended, and the whole life of
 * the question "why didn't you continue?" for that ending.
 *
 * <p>A record read and written with plain SQL ({@code SubscriptionExitSurveyRepository}) rather than a JPA entity,
 * because every change to it must be a single conditional UPDATE: two devices showing the same card must not each use
 * up a showing, and a repeated answer must not land twice.
 *
 * <p>{@link EndedReason} is what our records say. {@link Reason} is what the customer picked. They are never merged: a
 * failed payment on record is not always why the customer left.
 */
public record SubscriptionExitSurvey(
        UUID id, UUID userId, LocalDate paidUntil, String planCode, String billingCycle, Provider provider,
        EndedReason endedReason, Instant createdAt, Instant firstShownAt, int shownCount, int dismissedCount,
        Instant lastDismissedAt, Instant answeredAt, Reason reason, String comment, ClientPlatform answerPlatform,
        String answerAppVersion) {

    /** Where the plan was bought. */
    public enum Provider { RAZORPAY, GOOGLE_PLAY, APP_STORE }

    /** Why the paid plan ended, as our own records have it. */
    public enum EndedReason {
        /** The customer turned renewal off and the paid period ran out. */
        RENEWAL_TURNED_OFF,
        /** The provider gave up charging the customer's payment method. */
        PAYMENT_FAILED,
        /** The last charge was given back. */
        REFUNDED,
        /** Our records do not say. */
        UNKNOWN
    }

    /** What the customer can pick, in the order the apps show it. The wording is in each client. */
    public enum Reason {
        TOO_EXPENSIVE, NOT_USED_ENOUGH, MISSING_FEATURE, TECHNICAL_ISSUES, PAYMENT_FAILED, SHORT_TERM_NEED,
        SWITCHED_APP, OTHER
    }
}
