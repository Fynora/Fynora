package com.finora.service;

import com.finora.config.EmailProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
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
    void threeMonths_saysWhatItIs_whenItEnds_andThatNothingIsOwed() throws Exception {
        EmailMessage m = provider.buildPlusGiftMessage("customer@example.test", "Asha", 3, ENDS);

        assertThat(m.to()).isEqualTo("customer@example.test");
        assertThat(m.subject()).isEqualTo("3 months of Fynora Plus, free");
        assertThat(m.sender()).isEqualTo(EmailMessage.Sender.DEFAULT);
        assertThat(m.html())
                .contains("Hi Asha,")
                .contains("<strong>3 months of Fynora Plus</strong>")
                .contains("05 Mar 2027")
                .contains("nothing to pay and nothing to cancel")
                .contains("goes back to the Free plan")
                .contains("src=\"https://app.fynora.net/email/plus-gift-3-months.gif\"")
                .contains("alt=\"3 months of Plus, free\"")
                .contains("https://app.fynora.net/app/dashboard")
                .contains("support@example.test")
                // Both store listings, the same URLs the website's open-in-app banner uses.
                .contains("href=\"" + ResendEmailProvider.PLAY_STORE_URL + "\"")
                .contains("href=\"" + ResendEmailProvider.APP_STORE_URL + "\"")
                .contains("https://play.google.com/store/apps/details?id=com.fynora.android")
                .contains("https://apps.apple.com/in/app/fynora-personal-finance/id")
                // Where feedback is sent from, by its real labels (SettingsScreen, TopBar).
                .contains("Settings &rarr; Send Feedback")
                .contains("<strong>Send feedback</strong>")
                // The real referral reward (ReferralService.MILESTONE_REFERRALS), by the page's label.
                .contains("<strong>Refer &amp; Earn</strong>")
                .contains("Each time " + ReferralService.MILESTONE_REFERRALS + " friends sign up with your code and subscribe to Plus, you get another free month of Plus.");

        // Opt-in local preview for review: -Dplusgift.preview=<dir>
        String dir = System.getProperty("plusgift.preview");
        if (dir != null) {
            Files.writeString(Path.of(dir, "plus-gift-email-3.html"),
                    "<!doctype html><meta charset=utf-8><title>" + m.subject() + "</title>" + m.html());
            Files.writeString(Path.of(dir, "plus-gift-email-1-noname.html"),
                    "<!doctype html><meta charset=utf-8>"
                            + provider.buildPlusGiftMessage("c@example.test", null, 1, ENDS).html());
        }
    }

    @Test
    void everyAllowedLength_pointsAtItsOwnGif_whichExists() {
        for (int months = PlusGiftService.MIN_MONTHS; months <= PlusGiftService.MAX_MONTHS; months++) {
            String path = ResendEmailProvider.plusGiftGifPath(months);
            String html = provider.buildPlusGiftMessage("c@example.test", "A", months, ENDS).html();
            assertThat(html).contains("https://app.fynora.net" + path);
            assertThat(Path.of("../frontend/public" + path)).as(path).exists();
        }
        assertThat(ResendEmailProvider.plusGiftGifPath(1)).isEqualTo("/email/plus-gift-1-month.gif");
        assertThat(provider.buildPlusGiftMessage("c@example.test", "A", 1, ENDS).subject())
                .isEqualTo("1 month of Fynora Plus, free");
    }

    @Test
    void noName_greetsPlainly_andANameIsEscaped() {
        assertThat(provider.buildPlusGiftMessage("c@example.test", null, 3, ENDS).html()).contains("<p>Hi,</p>");
        assertThat(provider.buildPlusGiftMessage("c@example.test", " ", 3, ENDS).html()).contains("<p>Hi,</p>");
        assertThat(provider.buildPlusGiftMessage("c@example.test", "<b>x</b>", 3, ENDS).html())
                .contains("Hi &lt;b&gt;x&lt;/b&gt;,").doesNotContain("<b>x</b>");
    }
}
