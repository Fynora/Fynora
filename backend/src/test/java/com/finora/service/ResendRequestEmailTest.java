package com.finora.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.assertj.core.api.Assertions.assertThat;

class ResendRequestEmailTest {

    @Test
    void firstNameOf_takesTheFirstWord_andRefusesAnythingThatIsNotAName() {
        assertThat(ResendRequestEmail.firstNameOf("Asha Rao")).isEqualTo("Asha");
        assertThat(ResendRequestEmail.firstNameOf("  Asha   Rao ")).isEqualTo("Asha");
        assertThat(ResendRequestEmail.firstNameOf("Asha")).isEqualTo("Asha");
        assertThat(ResendRequestEmail.firstNameOf("D'Souza Mary")).isEqualTo("D'Souza");
        assertThat(ResendRequestEmail.firstNameOf("Mary-Ann Lee")).isEqualTo("Mary-Ann");
        assertThat(ResendRequestEmail.firstNameOf("A. Kumar")).isEqualTo("A.");
        assertThat(ResendRequestEmail.firstNameOf("आशा राव")).isEqualTo("आशा");

        assertThat(ResendRequestEmail.firstNameOf(null)).isNull();
        assertThat(ResendRequestEmail.firstNameOf("")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("   ")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("someone@example.test")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("12345")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("<b>Asha</b>")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("-Asha")).isNull();
        assertThat(ResendRequestEmail.firstNameOf("A".repeat(40))).isEqualTo("A".repeat(40));
        assertThat(ResendRequestEmail.firstNameOf("A".repeat(41))).isNull();
    }

    @Test
    void greeting_usesTheNameOrFallsBackToThere() {
        assertThat(ResendRequestEmail.greeting("Asha")).isEqualTo("Hi Asha,");
        assertThat(ResendRequestEmail.greeting(null)).isEqualTo("Hi there,");
        assertThat(ResendRequestEmail.greeting(" ")).isEqualTo("Hi there,");
        assertThat(ResendRequestEmail.greeting(ResendRequestEmail.NAME_PLACEHOLDER)).isEqualTo("Hi [first name],");
    }

    @Test
    void content_carriesTheDayTheUploadFailed_theFourSteps_andTheWebLink() {
        ResendRequestEmail.ResendEmailContent c = ResendRequestEmail.content("Asha", LocalDate.of(2026, 11, 29),
                "https://app.fynora.net/app/import");

        assertThat(c.subject()).isEqualTo("Let's get your statement into Fynora");
        assertThat(c.greeting()).isEqualTo("Hi Asha,");
        assertThat(c.intro().get(0)).contains("your statement upload on 29 November didn't go through");
        assertThat(c.steps()).hasSize(4);
        assertThat(c.steps().get(1)).isEqualTo("If it asks for a password, enter it, then tap Upload statement.");
        assertThat(c.steps().get(2)).contains("tap Keep password and send for review");
        assertThat(c.steps().get(3)).contains("within 48 hours");
        assertThat(c.after()).anySatisfy(p -> assertThat(p).contains("https://app.fynora.net/app/import"));
        assertThat(c.signOff()).isEqualTo("Team Fynora");
    }

    @Test
    void content_writesASingleDigitDayWithoutALeadingZero() {
        assertThat(ResendRequestEmail.content(null, LocalDate.of(2026, 1, 3), "u").intro().get(0))
                .contains("upload on 3 January didn't");
    }
}
