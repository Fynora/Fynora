package com.finora.service;

import com.finora.config.EmailProperties;
import com.finora.util.EmailMasking;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.boot.http.client.ClientHttpRequestFactoryBuilder;
import org.springframework.boot.http.client.ClientHttpRequestFactorySettings;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Sends real emails via Resend's HTTP API (https://resend.com) — chosen for a dead-simple API
 * (one POST, no SDK needed) and a generous free tier suitable for a pre-launch app. Uses
 * Spring's RestClient (built into spring-web since Boot 3.2, no new dependency needed).
 *
 * A send failure here is deliberately swallowed (logged, not rethrown, reflected only in
 * EmailResult.success()) rather than failing the caller's whole request — e.g. a user whose
 * forgotPassword() request succeeded server-side shouldn't see an error just because the email
 * provider had a transient hiccup; the generic "if an account exists..." response is still
 * accurate either way.
 */
public class ResendEmailProvider implements EmailProvider {

    private static final Logger log = LoggerFactory.getLogger(ResendEmailProvider.class);
    private static final String RESEND_API_URL = "https://api.resend.com/emails";

    private final EmailProperties emailProperties;
    private final RestClient restClient;

    /**
     * Connect and read timeouts, both of them, because {@code RestClient.create()} sets neither.
     *
     * <p>BH-016. Without a read timeout this call can block for as long as the far end keeps the
     * socket open. That used to happen inside a {@code @Transactional} method, holding one of ten
     * pooled database connections, so a hung Resend endpoint starved the whole application rather
     * than just delaying an email. The sends have moved after commit, which fixes the connection
     * half -- but an unbounded wait would still pin a request thread indefinitely, so the timeout
     * is the other half rather than an alternative to it.
     *
     * <p>Ten seconds to connect and twenty to read: an email is a best-effort notification whose
     * failure is already swallowed into {@link EmailResult}, so waiting longer buys nothing anybody
     * is waiting for.
     */
    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration READ_TIMEOUT = Duration.ofSeconds(20);

    public ResendEmailProvider(EmailProperties emailProperties) {
        this.emailProperties = emailProperties;
        ClientHttpRequestFactorySettings timeouts = ClientHttpRequestFactorySettings.defaults()
                .withConnectTimeout(CONNECT_TIMEOUT)
                .withReadTimeout(READ_TIMEOUT);
        this.restClient = RestClient.builder()
                .requestFactory(ClientHttpRequestFactoryBuilder.detect().build(timeouts))
                .build();
    }

    @Override
    public boolean isConfigured() { return true; }

    /** Resend's own response shape -- {"id": "..."} on success. Only the field this app actually
     *  reads is modeled; unknown fields are ignored by Jackson's default configuration. */
    private record ResendResponse(String id) {}

    @Override
    public EmailResult send(EmailMessage message) {
        String html = applyTemplateVariables(message.html(), message.templateVariables());
        String text = applyTemplateVariables(message.text(), message.templateVariables());

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("from", fromHeader(message.sender()));
        body.put("to", List.of(message.to()));
        body.put("subject", message.subject());
        if (html != null) body.put("html", html);
        if (text != null) body.put("text", text);
        if (!message.attachments().isEmpty()) {
            body.put("attachments", message.attachments().stream()
                    .map(a -> Map.of("filename", a.filename(), "content", Base64.getEncoder().encodeToString(a.content())))
                    .toList());
        }

        try {
            ResendResponse response = restClient.post()
                    .uri(RESEND_API_URL)
                    .header("Authorization", "Bearer " + emailProperties.getApiKey())
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .body(ResendResponse.class);
            String messageId = response != null ? response.id() : null;
            log.info("Email sent via Resend to {} (subject=\"{}\", messageId={})",
                    EmailMasking.mask(message.to()), message.subject(), messageId);
            return EmailResult.success(ProviderType.RESEND, messageId);
        } catch (Exception e) {
            log.error("Failed to send email to {} (subject=\"{}\"): {}",
                    EmailMasking.mask(message.to()), message.subject(), e.getMessage());
            return EmailResult.failure(ProviderType.RESEND, e.getMessage());
        }
    }

    /** "Name <email>" when EMAIL_FROM_NAME is set, matching how every real mail client renders
     *  a display name -- otherwise just the bare address, exactly today's existing behavior.
     *  {@code sender} picks which of the three configured addresses this particular message goes
     *  out under -- see {@link EmailMessage.Sender}'s own doc for which emails ask for which. */
    private String fromHeader(EmailMessage.Sender sender) {
        String address = switch (sender) {
            case SUPPORT -> emailProperties.getSupportFromAddress();
            case BILLING -> emailProperties.getBillingFromAddress();
            case DEFAULT -> emailProperties.getFromAddress();
        };
        String fromName = emailProperties.getFromName();
        return (fromName != null && !fromName.isBlank())
                ? fromName + " <" + address + ">"
                : address;
    }

    private static String applyTemplateVariables(String content, Map<String, String> variables) {
        if (content == null || variables.isEmpty()) return content;
        String result = content;
        for (Map.Entry<String, String> entry : variables.entrySet()) {
            result = result.replace("{{" + entry.getKey() + "}}", entry.getValue());
        }
        return result;
    }

