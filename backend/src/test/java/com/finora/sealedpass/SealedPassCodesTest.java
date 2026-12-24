package com.finora.sealedpass;

import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SealedPassCodesTest {

    @RepeatedTest(20)
    void aCodeIsTenLettersAndDigitsThatCannotBeMistakenForEachOther() {
        assertThat(SealedPassCodes.next()).matches("[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}");
    }

    @Test
    void aTypedCodeIsTidied() {
        assertThat(SealedPassCodes.normalize(" k7mpx-rt4wd ")).isEqualTo("K7MPXRT4WD");
        assertThat(SealedPassCodes.normalize("K7MPX RT4WD")).isEqualTo("K7MPXRT4WD");
    }

    @Test
    void anythingElseIsNotAPassCode() {
        assertThat(SealedPassCodes.normalize("A1B2C3D4")).as("a referral code").isNull();
        assertThat(SealedPassCodes.normalize("K7MPXRT4W0")).as("0 is never used").isNull();
        assertThat(SealedPassCodes.normalize("")).isNull();
        assertThat(SealedPassCodes.normalize(null)).isNull();
    }
}
