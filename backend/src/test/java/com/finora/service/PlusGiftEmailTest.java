package com.finora.service;

import com.finora.config.EmailProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/** The admin "Gift Plus" email (ResendEmailProvider.buildPlusGiftMessage). */
class PlusGiftEmailTest {

    private ResendEmailProvider provider;

    @BeforeEach
    void setUp() {
        EmailProperties props = new EmailProperties();
        props.setApiKey("test-key");
        props.setFromAddress("noreply@example.test");
        props.setSupportFromAddress("support@example.test");
        props.setBillingFromAddress("billing@example.test");
        props.setAppBaseUrl("https://app.fynora.net");
        provider = new ResendEmailProvider(props);
    }

    // 5 Mar 2027 10:00 India time.
    private static final Instant ENDS = Instant.parse("2027-03-05T04:30:00Z");

    @Test
    void threeMonths_saysWhatItIs_whenItEnds_andThatNothingIsOwed() {
        EmailMessage m = provider.buildPlusGiftMessage("customer@example.test", "Asha", 3, ENDS);

        assertThat(m.to()).isEqualTo("customer@example.test");
        assertThat(m.subject()).isEqualTo("3 months of Fynora Plus, from us");
        assertThat(m.sender()).isEqualTo(EmailMessage.Sender.DEFAULT);
        assertThat(m.text()).contains("Hi Asha,", "We've added 3 months of Plus to your account.",
                "Yours until 5 March 2027.", "Nothing to pay and nothing to cancel.", "goes back to the Free plan",
                "Open Fynora: https://app.fynora.net/app/dashboard", "support@example.test");
        assertThat(m.html()).contains("5 March 2027", "On now").doesNotContain(".gif");
    }

    @Test
    void oneMonth_isSingular() {
        assertThat(provider.buildPlusGiftMessage("c@example.test", "A", 1, ENDS).subject())
                .isEqualTo("1 month of Fynora Plus, from us");
    }

    /** Gift emails sent before 2027 load these from the website each time they are opened. */
    @Test
    void thePicturesInGiftEmailsAlreadySent_areStillServed() {
        for (int months = PlusGiftService.MIN_MONTHS; months <= PlusGiftService.MAX_MONTHS; months++) {
            assertThat(Path.of("../frontend/public/email/plus-gift-" + months + (months == 1 ? "-month" : "-months") + ".gif")).exists();
        }
    }

    @Test
    void noName_greetsPlainly_andANameIsEscaped() {
        assertThat(provider.buildPlusGiftMessage("c@example.test", null, 3, ENDS).html()).contains("Hi there,");
        assertThat(provider.buildPlusGiftMessage("c@example.test", " ", 3, ENDS).html()).contains("Hi there,");
        assertThat(provider.buildPlusGiftMessage("c@example.test", "<b>x</b>", 3, ENDS).html())
                .contains("Hi &lt;b&gt;x&lt;/b&gt;,").doesNotContain("<b>x</b>");
    }
}
