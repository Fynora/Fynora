package com.finora.activation;

/** Classifies a signup at their furthest {@link FunnelStep} from what the records already say. */
public final class FunnelSteps {

    private FunnelSteps() {}

    /** One user's facts, each read straight from a table (see ActivationFunnelService). */
    public record UserFacts(boolean phoneVerified, boolean consentAnswered, boolean spendingAnswered,
                            boolean setupFinished, boolean openedImport, boolean choseFile, boolean refused,
                            boolean readFailed, boolean held, boolean read, boolean reviewOpened,
                            boolean imported) {}

    /**
     * The highest step whose fact is true, or {@link FunnelStep#SIGNED_UP} when none is. Two facts
     * count only together with an earlier one:
     * <ul>
     *   <li>consent, only once the phone is verified: a password sign-up ticks the same boxes on the
     *       sign-up form, before its phone is verified, and would otherwise skip that step here;</li>
     *   <li>opening import, only once setup is finished: the phone app's setup tour shows the Import
     *       tab, and before {@link ImportFunnelService} stopped recording that it was stored as a
     *       visit.</li>
     * </ul>
     * A later fact stands without the earlier ones, so a step a person met before it existed, or an
     * account whose phone was since un-verified, never pulls them back.
     */
    public static FunnelStep furthest(UserFacts f) {
        if (f.imported()) return FunnelStep.GOT_DATA_IN;
        if (f.reviewOpened()) return FunnelStep.REVIEWED_NOT_CONFIRMED;
        if (f.read()) return FunnelStep.READ_NOT_REVIEWED;
        if (f.held()) return FunnelStep.HELD;
        if (f.readFailed()) return FunnelStep.READ_FAILED;
        if (f.refused()) return FunnelStep.REFUSED;
        if (f.choseFile()) return FunnelStep.CHOSE_FILE;
        if (f.openedImport() && f.setupFinished()) return FunnelStep.OPENED_IMPORT;
        if (f.setupFinished()) return FunnelStep.SETUP_FINISHED;
        if (f.spendingAnswered()) return FunnelStep.SPENDING_ANSWERED;
        if (f.consentAnswered() && f.phoneVerified()) return FunnelStep.CONSENT_ANSWERED;
        if (f.phoneVerified()) return FunnelStep.PHONE_VERIFIED;
        return FunnelStep.SIGNED_UP;
    }
}
