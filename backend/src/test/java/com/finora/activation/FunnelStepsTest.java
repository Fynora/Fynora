package com.finora.activation;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Gate 2a spec §3: each user's furthest step is the highest one whose fact holds. */
class FunnelStepsTest {

    private static FunnelSteps.UserFacts facts(boolean openedImport, boolean choseFile, boolean refused,
                                               boolean readFailed, boolean held, boolean read,
                                               boolean reviewOpened, boolean imported) {
        // Import is reachable only from inside the app, so these users are through setup.
        return new FunnelSteps.UserFacts(true, true, true, true, openedImport, choseFile, refused, readFailed, held, read, reviewOpened, imported);
    }

    /** Someone with nothing recorded about an import. */
    private static FunnelSteps.UserFacts setup(boolean phone, boolean consent, boolean spending, boolean finished) {
        return new FunnelSteps.UserFacts(phone, consent, spending, finished,
                false, false, false, false, false, false, false, false);
    }

    @Test
    void noFactsIsSignedUp() {
        assertThat(FunnelSteps.furthest(setup(false, false, false, false))).isEqualTo(FunnelStep.SIGNED_UP);
    }

    @Test
    void eachSetupStepInOrder() {
        assertThat(FunnelSteps.furthest(setup(true, false, false, false))).isEqualTo(FunnelStep.PHONE_VERIFIED);
        assertThat(FunnelSteps.furthest(setup(true, true, false, false))).isEqualTo(FunnelStep.CONSENT_ANSWERED);
        assertThat(FunnelSteps.furthest(setup(true, true, true, false))).isEqualTo(FunnelStep.SPENDING_ANSWERED);
        assertThat(FunnelSteps.furthest(setup(true, true, true, true))).isEqualTo(FunnelStep.SETUP_FINISHED);
    }

    /** A password sign-up ticks the same boxes on the sign-up form, before its phone is verified. */
    @Test
    void consentWithoutAVerifiedPhoneIsStillSignedUp() {
        assertThat(FunnelSteps.furthest(setup(false, true, false, false))).isEqualTo(FunnelStep.SIGNED_UP);
    }

    /** Signed up before the consent step or the question existed, or the phone was since un-verified. */
    @Test
    void aLaterSetupStepStandsWithoutTheEarlierOnes() {
        assertThat(FunnelSteps.furthest(setup(true, false, true, false))).isEqualTo(FunnelStep.SPENDING_ANSWERED);
        assertThat(FunnelSteps.furthest(setup(false, false, false, true))).isEqualTo(FunnelStep.SETUP_FINISHED);
    }

    /** The phone app's setup tour shows the Import tab; a visit stored then is not one they made. */
    @Test
    void importOpenedBeforeSetupIsFinishedDoesNotCount() {
        assertThat(FunnelSteps.furthest(new FunnelSteps.UserFacts(true, true, true, false,
                true, false, false, false, false, false, false, false))).isEqualTo(FunnelStep.SPENDING_ANSWERED);
        assertThat(FunnelSteps.furthest(new FunnelSteps.UserFacts(true, true, true, false,
                true, true, false, false, false, false, false, false)))
                .as("a chosen file is their own act").isEqualTo(FunnelStep.CHOSE_FILE);
    }

    @Test
    void importedWinsOverEverything() {
        assertThat(FunnelSteps.furthest(facts(true, true, true, true, true, true, true, true)))
                .isEqualTo(FunnelStep.GOT_DATA_IN);
        assertThat(FunnelSteps.furthest(facts(false, false, false, false, false, false, false, true)))
                .as("data in without any recorded earlier step").isEqualTo(FunnelStep.GOT_DATA_IN);
    }

    @Test
    void heldRanksAboveReadFailed() {
        assertThat(FunnelSteps.furthest(facts(true, true, false, true, true, false, false, false)))
                .isEqualTo(FunnelStep.HELD);
    }

    @Test
    void reviewOpenedRanksAboveRead() {
        assertThat(FunnelSteps.furthest(facts(true, true, false, false, false, true, true, false)))
                .isEqualTo(FunnelStep.REVIEWED_NOT_CONFIRMED);
    }

    @Test
    void eachFactAloneLandsOnItsOwnStep() {
        assertThat(FunnelSteps.furthest(facts(true, false, false, false, false, false, false, false))).isEqualTo(FunnelStep.OPENED_IMPORT);
        assertThat(FunnelSteps.furthest(facts(false, true, false, false, false, false, false, false))).isEqualTo(FunnelStep.CHOSE_FILE);
        assertThat(FunnelSteps.furthest(facts(false, false, true, false, false, false, false, false))).isEqualTo(FunnelStep.REFUSED);
        assertThat(FunnelSteps.furthest(facts(false, false, false, true, false, false, false, false))).isEqualTo(FunnelStep.READ_FAILED);
        assertThat(FunnelSteps.furthest(facts(false, false, false, false, true, false, false, false))).isEqualTo(FunnelStep.HELD);
        assertThat(FunnelSteps.furthest(facts(false, false, false, false, false, true, false, false))).isEqualTo(FunnelStep.READ_NOT_REVIEWED);
        assertThat(FunnelSteps.furthest(facts(false, false, false, false, false, false, true, false))).isEqualTo(FunnelStep.REVIEWED_NOT_CONFIRMED);
    }

    /** The declaration order is the rank: the page shows the columns in it, left to right. */
    @Test
    void declarationOrderIsTheSpecOrder() {
        assertThat(FunnelStep.values()).containsExactly(
                FunnelStep.SIGNED_UP, FunnelStep.PHONE_VERIFIED, FunnelStep.CONSENT_ANSWERED,
                FunnelStep.SPENDING_ANSWERED, FunnelStep.SETUP_FINISHED,
                FunnelStep.OPENED_IMPORT, FunnelStep.CHOSE_FILE, FunnelStep.REFUSED,
                FunnelStep.READ_FAILED, FunnelStep.HELD, FunnelStep.READ_NOT_REVIEWED,
                FunnelStep.REVIEWED_NOT_CONFIRMED, FunnelStep.GOT_DATA_IN);
    }
}
