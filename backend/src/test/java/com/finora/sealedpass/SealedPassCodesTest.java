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

    /** Anyone who reads a code can open the pass, so a web address in a log or an error report hides it. */
    @Test
    void aCodeInAWebAddressIsHidden() {
        assertThat(SealedPassCodes.hideIn("/api/v1/passes/K7MPXRT4WD")).isEqualTo("/api/v1/passes/{code}");
        assertThat(SealedPassCodes.hideIn("https://api.example.test/api/v1/passes/k7mpxrt4wd/seen"))
                .isEqualTo("https://api.example.test/api/v1/passes/{code}/seen");
        assertThat(SealedPassCodes.hideIn("/api/v1/passes/mine")).isEqualTo("/api/v1/passes/mine");
        assertThat(SealedPassCodes.hideIn("/api/v1/transactions")).isEqualTo("/api/v1/transactions");
        assertThat(SealedPassCodes.hideIn(null)).isNull();
    }

    @Test
    void errorReportsHideIt() {
        assertThat(com.finora.observability.SentryScrubber.scrubUrl("https://api.example.test/api/v1/passes/K7MPXRT4WD"))
                .doesNotContain("K7MPXRT4WD");
    }
}
