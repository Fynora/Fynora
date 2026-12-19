package com.finora.activation;

/**
 * The main path to a first statement, as steps a signup reached. Each is a threshold on
 * {@link FunnelStep}: a signup reached it when their furthest step ranks at or above {@link #from()}.
 * So the counts only fall from one step to the next, and the drop between two neighbours is exactly
 * the people whose furthest step lies between them.
 *
 * <p>REFUSED, READ_FAILED and HELD are not on the path: they rank between a chosen file and a read
 * one, so the people stopped there make up the drop from {@link #CHOSE_FILE} to {@link #FILE_READ}.
 */
public enum ReachedStep {
    SIGNED_UP(FunnelStep.SIGNED_UP, Since.ALWAYS),
    PHONE_VERIFIED(FunnelStep.PHONE_VERIFIED, Since.ALWAYS),
    CONSENT_ANSWERED(FunnelStep.CONSENT_ANSWERED, Since.CONSENT_STEP),
    SPENDING_ANSWERED(FunnelStep.SPENDING_ANSWERED, Since.SPENDING_QUESTION),
    SETUP_FINISHED(FunnelStep.SETUP_FINISHED, Since.ALWAYS),
    OPENED_IMPORT(FunnelStep.OPENED_IMPORT, Since.FUNNEL_RECORD),
    CHOSE_FILE(FunnelStep.CHOSE_FILE, Since.FUNNEL_RECORD),
    FILE_READ(FunnelStep.READ_NOT_REVIEWED, Since.ALWAYS),
    REVIEW_OPENED(FunnelStep.REVIEWED_NOT_CONFIRMED, Since.FUNNEL_RECORD),
    GOT_DATA_IN(FunnelStep.GOT_DATA_IN, Since.ALWAYS);

    /**
     * From when reaching a step could be recorded. Someone who signed up before then and shows as
     * stopped short of it may never have met it, or may have reached it unrecorded.
     */
    public enum Since {
        /** For as long as any counted signup. */
        ALWAYS,
        /** The consent step, V302. */
        CONSENT_STEP,
        /** The required spending question, V256. */
        SPENDING_QUESTION,
        /** The import-funnel record (import_funnel_days), which has rows only from its first day on. */
        FUNNEL_RECORD
    }

    private final FunnelStep from;
    private final Since since;

    ReachedStep(FunnelStep from, Since since) {
        this.from = from;
        this.since = since;
    }

    /** The lowest furthest step that counts as having reached this one. */
    public FunnelStep from() {
        return from;
    }

    public Since since() {
        return since;
    }

    public boolean reachedBy(FunnelStep furthest) {
        return furthest.compareTo(from) >= 0;
    }
}
