package com.finora.service;

import com.finora.config.EmailProperties;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ResendEmailProviderTest {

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

    @Test
    void passwordReset_hasTheExpectedSubjectButtonAndExpiry() {
        EmailMessage message = provider.buildPasswordResetMessage(
                "user@example.test", "https://app.fynora.net/reset-password?token=abc");

        assertThat(message.subject()).isEqualTo("Reset your Fynora password");
        assertThat(message.text()).contains("https://app.fynora.net/reset-password?token=abc");
        assertThat(message.text()).contains("Reset password");
        assertThat(message.text()).contains("expires in 30 minutes");
    }

    @Test
    void emailVerification_hasTheExpectedSubjectButtonAndExpiry() {
        EmailMessage message = provider.buildEmailVerificationMessage(
                "user@example.test", "https://app.fynora.net/verify-email?token=abc");

        assertThat(message.subject()).isEqualTo("Verify your email address");
        assertThat(message.text()).contains("https://app.fynora.net/verify-email?token=abc");
        assertThat(message.text()).contains("Verify email");
        assertThat(message.text()).contains("expires in 24 hours");
    }

    @Test
    void adminEmailVerification_saysWhyAndWhereToOpenIt_andNeverToIgnoreIt() {
        EmailMessage message = provider.buildAdminEmailVerificationMessage(
                "admin@example.test", "https://admin.fynora.net/verify-email?token=abc");

        assertThat(message.subject()).isEqualTo("Verify your Fynora admin email address");
        assertThat(message.text()).contains("https://admin.fynora.net/verify-email?token=abc");
        assertThat(message.text()).contains("Verify email");
        assertThat(message.text()).contains("expires in 24 hours");
        assertThat(message.text()).contains("security emails about your admin account");
        assertThat(message.text()).contains("Send the link again");
        // The customer email's "you can safely ignore this" would tell a new admin to ignore it.
        assertThat(message.text()).doesNotContain("ignore");
    }

    @Test
    void emailChangeVerification_hasTheExpectedSubjectButtonAndExpiry() {
        EmailMessage message = provider.buildEmailChangeVerificationMessage(
                "new@example.test", "https://app.fynora.net/email-change-verify?token=abc");

        assertThat(message.subject()).isEqualTo("Confirm your new email address");
        assertThat(message.text()).contains("https://app.fynora.net/email-change-verify?token=abc");
        assertThat(message.text()).contains("Confirm email");
        assertThat(message.text()).contains("expires in 15 minutes");
    }

    @Test
    void welcome_isSentToAReadyAccount_soItSaysSoAndOpensImport() {
        // Sent after the phone number is verified (WelcomeEmail), so this is true and the button opens.
        EmailMessage message = provider.buildWelcomeMessage("user@example.test", "Jordan Lee");

        assertThat(message.subject()).isEqualTo("Welcome to Fynora");
        assertThat(message.text()).contains("Hi Jordan,", "Your account is ready.",
                "Add a statement: https://app.fynora.net/app/imports/new", "Fynora never asks for your bank login");
        // Made-up amounts, and the card says so.
        assertThat(message.html()).contains(">Example<");
        assertThat(message.text()).contains("An example month");
        assertThat(message.text()).doesNotContain("verify-phone").doesNotContain("Verify phone");
    }

    @Test
    void passwordChanged_saysWhenAndFromWhat_andItsButtonResetsThePassword() {
        EmailMessage message = provider.buildPasswordChangedMessage("user@example.test",
                Instant.parse("2026-12-09T10:15:00Z"), "Mac", "Chrome", false);

        assertThat(message.subject()).isEqualTo("Your Fynora password was changed");
        assertThat(message.text()).contains("When: 9 Dec 2026, 3:45 pm IST", "Device: Mac", "Browser: Chrome",
                "Reset password: https://app.fynora.net/forgot-password");
    }

    /** An admin-portal account cannot use the customer website's pages. */
    @Test
    void securityEmails_toAnAdminAccount_linkToTheAdminPortal() {
        Instant at = Instant.parse("2026-12-09T10:15:00Z");
        EmailProperties props = new EmailProperties();
        props.setSupportFromAddress("support@example.test");
        props.setAppBaseUrl("https://app.fynora.net");
        props.setAdminAppBaseUrl("https://admin.example.test/");
        ResendEmailProvider admin = new ResendEmailProvider(props);

        assertThat(admin.buildPasswordChangedMessage("a@example.test", at, null, null, true).text())
                .contains("https://admin.example.test/forgot-password");
        assertThat(admin.buildAccountLockedMessage("a@example.test", at, at, null, null, true, true).text())
                .contains("https://admin.example.test/forgot-password");
        assertThat(admin.buildNewSignInMessage("a@example.test", "Mac", "Chrome", "203.0.113.4", "now", true).text())
                .contains("https://admin.example.test/settings").doesNotContain("app.fynora.net/app");
        assertThat(admin.buildNewSignInMessage("a@example.test", "Mac", "Chrome", "203.0.113.4", "now", false).text())
                .contains("https://app.fynora.net/app/settings?tab=security");
    }

    @Test
    void newSignIn_showsWhatIsKnown_andLeavesOutWhatIsNot() {
        EmailMessage message = provider.buildNewSignInMessage("user@example.test", "Android phone", "Fynora app",
                "203.0.113.4", "9 Dec 2026, 3:45 pm IST", false);
        assertThat(message.subject()).isEqualTo("New sign-in to your Fynora account");
        assertThat(message.text()).contains("When: 9 Dec 2026, 3:45 pm IST", "Device: Android phone", "App: Fynora app",
                "IP address: 203.0.113.4", "Change your password, then sign out any device you don't know.");

        String unknown = provider.buildNewSignInMessage("user@example.test", "Unknown", "Unknown", "Unknown", "t", false).text();
        assertThat(unknown).doesNotContain("Unknown").doesNotContain("Device:").doesNotContain("IP address:");
    }

    @Test
    void newSignInAndCodePaused_escapeEveryValue() {
        String bad = "<img src=x>";
        assertThat(provider.buildNewSignInMessage("u@example.test", bad, bad, bad, bad, false).html())
                .doesNotContain(bad).contains("&lt;img src=x&gt;");
        assertThat(provider.buildSignInCodePausedMessage("u@example.test", bad, bad, bad, false).html())
                .doesNotContain(bad).contains("&lt;img src=x&gt;");
    }

    @Test
    void signInCodePaused_saysHowManyWhenAndThatOtherWaysInStillWork() {
        EmailMessage message = provider.buildSignInCodePausedMessage("user@example.test", "15", "203.0.113.4",
                "9 Dec 2026, 3:45 pm IST", false);

        assertThat(message.subject()).isEqualTo("Sign-in by emailed code is paused on your Fynora account");
        assertThat(message.text()).contains("15 incorrect in 24 hours", "Last one: 9 Dec 2026, 3:45 pm IST",
                "You can still sign in any other way you use", "within 24 hours");
    }

    // --- FYN-20: notices sent when a contact detail changes ---

    @Test
    void emailAddressChanged_saysWhen_goesOutFromSupport_andSaysNothingAboutWhoOrWhere() {
        EmailMessage message = provider.buildEmailAddressChangedMessage("old@example.test",
                Instant.parse("2026-12-09T10:15:00Z"));

        assertThat(message.to()).isEqualTo("old@example.test");
        assertThat(message.subject()).isEqualTo("The email address on your Fynora account was changed");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        assertThat(message.text()).contains("9 Dec 2026, 3:45 pm IST");
        assertThat(message.text()).contains("Reply to this email straight away");
        // The reader may no longer be able to sign in: no button sends them to the app.
        assertThat(message.text()).doesNotContain("/app/settings");
        // The reader may not be the customer: nothing about the device or network is shown.
        assertThat(message.text()).doesNotContain("Device:").doesNotContain("IP address:");
    }

    @Test
    void phoneNumberChanged_escapesTheDeviceAndAddress() {
        String html = provider.buildPhoneNumberChangedMessage("user@example.test", null, true, false,
                Instant.now(), "<script>x</script>", "<b>1</b>").html();

        assertThat(html).doesNotContain("<script>x</script>").doesNotContain("<b>1</b>");
        assertThat(html).contains("&lt;script&gt;");
    }

    @Test
    void phoneNumberChanged_showsOnlyTheLastDigitsOfTheNewNumber() {
        EmailMessage message = provider.buildPhoneNumberChangedMessage("user@example.test", "+919876500002",  // synthetic-ok: sequential test number, not a real subscriber
                true, false, Instant.parse("2026-12-09T10:15:00Z"), "Chrome on macOS", "203.0.113.4");

        assertThat(message.subject()).isEqualTo("The phone number on your Fynora account was changed");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        assertThat(message.text()).contains("Number: Ending in 002", "When: 9 Dec 2026, 3:45 pm IST");
        assertThat(message.text()).doesNotContain("9876500002").doesNotContain("98765");
        assertThat(message.text()).contains("Chrome on macOS").contains("203.0.113.4");
        assertThat(message.text()).contains("Change your password, then reply to this email");
    }

    @Test
    void phoneNumberChanged_forAFirstNumber_saysOneWasAdded() {
        EmailMessage message = provider.buildPhoneNumberChangedMessage("user@example.test", "+919876500002",  // synthetic-ok: sequential test number, not a real subscriber
                false, false, Instant.parse("2026-12-09T10:15:00Z"), null, null);

        assertThat(message.subject()).isEqualTo("A phone number was added to your Fynora account");
        assertThat(message.text()).contains("A phone number was added", "Number: Ending in 002");
        assertThat(message.text()).doesNotContain("was changed");
    }

    /** An admin's device and address are never shown to the customer, even if a caller passes them. */
    @Test
    void phoneNumberChanged_bySupport_saysSo_andNeverShowsADeviceOrAddress() {
        EmailMessage message = provider.buildPhoneNumberChangedMessage("user@example.test", "+919876500002",  // synthetic-ok: sequential test number, not a real subscriber
                true, true, Instant.parse("2026-12-09T10:15:00Z"), "Admin Mac", "198.51.100.7");

        assertThat(message.text()).contains("Changed by: Fynora support");
        assertThat(message.text()).contains("Didn't ask for this?\nReply to this email");
        assertThat(message.text()).doesNotContain("Admin Mac").doesNotContain("198.51.100.7");
        assertThat(message.text()).doesNotContain("Device:").doesNotContain("IP address:");
    }

    @Test
    void lastDigits_showsThreeOfALongNumber_andNothingOfAShortOrMissingOne() {
        assertThat(ResendEmailProvider.lastDigits("+91 98765 00002")).isEqualTo("002");
        assertThat(ResendEmailProvider.lastDigits("123456")).isEmpty();
        assertThat(ResendEmailProvider.lastDigits(null)).isEmpty();
        assertThat(provider.buildPhoneNumberChangedMessage("user@example.test", null, true, false,
                Instant.parse("2026-12-09T10:15:00Z"), null, null).text())
                .contains("When: 9 Dec 2026, 3:45 pm IST").doesNotContain("Number:");
    }

    @Test
    void accountDeactivated_includesTimestampDeviceAndIp() {
        Instant when = Instant.parse("2026-08-14T20:15:00Z");
        EmailMessage message = provider.buildAccountDeactivatedMessage(
                "user@example.test", when, "Chrome on macOS", "203.0.113.4");

        assertThat(message.subject()).isEqualTo("Your Fynora account was deactivated");
        assertThat(message.text()).contains("15 Aug 2026, 1:45 am IST");
        assertThat(message.text()).contains("Chrome on macOS");
        assertThat(message.text()).contains("203.0.113.4");
    }

    @Test
    void accountDeactivated_omitsDeviceAndIpLinesWhenBlank() {
        EmailMessage message = provider.buildAccountDeactivatedMessage(
                "user@example.test", Instant.now(), null, "");

        assertThat(message.text()).doesNotContain("Device:");
        assertThat(message.text()).doesNotContain("IP address:");
    }

    @Test
    void accountLocked_saysWhenItLockedWhenItUnlocksAndWhereTheAttemptCameFrom() {
        EmailMessage message = provider.buildAccountLockedMessage("user@example.test",
                Instant.parse("2026-10-24T00:55:00Z"), Instant.parse("2026-10-24T01:10:00Z"),
                "Chrome on macOS", "203.0.113.4", false, true);

        assertThat(message.subject()).isEqualTo("Your Fynora account is locked for now");
        assertThat(message.text()).contains("24 Oct 2026, 6:25 am IST");
        assertThat(message.text()).contains("24 Oct 2026, 6:40 am IST");
        assertThat(message.text()).contains("Device: Chrome on macOS");
        assertThat(message.text()).contains("IP address: 203.0.113.4");
        assertThat(message.text()).contains("Can look unfamiliar on shared networks and VPNs");
        // States only what the lock knows: those attempts failed. No claim about the rest of the account.
        assertThat(message.text()).contains("None of those attempts got in");
    }

    @Test
    void accountLocked_escapesTheDeviceAndIp_becauseTheyDescribeSomeoneElsesRequest() {
        EmailMessage message = provider.buildAccountLockedMessage("user@example.test",
                Instant.now(), Instant.now().plusSeconds(900),
                "<script>alert(1)</script>", "1.2.3.4\"><img src=x>", false, true);

        assertThat(message.html()).doesNotContain("<script>alert(1)</script>");
        assertThat(message.html()).doesNotContain("<img src=x>");
        assertThat(message.html()).contains("&lt;script&gt;");
    }

    @Test
    void twoStepPaused_saysWhenItResumes_andThatTheFirstStepIsProbablyKnown() {
        EmailMessage message = provider.buildTwoStepPausedMessage("user@example.test",
                Instant.parse("2026-12-10T07:30:00Z"), Instant.parse("2026-12-10T08:30:00Z"),
                "Chrome on macOS", "203.0.113.4");

        assertThat(message.subject()).isEqualTo("Two-step sign-in for your Fynora account was paused");
        assertThat(message.text()).contains("10 Dec 2026, 1:00 pm IST");
        assertThat(message.text()).contains("10 Dec 2026, 2:00 pm IST");
        assertThat(message.text()).contains("Device: Chrome on macOS");
        assertThat(message.text()).contains("IP address: 203.0.113.4");
        assertThat(message.text()).contains("None of those codes worked");
        assertThat(message.text()).contains("Change your password");
    }

    @Test
    void twoStepPaused_escapesTheDeviceAndIp_andLeavesOutMissingOnes() {
        String escaped = provider.buildTwoStepPausedMessage("user@example.test", Instant.now(),
                Instant.now().plusSeconds(3600), "<script>alert(1)</script>", "1.2.3.4\"><img src=x>").html();
        assertThat(escaped).doesNotContain("<script>alert(1)</script>").doesNotContain("<img src=x>")
                .contains("&lt;script&gt;");

        String missing = provider.buildTwoStepPausedMessage("user@example.test", Instant.now(),
                Instant.now().plusSeconds(3600), null, " ").html();
        assertThat(missing).doesNotContain("Device:").doesNotContain("IP address:").doesNotContain("shared networks");
    }

    @Test
    void twoStepSkipped_saysTheCodeWasNotAsked_andThatTheSettingIsUnchanged() {
        EmailMessage message = provider.buildTwoStepSkippedMessage("user@example.test",
                Instant.parse("2026-12-10T07:30:00Z"), "Chrome on macOS", "203.0.113.4");

        assertThat(message.subject()).isEqualTo("A sign-in to your Fynora account skipped the two-step code");
        assertThat(message.text()).contains("10 Dec 2026, 1:00 pm IST");
        assertThat(message.text()).contains("Device: Chrome on macOS");
        assertThat(message.text()).contains("IP address: 203.0.113.4");
        assertThat(message.text()).contains("Your two-step setting hasn't changed");
        assertThat(message.text()).contains("Change your password");
    }

    @Test
    void twoStepSkipped_escapesTheDeviceAndIp_andLeavesOutMissingOnes() {
        String escaped = provider.buildTwoStepSkippedMessage("user@example.test", Instant.now(),
                "<script>alert(1)</script>", "1.2.3.4\"><img src=x>").html();
        assertThat(escaped).doesNotContain("<script>alert(1)</script>").doesNotContain("<img src=x>")
                .contains("&lt;script&gt;");

        String missing = provider.buildTwoStepSkippedMessage("user@example.test", Instant.now(), null, " ").html();
        assertThat(missing).doesNotContain("Device:").doesNotContain("IP address:").doesNotContain("shared networks");
    }

    @Test
    void twoStepChanged_namesEachChange() {
        Instant at = Instant.parse("2026-12-10T07:30:00Z");
        EmailMessage on = provider.buildTwoStepChangedMessage("user@example.test",
                EmailProvider.TwoStepChange.TURNED_ON, at, "Chrome on macOS", "203.0.113.4");
        assertThat(on.subject()).isEqualTo("Two-step sign-in is now on for your Fynora account");
        assertThat(on.text()).contains("is on").contains("10 Dec 2026, 1:00 pm IST")
                .contains("Every other device was signed out").contains("Device: Chrome on macOS");

        EmailMessage off = provider.buildTwoStepChangedMessage("user@example.test",
                EmailProvider.TwoStepChange.TURNED_OFF, at, null, null);
        assertThat(off.subject()).isEqualTo("Two-step sign-in was turned off for your Fynora account");
        assertThat(off.text()).contains("is off").doesNotContain("Device:").contains("Change your password");

        EmailMessage codes = provider.buildTwoStepChangedMessage("user@example.test",
                EmailProvider.TwoStepChange.NEW_RECOVERY_CODES, at, null, null);
        assertThat(codes.subject()).isEqualTo("New two-step recovery codes for your Fynora account");
        assertThat(codes.text()).contains("The old ones no longer work");

        EmailMessage added = provider.buildTwoStepChangedMessage("user@example.test",
                EmailProvider.TwoStepChange.PASSKEY_ADDED, at, "Chrome on macOS", null);
        assertThat(added.subject()).isEqualTo("A passkey was added to your Fynora account");
        assertThat(added.text()).contains("10 Dec 2026, 1:00 pm IST").contains("signs in on its own")
                .contains("remove it under Settings").contains("Device: Chrome on macOS");

        EmailMessage removed = provider.buildTwoStepChangedMessage("user@example.test",
                EmailProvider.TwoStepChange.PASSKEY_REMOVED, at, null, null);
        assertThat(removed.subject()).isEqualTo("A passkey was removed from your Fynora account");
        assertThat(removed.text()).contains("can no longer be used to sign in");
    }

    @Test
    void twoStepChanged_escapesTheDeviceAndIp() {
        String html = provider.buildTwoStepChangedMessage("user@example.test", EmailProvider.TwoStepChange.TURNED_OFF,
                Instant.now(), "<script>alert(1)</script>", "1.2.3.4\"><img src=x>").html();
        assertThat(html).doesNotContain("<script>alert(1)</script>").doesNotContain("<img src=x>")
                .contains("&lt;script&gt;");
    }

    @Test
    void welcome_greetsPlainlyWhenTheNameIsNotOneToUse_soMarkupNeverShows() {
        assertThat(provider.buildWelcomeMessage("user@example.test", "<b>K</b> Rao").html())
                .contains("Hi there,").doesNotContain("<b>K</b>");
        assertThat(provider.buildWelcomeMessage("user@example.test", "D'Souza Riya").html()).contains("Hi D&#39;Souza,");
    }

    @Test
    void billingEmails_escapeTheNameAndThePlan() {
        String name = "Jordan <img src=x onerror=alert(1)>";
        String plan = "Plus & <i>More</i>";
        String activated = provider.buildSubscriptionActivatedMessage("user@example.test", name, plan, "MONTHLY").html();
        String invoice = provider.buildInvoiceMessage("user@example.test", name, plan).html();

        for (String html : List.of(activated, invoice)) {
            assertThat(html).doesNotContain("<img src=x").doesNotContain("<i>More</i>")
                    .contains("Hi Jordan,").contains("Fynora Plus &amp; &lt;i&gt;More&lt;/i&gt;");
        }
    }

    /** "bank" is what the caller passes when no name was detected: "Bank: bank" would say nothing. */
    @Test
    void statementReady_withNoDetectedBank_hasNoBankRow() {
        for (String none : new String[] {"bank", null, " "}) {
            assertThat(provider.buildStatementReadyMessage("user@example.test", none,
                    "11111111-1111-1111-1111-111111111111").text()).doesNotContain("Bank:", "null");
        }
    }

    /** The labels for a user agent that names nothing would read "Device: Other". */
    @Test
    void newSignIn_leavesOutADeviceOrBrowserNobodyCouldName() {
        for (String unnamed : List.of("Other", "Unknown")) {
            assertThat(provider.buildNewSignInMessage("u@example.test", unnamed, unnamed, unnamed, "now", false).text())
                    .contains("When: now").doesNotContain("Device:", "Browser:", "IP address:");
        }
    }

    @Test
    void invoice_saysHowToAskAboutIt() {
        assertThat(provider.buildInvoiceMessage("user@example.test", "Jordan Lee", "Plus").text())
                .contains("Reply to this email");
    }

    @Test
    void statementReady_escapesTheBankName() {
        String html = provider.buildStatementReadyMessage("user@example.test", "J&K <u>Bank</u>",
                "11111111-1111-1111-1111-111111111111").html();

        assertThat(html).contains("J&amp;K &lt;u&gt;Bank&lt;/u&gt;").doesNotContain("<u>Bank</u>");
    }

    @Test
    void accountDeactivated_escapesTheDeviceAndIp_asTheLockoutEmailDoes() {
        String html = provider.buildAccountDeactivatedMessage("user@example.test", Instant.now(),
                "<script>alert(1)</script>", "1.2.3.4\"><img src=x>").html();

        assertThat(html).doesNotContain("<script>alert(1)</script>").doesNotContain("<img src=x>")
                .contains("&lt;script&gt;").contains("1.2.3.4&quot;&gt;&lt;img src=x&gt;");
    }

    @Test
    void accountSuspended_escapesTheStoreName() {
        String html = provider.buildAccountSuspendedMessage("user@example.test", "Reason.", null, "<b>Store</b>").html();

        assertThat(html).doesNotContain("<b>Store</b>").contains("through &lt;b&gt;Store&lt;/b&gt;");
    }

    @Test
    void accountLocked_omitsDeviceAndIpLinesWhenUnavailable() {
        EmailMessage message = provider.buildAccountLockedMessage("user@example.test",
                Instant.now(), Instant.now().plusSeconds(900), null, " ", false, true);

        assertThat(message.text()).doesNotContain("Device:");
        assertThat(message.text()).doesNotContain("IP address:");
        // No address, no caveat about addresses.
        assertThat(message.text()).doesNotContain("shared networks");
    }

    // --- Privacy workstream 10: the suspension notice and the lifted notice ---

    @Test
    void accountSuspended_givesTheReasonTheMessageWhatTheyCanDoAndTheWebsite() {
        EmailMessage message = provider.buildAccountSuspendedMessage("user@example.test",
                "We found activity on your account that looks like fraud.", "  Chargebacks on synthetic cards.  ", null);

        assertThat(message.subject()).isEqualTo("Your Fynora account has been suspended");
        assertThat(message.text()).contains("We found activity on your account that looks like fraud.");
        assertThat(message.text()).contains("Message from Fynora\nChargebacks on synthetic cards.");
        assertThat(message.text()).contains("appeal", "download a copy of your data", "ask us to delete your account");
        // The apps in the stores cannot show the suspended screen yet: the button goes to the website.
        assertThat(message.text()).contains("https://app.fynora.net/auth");
        assertThat(message.text()).contains("won't renew");
        assertThat(message.text()).doesNotContain("App Store").doesNotContain("Google Play");
    }

    @Test
    void accountSuspended_escapesTheAdminsMessage_andLeavesOutABlankOne() {
        EmailMessage escaped = provider.buildAccountSuspendedMessage("user@example.test",
                "Reason.", "<img src=x onerror=alert(1)>", null);
        assertThat(escaped.html()).doesNotContain("<img src=x").contains("&lt;img src=x");

        EmailMessage blank = provider.buildAccountSuspendedMessage("user@example.test", "Reason.", "   ", null);
        assertThat(blank.html()).doesNotContain("Message from Fynora");
    }

    @Test
    void accountSuspended_namesTheStoreThatKeepsCharging() {
        EmailMessage message = provider.buildAccountSuspendedMessage("user@example.test", "Reason.", null, "the App Store");

        assertThat(message.text()).contains("You pay for Fynora Plus through the App Store")
                .contains("so cancel it in the App Store if you don't want to be charged again");
        assertThat(provider.buildAccountSuspendedMessage("user@example.test", "Reason.", null, "Google Play").text())
                .contains("so cancel it in Google Play if you don't want to be charged again");
    }

    @Test
    void suspensionLifted_saysTheyCanSignInAgain() {
        EmailMessage message = provider.buildSuspensionLiftedMessage("user@example.test");

        assertThat(message.subject()).isEqualTo("Your Fynora account is active again");
        assertThat(message.text()).contains("You can sign in and use Fynora again.");
        assertThat(message.text()).doesNotContain("If you didn't do this");
    }

    @Test
    void accountReactivated_hasNoButtonAndTheExpectedSubject() {
        EmailMessage message = provider.buildAccountReactivatedMessage("user@example.test");

        assertThat(message.subject()).isEqualTo("Your Fynora account was reactivated");
        assertThat(message.text()).contains("Welcome back");
    }

    @Test
    void accountDeleted_includesTheDeletionTimestamp() {
        Instant when = Instant.parse("2026-08-14T20:15:00Z");
        EmailMessage message = provider.buildAccountDeletedMessage("user@example.test", when);

        assertThat(message.subject()).isEqualTo("Your Fynora account has been deleted");
        assertThat(message.text()).contains("15 Aug 2026, 1:45 am IST");
        assertThat(message.text()).contains("cannot be undone");
    }

    @Test
    void subscriptionActivated_namesThePlanAndCadenceAndSendsFromBilling() {
        EmailMessage message = provider.buildSubscriptionActivatedMessage(
                "user@example.test", "Jordan Lee", "Premium", "YEARLY");

        assertThat(message.subject()).isEqualTo("Your Fynora Premium subscription is active");
        assertThat(message.text()).contains("Premium");
        assertThat(message.text()).contains("Billed: Yearly");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.BILLING);
    }

    @Test
    void invoice_linksToBillingAndSendsFromBilling() {
        EmailMessage message = provider.buildInvoiceMessage(
                "user@example.test", "Jordan Lee", "Premium");

        assertThat(message.subject()).isEqualTo("Your Fynora invoice");
        assertThat(message.text()).contains("https://app.fynora.net/app/billing");
        assertThat(message.text()).contains("Open Billing");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.BILLING);
    }

    @Test
    void statementReady_deepLinksToTheSpecificJobAndSendsFromSupport() {
        EmailMessage message = provider.buildStatementReadyMessage(
                "user@example.test", "HDFC Bank", "11111111-1111-1111-1111-111111111111");

        assertThat(message.subject()).isEqualTo("Your statement is ready to review");
        assertThat(message.text())
                .contains("https://app.fynora.net/app/imports/11111111-1111-1111-1111-111111111111");
        assertThat(message.text()).contains("Review statement", "Bank: HDFC Bank");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    @Test
    void statementHeld_hasNoButtonAndSendsFromSupport() {
        EmailMessage message = provider.buildStatementHeldMessage("user@example.test");

        assertThat(message.subject()).isEqualTo("We're double-checking your statement");
        // The two promises the held screen makes too: a person, and a time.
        assertThat(message.text()).contains("by hand").contains("48 hours")
                .contains("keep using Fynora");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    @Test
    void statementRejected_saysNothingWasAddedHasNoButtonAndSendsFromSupport() {
        EmailMessage message = provider.buildStatementRejectedMessage("user@example.test");

        assertThat(message.subject()).isEqualTo("Your statement wasn't imported");
        assertThat(message.text()).contains("Nothing was added to your accounts.");
        assertThat(message.text()).doesNotContain("Review statement");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        // It never promises a later import (nothing reopens a rejected statement), and the support
        // footer is its one invitation to reply -- not a second line in the body saying the same.
        assertThat(message.text()).doesNotContain("import it later");
        assertThat(message.text().toLowerCase().split("reply to this email", -1)).hasSize(2);
    }

    @Test
    void confirmReminder_saysADayIsLeftAndLinksToTheUnfinishedImportsList() {
        EmailMessage message = provider.buildStatementConfirmReminderMessage("user@example.test", 1);

        assertThat(message.subject()).isEqualTo("Your statement is waiting to be confirmed");
        assertThat(message.text()).contains("Your statement is ready and waiting for you.")
                .contains("less than a day left").contains("upload it again later")
                .contains("https://app.fynora.net/app/imports/new\n").contains("Review and confirm")
                .contains("https://app.fynora.net/app/settings?tab=notifications");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    @Test
    void confirmReminder_countsSeveralStatements() {
        EmailMessage message = provider.buildStatementConfirmReminderMessage("user@example.test", 3);

        assertThat(message.subject()).isEqualTo("Your statements are waiting to be confirmed");
        assertThat(message.text()).contains("3 of your statements are ready and waiting for you.")
                .contains("upload them again later").contains("Review statements");
    }

    @Test
    void ticketReceived_namesTheReferenceLinksToTheTicketAndSendsFromSupport() {
        EmailMessage message = provider.buildSupportTicketReceivedMessage("user@example.test", "SUP-000123",
                "11111111-1111-1111-1111-111111111111");

        assertThat(message.subject()).isEqualTo("We received your support request SUP-000123");
        assertThat(message.text()).contains("reference SUP-000123.")
                .contains("We'll email you when")
                .contains("https://app.fynora.net/app/support/11111111-1111-1111-1111-111111111111\n")
                .contains("View your request");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    /** The reply invitation is the footer's alone, and a notification the user cannot switch off
     *  must not point at a settings page that has no switch for it. */
    @Test
    void ticketReceived_saysReplyOnceAndCarriesNoOptOutLine() {
        String html = provider.buildSupportTicketReceivedMessage("user@example.test", "SUP-000123",
                "11111111-1111-1111-1111-111111111111").text();

        assertThat(html.split("Reply to this email", -1)).hasSize(2);
        assertThat(html).doesNotContain("notification settings").doesNotContain("Turn them off");
    }

    @Test
    void ticketReceived_withNoTicketIdHasNoButton_andEscapesTheReference() {
        String html = provider.buildSupportTicketReceivedMessage("user@example.test", "SUP-<1>", null).html();

        assertThat(html).doesNotContain("View your request").doesNotContain("/app/support/")
                .contains("SUP-&lt;1&gt;").doesNotContain("SUP-<1>");
    }

    /** Both statement emails are FINANCIAL notifications a user can switch off, so both say where. */
    @Test
    void statementEmails_linkToTheNotificationSettingsWhereTheyCanBeTurnedOff() {
        String ready = provider.buildStatementReadyMessage(
                "user@example.test", "HDFC Bank", "11111111-1111-1111-1111-111111111111").text();
        String held = provider.buildStatementHeldMessage("user@example.test").text();
        String rejected = provider.buildStatementRejectedMessage("user@example.test").text();

        assertThat(ready).contains("https://app.fynora.net/app/settings?tab=notifications");
        assertThat(held).contains("https://app.fynora.net/app/settings?tab=notifications");
        assertThat(rejected).contains("https://app.fynora.net/app/settings?tab=notifications");
        assertThat(ready).contains("notification settings");
    }

    /** A security email cannot be switched off, so it must not claim it can. */
    @Test
    void securityEmails_carryNoOptOutLine() {
        String otp = provider.buildLoginOtpMessage("jane@example.com", "482913").text();
        String reset = provider.buildPasswordResetMessage(
                "user@example.test", "https://app.fynora.net/reset-password?token=abc").text();

        assertThat(otp).doesNotContain("notification settings");
        assertThat(reset).doesNotContain("notification settings");
    }

    @Test
    void loginOtp_containsTheCodeAndNoCtaButton() {
        EmailMessage message = provider.buildLoginOtpMessage("jane@example.com", "482913");

        assertThat(message.to()).isEqualTo("jane@example.com");
        assertThat(message.subject()).contains("code");
        assertThat(message.text()).contains("482913");
        assertThat(message.text()).contains("5 minutes");
    }
    @Test
    void resendRequest_greetsByName_numbersTheSteps_linksToImport_andSendsFromSupport() {
        EmailMessage message = provider.buildResendRequestMessage("user@example.test", "Asha",
                java.time.LocalDate.of(2026, 11, 29));

        assertThat(message.subject()).isEqualTo("Please send us your statement again");
        assertThat(message.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        assertThat(message.text()).contains("Hi Asha,")
                .contains("upload on 29 November didn't go through")
                .contains("1. Open Fynora, go to Import, and choose the same statement.")
                .contains("2. If it asks for a password, enter it, then tap Upload statement.")
                .contains("tap Keep password and send for review.")
                .contains("Open Import").contains("https://app.fynora.net/app/imports/new\n")
                .contains("Team Fynora");
    }

    @Test
    void resendRequest_withoutAName_greetsThere_andEscapesWhateverItIsGiven() {
        assertThat(provider.buildResendRequestMessage("user@example.test", null,
                java.time.LocalDate.of(2026, 11, 29)).html()).contains("Hi there,");
        assertThat(provider.buildResendRequestMessage("user@example.test", "<b>x</b>",
                java.time.LocalDate.of(2026, 11, 29)).html())
                .contains("Hi &lt;b&gt;x&lt;/b&gt;,").doesNotContain("<b>x</b>");
    }

    /** The code shows on a locked phone if it is in the subject or the line an inbox previews. */
    @Test
    void loginOtp_codeIsOnlyInTheBody() {
        EmailMessage message = provider.buildLoginOtpMessage("jane@example.com", "482913");

        assertThat(message.subject()).doesNotContain("482913");
        assertThat(message.html().split("482913", -1)).hasSize(2);
        assertThat(message.html().indexOf("482913")).isGreaterThan(message.html().indexOf("Enter this code"));
    }

    @Test
    void accountLocked_withNoPhoneNumberOnTheAccount_offersNoReset() {
        String text = provider.buildAccountLockedMessage("user@example.test", Instant.now(), Instant.now(), null, null,
                false, false).text();

        assertThat(text).doesNotContain("Reset").doesNotContain("forgot-password").contains("unlocks by itself");
    }

    @Test
    void times_areIndiaTime_writtenOneWay() {
        assertThat(ResendEmailProvider.when(Instant.parse("2031-03-04T16:35:00Z"))).isEqualTo("4 Mar 2031, 10:05 pm IST");
        assertThat(ResendEmailProvider.when(Instant.parse("2031-03-04T18:30:00Z"))).isEqualTo("5 Mar 2031, 12:00 am IST");
        assertThat(ResendEmailProvider.when(Instant.parse("2031-03-04T06:30:00Z"))).isEqualTo("4 Mar 2031, 12:00 pm IST");
    }
}
