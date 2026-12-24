package com.finora.service;

import com.finora.config.EmailProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/** The day-after-sign-up email (ResendEmailProvider.buildFirstStatementMessage). */
class FirstStatementEmailTest {

    private ResendEmailProvider provider;

    @BeforeEach
    void setUp() {
        EmailProperties props = new EmailProperties();
        props.setApiKey("test-key");
        props.setFromAddress("noreply@example.test");
        props.setSupportFromAddress("support@example.test");
        props.setAppBaseUrl("https://app.fynora.net");
        provider = new ResendEmailProvider(props);
    }

    @Test
    void saysHowToAddAStatement_andLinksToImportTheBankStepsAndTheOptOut() throws Exception {
        EmailMessage m = provider.buildFirstStatementMessage("customer@example.test", "Asha", null);

        assertThat(m.to()).isEqualTo("customer@example.test");
        assertThat(m.subject()).isEqualTo("Add your first bank statement");
        // A customer who got stuck is asked to reply, so a reply must reach a person.
        assertThat(m.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        assertThat(m.html())
                .contains("Hi Asha,")
                // Under /app/imports, the one import path the phone app opens (appLinks.config.js).
                .contains("href=\"https://app.fynora.net/app/imports/new\"")
                .contains("href=\"https://app.fynora.net/banks\"")
                .contains("If the PDF is locked, enter the password you use to open it.")
                .contains("Nothing is added to your accounts until you do.")
                .contains("Turn them off in your <a href=\"https://app.fynora.net/app/settings?tab=notifications\"")
                .doesNotContain("%s");

        // Opt-in local preview for review: -Dfirststatement.preview=<dir>
        String dir = System.getProperty("firststatement.preview");
        if (dir != null) {
            Files.writeString(Path.of(dir, "first-statement-email.html"),
                    "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>"
                            + m.subject() + "</title>" + m.html());
        }
    }

    /** Owner decision, 2026-10-31: never how a bank builds a statement password. */
    @Test
    void neverSaysHowABankBuildsThePassword() {
        assertThat(provider.buildFirstStatementMessage("c@example.test", null, null).html().toLowerCase(java.util.Locale.ROOT))
                .doesNotContain("date of birth").doesNotContain("customer id").doesNotContain("mobile number");
    }

    @Test
    void greetsSomeoneWithNoUsableName_andEscapesTheName() {
        assertThat(provider.buildFirstStatementMessage("c@example.test", null, null).html()).contains("Hi there,");
        assertThat(provider.buildFirstStatementMessage("c@example.test", "<b>A</b>", null).html())
                .contains("Hi &lt;b&gt;A&lt;/b&gt;,").doesNotContain("<b>A</b>");
    }

    /** A customer with a friend's sealed pass (V387): their question first, the same steps after it. */
    @Test
    void withAPass_namesTheQuestion_andKeepsTheSteps() {
        EmailMessage m = provider.buildFirstStatementMessage("c@example.test", "Asha",
                com.finora.sealedpass.SealedPassQuestion.SMALL_PAYMENTS.text());

        assertThat(m.subject()).isEqualTo("Your question is still sealed");
        assertThat(m.html())
                .contains("Your friend asked: How much do small payments add up to? Add one statement to see your answer.")
                .contains("If the PDF is locked, enter the password you use to open it.")
                .contains("href=\"https://app.fynora.net/app/imports/new\"")
                .doesNotContain("doesn't have a statement yet");
    }

    @Test
    void theQuestionsReadAsQuestions() {
        assertThat(java.util.Arrays.stream(com.finora.sealedpass.SealedPassQuestion.values())
                .map(com.finora.sealedpass.SealedPassQuestion::text))
                .containsExactly("How much do small payments add up to?", "Where did most of the money go?",
                        "What did eating out really cost?");
    }
}