    /** "2 Jan 2027, 10:42 am IST". India time, always labelled: Fynora's customers are in India, and
     *  someone reading a security alert should not have to convert from UTC to know whether the time was
     *  theirs. Fixed ENGLISH: every recipient sees the same email. */
    static String when(Instant at) {
        return WHEN.format(at.atZone(INDIA)).replace("AM", "am").replace("PM", "pm") + " IST";
    }

    private static final DateTimeFormatter WHEN = DateTimeFormatter.ofPattern("d MMM yyyy, h:mm a", Locale.ENGLISH);
    private static final DateTimeFormatter LONG_DATE = DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH);
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

    private static final String IP_NOTE = "Can look unfamiliar on shared networks and VPNs";
    private static final String SECURE_EVERYTHING = "Change your password and secure your email and Google or Apple "
            + "account as soon as you can, then contact us.";

    /** Where a request came from. Both labels describe a request that may be someone else's, so they are
     *  escaped like everything else ({@link EmailBody}) and left out when unknown. The note is not
     *  decoration: an address is often a shared network's or a VPN's, and an unexplained one reads as
     *  more precise than it is. */
    private static EmailBody.Facts from(EmailBody.Facts facts, String device, String ip) {
        return facts.add("Device", known(device)).add("IP address", known(ip), IP_NOTE);
    }

    /** Left out: "Unknown", stored where the request said nothing ({@link SignInAlertNotifier}), and
     *  "Other", the label for a browser or device the user agent does not name. Neither tells the owner
     *  anything about who it was. */
    private static String known(String value) {
        return SignInAlertNotifier.UNKNOWN.equals(value) || "Other".equals(value) ? null : value;
    }

    private static EmailBody.Facts facts() {
        return new EmailBody.Facts();
    }

    private String web(String path) {
        return emailProperties.resolveBaseUrl(null) + path;
    }

    private EmailMessage message(String to, String subject, EmailLayout.Kind kind, String preview, String heading,
                                 EmailBody body, EmailMessage.Sender sender, EmailLayout.Footer footer, String manageUrl) {
        EmailLayout.Rendered r = EmailLayout.render(new EmailLayout.Frame(kind, preview, footer,
                emailProperties.resolveBaseUrl(null), emailProperties.getSupportFromAddress(), manageUrl), heading, body);
        return new EmailMessage(to, subject, r.html(), r.text(), null, null, sender);
    }

    /** From noreply@, giving the support address. */
    private EmailMessage fromNoReply(String to, String subject, EmailLayout.Kind kind, String preview, String heading, EmailBody body) {
        return message(to, subject, kind, preview, heading, body, EmailMessage.Sender.DEFAULT, EmailLayout.Footer.SUPPORT_LINK, null);
    }

    /** From support@, where a reply reaches a person. */
    private EmailMessage fromSupport(String to, String subject, EmailLayout.Kind kind, String preview, String heading, EmailBody body) {
        return message(to, subject, kind, preview, heading, body, EmailMessage.Sender.SUPPORT, EmailLayout.Footer.SUPPORT_REPLY, null);
    }

    /** Every statement email is a FINANCIAL notification (StatementStatusNotifier), which the user
     *  can switch off, so each carries the opt-out line. */
    private EmailMessage aboutStatements(String to, String subject, String preview, String heading, EmailBody body) {
        return message(to, subject, EmailLayout.Kind.STATEMENTS, preview, heading, body, EmailMessage.Sender.SUPPORT,
                EmailLayout.Footer.SUPPORT_REPLY, web(EmailLayout.NOTIFICATION_SETTINGS_PATH));
    }

    @Override
    public EmailResult sendPasswordResetEmail(String toEmail, String resetLink) {
        return send(buildPasswordResetMessage(toEmail, resetLink));
    }

    EmailMessage buildPasswordResetMessage(String toEmail, String resetLink) {
        return fromNoReply(toEmail, "Reset your Fynora password", EmailLayout.Kind.SECURITY,
                "The link works once and expires in 30 minutes.", "Reset your password", new EmailBody()
                        .p("We received a request to reset your Fynora password. Choose a new one here.")
                        .button("Reset password", resetLink)
                        .small("The link works once and expires in 30 minutes. If you didn't ask for this, you can "
                                + "ignore it. Your password hasn't changed."));
    }

    @Override
    public EmailResult sendEmailVerificationEmail(String toEmail, String verifyLink) {
        return send(buildEmailVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildEmailVerificationMessage(String toEmail, String verifyLink) {
        return fromNoReply(toEmail, "Verify your email address", EmailLayout.Kind.SECURITY,
                "Confirm this address is yours. The link expires in 24 hours.", "Verify your email address", new EmailBody()
                        .p("Confirm this address is yours to finish setting up your Fynora account.")
                        .button("Verify email", verifyLink)
                        .small("The link expires in 24 hours. If you didn't create a Fynora account, you can ignore this email."));
    }

    @Override
    public EmailResult sendAdminEmailVerificationEmail(String toEmail, String verifyLink) {
        return send(buildAdminEmailVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildAdminEmailVerificationMessage(String toEmail, String verifyLink) {
        return fromNoReply(toEmail, "Verify your Fynora admin email address", EmailLayout.Kind.SECURITY,
                "The link expires in 24 hours.", "Verify your admin email", new EmailBody()
                        .p("You have an account on the Fynora admin portal. Verify this address so that security emails "
                                + "about your admin account, such as two-step sign-in being turned off, reach you.")
                        .p("Open the link in the browser where you sign in to the admin portal. If you are not signed in, "
                                + "it will ask you to sign in first.")
                        .button("Verify email", verifyLink)
                        .small("The link expires in 24 hours. If it has expired, sign in to the admin portal and choose "
                                + "\"Send the link again\" under Settings.")
                        .small("If you don't expect to have a Fynora admin account, don't open the link, and tell us at "
                                + "the address below."));
    }

    @Override
    public EmailResult sendEmailChangeVerificationEmail(String toEmail, String verifyLink) {
        return send(buildEmailChangeVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildEmailChangeVerificationMessage(String toEmail, String verifyLink) {
        return fromNoReply(toEmail, "Confirm your new email address", EmailLayout.Kind.SECURITY,
                "The link expires in 15 minutes.", "Confirm your new email address", new EmailBody()
                        .p("Confirm this address to finish changing the email on your Fynora account.")
                        .button("Confirm email", verifyLink)
                        .small("The link expires in 15 minutes. If you didn't ask for this, you can ignore it. The "
                                + "account's email changes only when this address is confirmed."));
    }

    @Override
    public EmailResult sendLoginOtpEmail(String toEmail, String code) {
        return send(buildLoginOtpMessage(toEmail, code));
    }

    /** The code is never in the subject or the preview line: both show on a locked phone. */
    EmailMessage buildLoginOtpMessage(String toEmail, String code) {
        return fromNoReply(toEmail, "Your Fynora sign-in code", EmailLayout.Kind.SECURITY,
                "Open this email to see it. It expires in 5 minutes.", "Your sign-in code", new EmailBody()
                        .p("Enter this code to sign in to Fynora.")
                        .code(code)
                        .p("It expires 5 minutes after you asked for it.")
                        .small("Don't share it with anyone, even someone who says they're from Fynora. If you didn't ask "
                                + "for it, you can ignore this email."));
    }

    @Override
    public EmailResult sendNewSignInEmail(String toEmail, String device, String browser, String ip, String time,
                                          boolean adminAccount) {
        return send(buildNewSignInMessage(toEmail, device, browser, ip, time, adminAccount));
    }

    EmailMessage buildNewSignInMessage(String toEmail, String device, String browser, String ip, String time,
                                       boolean adminAccount) {
        EmailBody body = new EmailBody()
                .p("Your account was signed in to from a browser or device we didn't recognise. If this was you, "
                        + "there's nothing to do.")
                .facts(facts().add("When", time).add("Device", known(device)).add(SignInLabels.APP.equals(browser) ? "App" : "Browser", known(browser))
                        .add("IP address", known(ip), IP_NOTE))
                .section("Wasn't you?", "Change your password, then sign out any device you don't know.")
                .button("Review account security", securityUrl(adminAccount));
        if (!adminAccount) {
            body.small("Prefer not to use the button? Open Fynora yourself and go to Settings, then Security.");
        }
        return fromNoReply(toEmail, "New sign-in to your Fynora account", EmailLayout.Kind.SECURITY,
                "Check it was you.", "New sign-in to your account", body);
    }

    @Override
    public EmailResult sendSignInCodePausedEmail(String toEmail, String count, String ip, String time, boolean adminAccount) {
        return send(buildSignInCodePausedMessage(toEmail, count, ip, time, adminAccount));
    }

    EmailMessage buildSignInCodePausedMessage(String toEmail, String count, String ip, String time, boolean adminAccount) {
        return fromNoReply(toEmail, "Sign-in by emailed code is paused on your Fynora account", EmailLayout.Kind.SECURITY,
                "It will work again within 24 hours. Other ways to sign in still work.", "Sign-in by emailed code is paused",
                new EmailBody()
                        .p("Too many incorrect codes were entered, so we paused this way of signing in to keep anyone "
                                + "from guessing one. It will work again within 24 hours.")
                        .p("You can still sign in any other way you use, such as your password, Google or Apple.")
                        .facts(facts().add("Last one", time).add("Codes", count == null ? null : count + " incorrect in 24 hours")
                                .add("IP address", known(ip), IP_NOTE))
                        .section("Wasn't you?", "Someone may be trying to get in to your account. Change your password, "
                                + "then sign out any device you don't know.")
                        .button("Review account security", securityUrl(adminAccount)));
    }

    /** The screen that lists signed-in devices: the admin portal's own for an admin account, which
     *  cannot sign in to the customer website. */
    private String securityUrl(boolean adminAccount) {
        return emailProperties.accountBaseUrl(adminAccount) + (adminAccount ? "/settings" : "/app/settings?tab=security");
    }

    private String forgotPasswordUrl(boolean adminAccount) {
        return emailProperties.accountBaseUrl(adminAccount) + "/forgot-password";
    }

    @Override
    public EmailResult sendWelcomeEmail(String toEmail, String fullName) {
        return send(buildWelcomeMessage(toEmail, fullName));
    }

    /** Sent once the phone number is verified ({@link WelcomeEmail}), so "your account is ready" is true
     *  and the button opens. Under /app/imports, the one import path the phone app opens. */
    EmailMessage buildWelcomeMessage(String toEmail, String fullName) {
        EmailBody body = new EmailBody()
                .p(ResendRequestEmail.greeting(ResendRequestEmail.firstNameOf(fullName)))
                .p("Your account is ready. Add your first bank statement and you'll see your month like this.");
        EmailCards.exampleMonth(body)
                .button("Add a statement", web("/app/imports/new"))
                .small("The PDF statement from your bank is all you need. Fynora never asks for your bank login.")
                .small("Didn't sign up? Someone may have typed your address by mistake. You can ignore this email.");
        return fromNoReply(toEmail, "Welcome to Fynora", EmailLayout.Kind.WELCOME,
                "Your account is ready. Add your first statement.", "Welcome to Fynora", body);
    }

    @Override
    public EmailResult sendPasswordChangedEmail(String toEmail, Instant changedAt, String device, String browser,
                                                boolean adminAccount) {
        return send(buildPasswordChangedMessage(toEmail, changedAt, device, browser, adminAccount));
    }

    /** The button resets rather than opening settings: a reader who did not make this change does not
     *  know the password any more, and a reset signs out whoever does. */
    EmailMessage buildPasswordChangedMessage(String toEmail, Instant changedAt, String device, String browser,
                                             boolean adminAccount) {
        return fromNoReply(toEmail, "Your Fynora password was changed", EmailLayout.Kind.SECURITY,
                "Other devices were signed out. Check it was you.", "Your password was changed", new EmailBody()
                        .p("Any other device signed in to your account has been signed out. If you made this change, "
                                + "there's nothing to do.")
                        .facts(facts().add("When", when(changedAt)).add("Device", known(device)).add(SignInLabels.APP.equals(browser) ? "App" : "Browser", known(browser)))
                        .section("Wasn't you?", "Reset your password now. That signs out every device, including the one "
                                + "that made this change. Then email us.")
                        .button("Reset password", forgotPasswordUrl(adminAccount)));
    }

    @Override
    public EmailResult sendEmailAddressChangedEmail(String toOldEmail, Instant changedAt) {
        return send(buildEmailAddressChangedMessage(toOldEmail, changedAt));
    }

    EmailMessage buildEmailAddressChangedMessage(String toOldEmail, Instant changedAt) {
        // No button and no link to the app: someone who did not make this change may already be
        // signed out everywhere, and a password reset would now go to the new address. A reply is
        // the one thing this reader can certainly still do, so the message goes out from support@.
        // No device, network address or new address either: see EmailProvider for who may be reading.
        return fromSupport(toOldEmail, "The email address on your Fynora account was changed", EmailLayout.Kind.SECURITY,
                "Messages no longer come to this address. Check it was you.", "Your email address was changed", new EmailBody()
                        .p("Messages about your Fynora account, including password reset links, now go to the new address "
                                + "and no longer to this one. If you made this change, there's nothing to do.")
                        .facts(facts().add("When", when(changedAt)))
                        .section("Wasn't you?", "Reply to this email straight away so we can help you secure your account."));
    }

    @Override
    public EmailResult sendPhoneNumberChangedEmail(String toEmail, String newPhoneNumber, boolean replaced,
                                                   boolean bySupport, Instant changedAt, String device, String ip) {
        return send(buildPhoneNumberChangedMessage(toEmail, newPhoneNumber, replaced, bySupport, changedAt, device, ip));
    }

    EmailMessage buildPhoneNumberChangedMessage(String toEmail, String newPhoneNumber, boolean replaced,
                                                boolean bySupport, Instant changedAt, String device, String ip) {
        String ending = lastDigits(newPhoneNumber);
        EmailBody.Facts facts = facts().add("When", when(changedAt))
                .add("Number", ending.isEmpty() ? null : "Ending in " + ending);
        // An admin's device and address say nothing to the customer about who is on their account,
        // so they are never shown for a change support made, whatever the caller passed.
        if (bySupport) facts.add("Changed by", "Fynora support");
        else from(facts, device, ip);
        EmailBody body = new EmailBody()
                .p("This number is used to sign in to your account and to confirm changes to it."
                        + (bySupport ? "" : " If you made this change, there's nothing to do."))
                .facts(facts);
        if (bySupport) body.section("Didn't ask for this?", "Reply to this email straight away.");
        else body.section("Wasn't you?", "Change your password, then reply to this email straight away.");
        return fromSupport(toEmail, replaced ? "The phone number on your Fynora account was changed"
                        : "A phone number was added to your Fynora account", EmailLayout.Kind.SECURITY,
                "Check it was you.", replaced ? "Your phone number was changed" : "A phone number was added", body);
    }

    /** The last three digits of a phone number, enough for its owner to recognise it; empty when
     *  the value has fewer than seven digits, where three would be most of it. */
    static String lastDigits(String phoneNumber) {
        if (phoneNumber == null) return "";
        String digits = phoneNumber.replaceAll("\\D", "");
        return digits.length() < 7 ? "" : digits.substring(digits.length() - 3);
    }

    @Override
    public EmailResult sendAccountDeactivatedEmail(String toEmail, Instant deactivatedAt, String device, String ip) {
        return send(buildAccountDeactivatedMessage(toEmail, deactivatedAt, device, ip));
    }

    EmailMessage buildAccountDeactivatedMessage(String toEmail, Instant deactivatedAt, String device, String ip) {
        return fromNoReply(toEmail, "Your Fynora account was deactivated", EmailLayout.Kind.SECURITY,
                "Your data is kept. Sign in at any time to come back.", "Your account was deactivated", new EmailBody()
                        .p("Your data is kept while your account is deactivated. Sign in again at any time to reactivate it.")
                        .facts(from(facts().add("When", when(deactivatedAt)), device, ip))
                        .section("Wasn't you?", "Sign in, change your password and contact us straight away."));
    }

    @Override
    public EmailResult sendAccountLockedEmail(String toEmail, Instant lockedAt, Instant unlocksAt, String device, String ip,
                                              boolean adminAccount, boolean canResetPassword) {
        return send(buildAccountLockedMessage(toEmail, lockedAt, unlocksAt, device, ip, adminAccount, canResetPassword));
    }

    EmailMessage buildAccountLockedMessage(String toEmail, Instant lockedAt, Instant unlocksAt, String device, String ip,
                                           boolean adminAccount, boolean canResetPassword) {
        EmailBody body = new EmailBody()
                .p("The wrong password was entered too many times. None of those attempts got in.")
                .facts(from(facts().add("Locked", when(lockedAt)).add("Unlocks", when(unlocksAt)), device, ip));
        if (canResetPassword) {
            body.section("Not you, or don't want to wait?", "Reset your password. That lifts the lock and signs out every device.")
                    .button("Reset password", forgotPasswordUrl(adminAccount));
        } else {
            // A reset needs the account's phone number. Without one (a Google or Apple account part way
            // through setting up) the reset page would only refuse.
            body.p("The account unlocks by itself, so there's nothing to do.");
        }
        return fromNoReply(toEmail, "Your Fynora account is locked for now", EmailLayout.Kind.SECURITY,
                "None of the attempts got in. It unlocks by itself.", "Your account is locked for now", body);
    }

    @Override
    public EmailResult sendTwoStepPausedEmail(String toEmail, Instant pausedAt, Instant resumesAt, String device, String ip) {
        return send(buildTwoStepPausedMessage(toEmail, pausedAt, resumesAt, device, ip));
    }

    EmailMessage buildTwoStepPausedMessage(String toEmail, Instant pausedAt, Instant resumesAt, String device, String ip) {
        return fromNoReply(toEmail, "Two-step sign-in for your Fynora account was paused", EmailLayout.Kind.SECURITY,
                "Too many incorrect codes were entered. None of them worked.", "Two-step sign-in is paused", new EmailBody()
                        .p("Too many incorrect codes from your authenticator app were entered. None of those codes worked.")
                        .facts(from(facts().add("Paused", when(pausedAt)).add("Try again", "From " + when(resumesAt)), device, ip))
                        .section("Wasn't you?", "To reach the code step, someone first had to sign in with your password, a "
                                + "sign-in code, or your Google or Apple account. " + SECURE_EVERYTHING));
    }

    @Override
    public EmailResult sendTwoStepChangedEmail(String toEmail, TwoStepChange change, Instant at, String device, String ip) {
        return send(buildTwoStepChangedMessage(toEmail, change, at, device, ip));
    }

    EmailMessage buildTwoStepChangedMessage(String toEmail, TwoStepChange change, Instant at, String device, String ip) {
        String heading;
        String subject;
        String what;
        switch (change) {
            case TURNED_ON -> {
                heading = "Two-step sign-in is on";
                subject = "Two-step sign-in is now on for your Fynora account";
                what = "Signing in now also needs a code from your authenticator app, or one of your recovery codes. Every other device was signed out.";
            }
            case TURNED_OFF -> {
                heading = "Two-step sign-in is off";
                subject = "Two-step sign-in was turned off for your Fynora account";
                what = "Signing in no longer needs a code from your authenticator app. Every other device was signed out.";
            }
            case PASSKEY_ADDED -> {
                heading = "New passkey added";
                subject = "A passkey was added to your Fynora account";
                what = "It signs in on its own, without your password or a code from your authenticator app. If you didn't add it, remove it under Settings in the admin portal.";
            }
            case PASSKEY_REMOVED -> {
                heading = "Passkey removed";
                subject = "A passkey was removed from your Fynora account";
                what = "It can no longer be used to sign in.";
            }
            default -> {
                heading = "New recovery codes";
                subject = "New two-step recovery codes for your Fynora account";
                what = "New recovery codes were made for your account. The old ones no longer work.";
            }
        }
        return fromNoReply(toEmail, subject, EmailLayout.Kind.SECURITY, "Check it was you.", heading, new EmailBody()
                .p(what)
                .facts(from(facts().add("When", when(at)), device, ip))
                .section("Wasn't you?", SECURE_EVERYTHING));
    }

    @Override
    public EmailResult sendTwoStepSkippedEmail(String toEmail, Instant signedInAt, String device, String ip) {
        return send(buildTwoStepSkippedMessage(toEmail, signedInAt, device, ip));
    }

    EmailMessage buildTwoStepSkippedMessage(String toEmail, Instant signedInAt, String device, String ip) {
        return fromNoReply(toEmail, "A sign-in to your Fynora account skipped the two-step code", EmailLayout.Kind.SECURITY,
                "Your two-step setting hasn't changed. Check it was you.", "Signed in without your two-step code", new EmailBody()
                        .p("There was a sign-in to your account without a code from your authenticator app. We've switched "
                                + "the code step off for now while we fix a problem with it.")
                        .p("Your two-step setting hasn't changed, and the code step will come back on without you doing anything.")
                        .facts(from(facts().add("When", when(signedInAt)), device, ip))
                        .section("Wasn't you?", SECURE_EVERYTHING));
    }

    @Override
    public EmailResult sendAccountSuspendedEmail(String toEmail, String reasonText, String message, String storeName) {
        return send(buildAccountSuspendedMessage(toEmail, reasonText, message, storeName));
    }

    EmailMessage buildAccountSuspendedMessage(String toEmail, String reasonText, String message, String storeName) {
        EmailBody body = new EmailBody().p("We've suspended your Fynora account. " + reasonText);
        if (message != null && !message.isBlank()) body.quote("Message from Fynora", message.strip());
        body.heading("What you can still do");
        body.p("While your account is suspended, you can't use Fynora's features. When you sign in on the Fynora website, you can still:")
                .bullets(List.of("read why it was suspended", "appeal, if you think this is a mistake",
                        "download a copy of your data", "ask us to delete your account"))
                // The website, not "sign in" in general: the apps already in the stores show only the old
                // "suspended" message, so the website is where these options are today.
                .button("Sign in on the website", web("/auth"))
                .small("If you pay for Fynora Plus on our website, it won't renew. It stays paid until the end of the "
                        + "period you've paid for.");
        if (storeName != null) {
            body.p("You pay for Fynora Plus through " + storeName + ". Fynora can't stop it, so cancel it in " + storeName
                    + " if you don't want to be charged again.");
        }
        return fromNoReply(toEmail, "Your Fynora account has been suspended", EmailLayout.Kind.ACCOUNT,
                "Why, and what you can still do.", "Your account has been suspended", body);
    }

    @Override
    public EmailResult sendSuspensionLiftedEmail(String toEmail) {
        return send(buildSuspensionLiftedMessage(toEmail));
    }

    EmailMessage buildSuspensionLiftedMessage(String toEmail) {
        return fromNoReply(toEmail, "Your Fynora account is active again", EmailLayout.Kind.ACCOUNT,
                "You can sign in and use Fynora again.", "Your account is active again", new EmailBody()
                        .p("We've lifted the suspension on your Fynora account. You can sign in and use Fynora again.")
                        .small("If you pay for Fynora Plus on our website, its automatic renewal was turned off when your "
                                + "account was suspended. Settings shows whether you can turn renewal back on; if not, you "
                                + "can subscribe again when your current period ends."));
    }

    @Override
    public EmailResult sendAccountReactivatedEmail(String toEmail) {
        return send(buildAccountReactivatedMessage(toEmail));
    }

    EmailMessage buildAccountReactivatedMessage(String toEmail) {
        return fromNoReply(toEmail, "Your Fynora account was reactivated", EmailLayout.Kind.SECURITY,
                "Check it was you.", "Welcome back", new EmailBody()
                        .p("Your Fynora account has been reactivated. If this was you, there's nothing to do.")
                        .section("Wasn't you?", "Change your password straight away and contact us."));
    }

    @Override
    public EmailResult sendAccountDeletedEmail(String toEmail, Instant deletedAt) {
        return send(buildAccountDeletedMessage(toEmail, deletedAt));
    }

    EmailMessage buildAccountDeletedMessage(String toEmail, Instant deletedAt) {
        return fromNoReply(toEmail, "Your Fynora account has been deleted", EmailLayout.Kind.SECURITY,
                "Your account and its data are gone. This cannot be undone.", "Your account was deleted", new EmailBody()
                        .p("Your Fynora account and its data were deleted. This cannot be undone. Our privacy policy "
                                + "explains the few records we keep.")
                        .facts(facts().add("When", when(deletedAt)))
                        .section("Wasn't you?", "Contact us immediately."));
    }

    @Override
    public EmailResult sendSubscriptionActivatedEmail(String toEmail, String fullName, String planName, String billingCycle) {
        return send(buildSubscriptionActivatedMessage(toEmail, fullName, planName, billingCycle));
    }

    EmailMessage buildSubscriptionActivatedMessage(String toEmail, String fullName, String planName, String billingCycle) {
        return message(toEmail, "Your Fynora " + planName + " subscription is active", EmailLayout.Kind.BILLING,
                "You can see your plan and payments in Billing.", "Your subscription is active", new EmailBody()
                        .p(greeting(fullName))
                        .p("Thank you for subscribing. Everything in your plan is on now.")
                        .facts(facts().add("Plan", "Fynora " + planName)
                                .add("Billed", "YEARLY".equals(billingCycle) ? "Yearly" : "Monthly"))
                        .button("Open Billing", web("/app/billing"))
                        .small("See your plan and payments, or make changes, any time in Billing."),
                EmailMessage.Sender.BILLING, EmailLayout.Footer.SUPPORT_REPLY, null);
    }

    /** "Hi Asha," from the account's full name, or "Hi there," when it holds no usable one. */
    private static String greeting(String fullName) {
        return ResendRequestEmail.greeting(ResendRequestEmail.firstNameOf(fullName));
    }

    @Override
    public EmailResult sendPlusGiftEmail(String toEmail, String firstName, int months, Instant endsAt) {
        return send(buildPlusGiftMessage(toEmail, firstName, months, endsAt));
    }

    EmailMessage buildPlusGiftMessage(String toEmail, String firstName, int months, Instant endsAt) {
        String length = months == 1 ? "1 month" : months + " months";
        String endDate = LONG_DATE.format(endsAt.atZone(INDIA));
        EmailBody body = new EmailBody()
                .p(ResendRequestEmail.greeting(firstName))
                .p("Thank you for using Fynora. We've added " + length + " of Plus to your account.");
        EmailCards.plusUntil(body, endDate)
                .heading("What you can do now")
                .bullets(List.of("Add as many accounts as you like", "Upload statements longer than one month",
                        "See spending trends, top merchants and year by year", "Ask Fyn with no daily limit (fair use)"))
                .button("Open Fynora", web("/app"))
                .small("Nothing to pay and nothing to cancel. When Plus ends, your account goes back to the Free plan "
                        + "and everything you've added stays.");
        return fromNoReply(toEmail, length + " of Fynora Plus, from us", EmailLayout.Kind.GIFT,
                "On now, until " + endDate + ". Nothing to pay.", length + " of Plus, from us", body);
    }

    @Override
    public EmailResult sendInvoiceEmail(String toEmail, String fullName, String planName, EmailAttachment invoicePdf) {
        EmailMessage message = buildInvoiceMessage(toEmail, fullName, planName);
        return send(new EmailMessage(message.to(), message.subject(), message.html(), message.text(),
                List.of(invoicePdf), message.templateVariables(), message.sender()));
    }

    EmailMessage buildInvoiceMessage(String toEmail, String fullName, String planName) {
        return message(toEmail, "Your Fynora invoice", EmailLayout.Kind.BILLING,
                "Thank you for your payment. Your invoice is attached.", "Payment received", new EmailBody()
                        .p(greeting(fullName))
                        .p("Thank you for your payment. Your invoice is attached.")
                        .facts(facts().add("Plan", "Fynora " + planName))
                        .button("Open Billing", web("/app/billing"))
                        .small("You can also view or download it any time from Billing in the app."),
                EmailMessage.Sender.BILLING, EmailLayout.Footer.SUPPORT_REPLY, null);
    }

    @Override
    public EmailResult sendStatementReadyEmail(String toEmail, String bankName, String jobId) {
        return send(buildStatementReadyMessage(toEmail, bankName, jobId));
    }

    /** The bank is named inside only: a subject shows on a locked phone. {@code "bank"} is the template
     *  row's stand-in for a name nobody detected (StatementStatusNotifier.notifyReady), not a name. */
    EmailMessage buildStatementReadyMessage(String toEmail, String bankName, String jobId) {
        return aboutStatements(toEmail, "Your statement is ready to review", "We've finished double-checking it.",
                "Your statement is ready to review", new EmailBody()
                        .p("We've finished double-checking it. Look through the transactions, then confirm to add them to Fynora.")
                        .facts(facts().add("Bank", "bank".equals(bankName) ? null : bankName))
                        .button("Review statement", web("/app/imports/" + jobId)));
    }

    @Override
    public EmailResult sendStatementHeldEmail(String toEmail) {
        return send(buildStatementHeldMessage(toEmail));
    }

    /** Same words as the held screen on web and mobile and as V263's template rows -- see that
     *  migration for why the copy names a time. */
    EmailMessage buildStatementHeldMessage(String toEmail) {
        return aboutStatements(toEmail, "We're double-checking your statement", "It takes up to 48 hours. There's nothing you need to do.",
                "We're double-checking your statement", new EmailBody()
                        .p("We're double-checking your statement by hand to check that every transaction was read correctly.")
                        .p("This takes up to 48 hours, and we'll notify you as soon as it's done.")
                        .p("There's nothing you need to do, and you can keep using Fynora in the meantime."));
    }

    @Override
    public EmailResult sendStatementRejectedEmail(String toEmail) {
        return send(buildStatementRejectedMessage(toEmail));
    }

    /** No reply line in the body: the footer already says it, and twice reads as filler. */
    EmailMessage buildStatementRejectedMessage(String toEmail) {
        return aboutStatements(toEmail, "Your statement wasn't imported", "Nothing was added to your accounts.",
                "Your statement wasn't imported", new EmailBody()
                        .p("We've finished double-checking your statement.")
                        .p("We couldn't confirm that every transaction in it was read correctly, so to keep your accounts "
                                + "accurate we haven't imported it.")
                        .p("Nothing was added to your accounts."));
    }

    @Override
    public EmailResult sendStatementConfirmReminderEmail(String toEmail, int waitingCount) {
        return send(buildStatementConfirmReminderMessage(toEmail, waitingCount));
    }

    EmailMessage buildStatementConfirmReminderMessage(String toEmail, int waitingCount) {
        boolean one = waitingCount <= 1;
        String waiting = one ? "Your statement is" : waitingCount + " of your statements are";
        String heading = one ? "Your statement is waiting to be confirmed" : "Your statements are waiting to be confirmed";
        // "48 hours" is ImportSessionService.SESSION_TTL, as in V269's template rows.
        return aboutStatements(toEmail, heading, "There's less than a day left.", heading, new EmailBody()
                .p(waiting + " ready and waiting for you. There's less than a day left. Confirm in Fynora, or upload "
                        + (one ? "it" : "them") + " again later.")
                // Like the first-statement email's button: the phone app opens /app/imports links only.
                .button(one ? "Review and confirm" : "Review statements", web("/app/imports/new"))
                .small("Transactions are added to your accounts only when you review and confirm them, and statements that "
                        + "aren't confirmed are removed 48 hours after they're ready. Statements you've already imported "
                        + "aren't affected."));
    }

    @Override
    public EmailResult sendFirstStatementEmail(String toEmail, String firstName, String sealedQuestion) {
        return send(buildFirstStatementMessage(toEmail, firstName, sealedQuestion));
    }

    /** Never how a bank builds a statement password (owner decision, 2026-10-31), only that the
     *  customer enters the one they already have. */
    EmailMessage buildFirstStatementMessage(String toEmail, String firstName, String sealedQuestion) {
        String heading = sealedQuestion == null ? "Add your first bank statement" : "Your question is still sealed";
        return aboutStatements(toEmail, heading, "It takes one PDF from your bank.", heading, new EmailBody()
                .p(ResendRequestEmail.greeting(firstName))
                .p(sealedQuestion == null
                        ? "Your Fynora account is set up, but it doesn't have a statement yet. Add one and Fynora lists "
                                + "your transactions and sorts them into categories."
                        : "Your friend asked: " + sealedQuestion + " Add one statement to see your answer.")
                .steps(List.of(
                        "Download a recent statement as a PDF from your bank's app or website, or find one your bank has emailed you.",
                        "Open Import in Fynora and choose the file.",
                        "If the PDF is locked, enter the password you use to open it.",
                        "Check the transactions and confirm. Nothing is added to your accounts until you do."))
                // Not /app/import: the phone app opens links under /app/imports only, so that one would leave an
                // app customer in a browser, signed out. The web sends this path on to the Import page.
                .button("Add a statement", web("/app/imports/new"))
                .pWithLink("Not sure where to find it? ", "See the steps for some banks", web("/banks"), ".")
                .p("Fynora never asks for your bank login.")
                .small("Tried already and it didn't work? Reply and tell us which bank it's from. Please don't send the "
                        + "statement or its password by email."));
    }

    @Override
    public EmailResult sendResendRequestEmail(String toEmail, String firstName, java.time.LocalDate failedOn) {
        return send(buildResendRequestMessage(toEmail, firstName, failedOn));
    }

    EmailMessage buildResendRequestMessage(String toEmail, String firstName, java.time.LocalDate failedOn) {
        // Under /app/imports, which the phone app opens; it leaves /app/import to the browser.
        String importUrl = web("/app/imports/new");
        ResendRequestEmail.ResendEmailContent c = ResendRequestEmail.content(firstName, failedOn, importUrl);
        EmailBody body = new EmailBody().p(c.greeting());
        c.intro().forEach(body::p);
        body.steps(c.steps()).button("Open Import", importUrl);
        c.after().forEach(body::p);
        body.p(c.signOff());
        return aboutStatements(toEmail, c.subject(), "It takes about a minute.", c.subject(), body);
    }

    @Override
    public EmailResult sendSupportTicketReceivedEmail(String toEmail, String ticketNumber, String ticketId) {
        return send(buildSupportTicketReceivedMessage(toEmail, ticketNumber, ticketId));
    }

    /** No promised response time: nothing in the product commits to one for tickets. Same words
     *  as the template row. No opt-out line: the notification cannot be switched off. */
    EmailMessage buildSupportTicketReceivedMessage(String toEmail, String ticketNumber, String ticketId) {
        return fromSupport(toEmail, "We received your support request " + ticketNumber, EmailLayout.Kind.SUPPORT,
                "We'll email you when we have an update.", "We received your request", new EmailBody()
                        .p("Thanks for contacting Fynora support. We have received your request, reference "
                                + nullToEmpty(ticketNumber) + ". We'll email you when we have an update.")
                        .button("View your request", ticketUrl(ticketId)));
    }

    /** Null, so no button, when there is no ticket to open. */
    private String ticketUrl(String ticketId) {
        return ticketId == null || ticketId.isBlank() ? null : web("/app/support/" + ticketId);
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    @Override
    public EmailResult sendSupportTicketFinishedEmail(String toEmail, String ticketNumber, String ticketId,
                                                      boolean resolved, String message) {
        return send(buildSupportTicketFinishedMessage(toEmail, ticketNumber, ticketId, resolved, message));
    }

    /** Same words as the template rows, plus the admin's message when there is one. "Marked as
     *  resolved", not "resolved": marking it is what we did; whether the problem is gone is the
     *  customer's to say, and both endings offer the same next step. */
    EmailMessage buildSupportTicketFinishedMessage(String toEmail, String ticketNumber, String ticketId,
                                                   boolean resolved, String message) {
        String reference = nullToEmpty(ticketNumber);
        EmailBody body = new EmailBody().p(resolved
                ? "We've marked your support request " + reference + " as resolved."
                : "We have closed your support request " + reference + ".");
        if (message != null && !message.isBlank()) body.quote("A note from our team:", message.strip());
        body.p("If you still need help with it, reply to this email and mention your reference.")
                .button("View your request", ticketUrl(ticketId));
        String outcome = resolved ? "resolved" : "closed";
        return fromSupport(toEmail, "Your support request " + ticketNumber + " is " + outcome, EmailLayout.Kind.SUPPORT,
                "Still need help? Reply to this email.", "Your request is " + outcome, body);
    }
}
