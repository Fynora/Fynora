package com.finora.activation;

/**
 * The furthest step a signup reached on the way to a first statement (Gate 2a spec §3). The
 * declaration order is the rank: a user counts at the highest step whose fact holds, and the
 * activation page shows the columns in this order.
 */
public enum FunnelStep {
    SIGNED_UP,
    /** The phone number was confirmed. Nothing else in the app opens before it. */
    PHONE_VERIFIED,
    /** The consent step (V302): the Terms accepted and the AI question answered, yes or no. */
    CONSENT_ANSWERED,
    /** "How do you keep track of your spending today?" (V256). */
    SPENDING_ANSWERED,
    /** First-login setup finished or skipped: the app itself is open. */
    SETUP_FINISHED,
    OPENED_IMPORT,
    CHOSE_FILE,
    /** Turned away before reading ({@code statement_analysis_sessions} REJECTED). */
    REFUSED,
    /** A read that failed: a direct upload's FAILED analysis, or a FAILED queued job. */
    READ_FAILED,
    /** A queued import held for review, or any held statement. */
    HELD,
    /** Read successfully, but the review was never opened. */
    READ_NOT_REVIEWED,
    /** The review was opened, but nothing was confirmed. */
    REVIEWED_NOT_CONFIRMED,
    /** A statement was imported, deleted or not. */
    GOT_DATA_IN
}
