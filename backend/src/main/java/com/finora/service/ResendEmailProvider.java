package com.finora.service;

import com.finora.config.EmailProperties;
import com.finora.util.EmailMasking;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.boot.http.client.ClientHttpRequestFactoryBuilder;
import org.springframework.boot.http.client.ClientHttpRequestFactorySettings;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.HtmlUtils;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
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

    /** "14 Aug 2026, 20:15" -- deliberately not locale-sensitive (fixed ENGLISH/pattern), since
     *  this renders server-side into an email every recipient sees identically. */
    private static final DateTimeFormatter DEACTIVATED_AT_FORMAT =
            DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm", java.util.Locale.ENGLISH);

    /** Security emails give times in India time, labelled "(IST)": Fynora's customers are in India,
     *  and someone reading a security alert should not have to convert from UTC to know whether the
     *  time was theirs. The new-sign-in notice already uses India time. */
    private static final ZoneId INDIA = ZoneId.of("Asia/Kolkata");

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

    /**
     * A value from outside this template (a customer's name, a plan or bank name, a device label),
     * HTML-escaped for a body built with {@code formatted}. A name such as "Asha <b>K</b>" or
     * "A & B" must show as typed, never as markup; null shows as nothing.
     */
    static String escaped(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value);
    }

    private static String applyTemplateVariables(String content, Map<String, String> variables) {
        if (content == null || variables.isEmpty()) return content;
        String result = content;
        for (Map.Entry<String, String> entry : variables.entrySet()) {
            result = result.replace("{{" + entry.getKey() + "}}", entry.getValue());
        }
        return result;
    }

    @Override
    public EmailResult sendPasswordResetEmail(String toEmail, String resetLink) {
        return send(buildPasswordResetMessage(toEmail, resetLink));
    }

    EmailMessage buildPasswordResetMessage(String toEmail, String resetLink) {
        String bodyHtml = """
                <p>Someone requested a password reset for your Fynora account.</p>
                <p>Use the button below to choose a new password. This link expires in 30 minutes.</p>
                <p>If you didn't make this request, you can safely ignore this email.</p>
                """;
        String html = EmailLayout.wrap("Reset your password", bodyHtml,
                new EmailLayout.CtaButton("Reset password", resetLink), EmailLayout.Footer.SUPPORT_LINK,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Reset your Fynora password", html);
    }

    @Override
    public EmailResult sendEmailVerificationEmail(String toEmail, String verifyLink) {
        return send(buildEmailVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildEmailVerificationMessage(String toEmail, String verifyLink) {
        String bodyHtml = """
                <p>Verify your email address to finish setting up your Fynora account.</p>
                <p>This verification link expires in 24 hours.</p>
                <p>If you didn't create a Fynora account, you can safely ignore this email.</p>
                """;
        String html = EmailLayout.wrap("Verify your email", bodyHtml,
                new EmailLayout.CtaButton("Verify email", verifyLink), EmailLayout.Footer.SUPPORT_LINK,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Verify your email address", html);
    }

    @Override
    public EmailResult sendAdminEmailVerificationEmail(String toEmail, String verifyLink) {
        return send(buildAdminEmailVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildAdminEmailVerificationMessage(String toEmail, String verifyLink) {
        String bodyHtml = """
                <p>You have an account on the Fynora admin portal. Verify this email address so that
                security emails about your admin account, such as two-step sign-in being turned off,
                reach you.</p>
                <p>Open the link in the browser where you sign in to the admin portal. If you are not
                signed in, it will ask you to sign in first.</p>
                <p>This verification link expires in 24 hours. If it has expired, sign in to the admin
                portal and choose "Send the link again" under Settings.</p>
                <p>If you don't expect to have a Fynora admin account, don't open the link, and tell us
                at the address below.</p>
                """;
        String html = EmailLayout.wrap("Verify your admin email", bodyHtml,
                new EmailLayout.CtaButton("Verify email", verifyLink), EmailLayout.Footer.SUPPORT_LINK,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Verify your Fynora admin email address", html);
    }

    @Override
    public EmailResult sendEmailChangeVerificationEmail(String toEmail, String verifyLink) {
        return send(buildEmailChangeVerificationMessage(toEmail, verifyLink));
    }

    EmailMessage buildEmailChangeVerificationMessage(String toEmail, String verifyLink) {
        String bodyHtml = """
                <p>Confirm this email address to complete the email change for your Fynora account.</p>
                <p>This confirmation link expires in 15 minutes.</p>
                <p>If you didn't request this change, you can safely ignore this email. Your account's
                email address changes only when this new address is confirmed.</p>
                """;
        String html = EmailLayout.wrap("Confirm your new email address", bodyHtml,
                new EmailLayout.CtaButton("Confirm email", verifyLink), EmailLayout.Footer.SUPPORT_LINK,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Confirm your new email address", html);
    }

    @Override
    public EmailResult sendLoginOtpEmail(String toEmail, String code) {
        return send(buildLoginOtpMessage(toEmail, code));
    }

    EmailMessage buildLoginOtpMessage(String toEmail, String code) {
        String bodyHtml = """
                <p>Use this code to sign in to your Fynora account:</p>
                <p style="font-size:28px;font-weight:700;letter-spacing:0.3em;text-align:center;margin:24px 0;">%s</p>
                <p>This code expires in 5 minutes. Don't share it with anyone. If you didn't request this, you can safely ignore this email.</p>
                """.formatted(escaped(code));
        String html = EmailLayout.wrap("Your Fynora sign-in code", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora sign-in code", html);
    }

    @Override
    public EmailResult sendWelcomeEmail(String toEmail, String fullName) {
        return send(buildWelcomeMessage(toEmail, fullName));
    }

    EmailMessage buildWelcomeMessage(String toEmail, String fullName) {
        // Deliberately does not say "your account is ready" or link to /app -- found live: this
        // email sends immediately at registration (AuthService.register's own AfterCommit block),
        // before phone verification, and ProtectedRoute redirects every route except
        // /verify-phone to it until phoneVerified is true. Firebase's OTP send can take a while
        // (reCAPTCHA + phone-auth latency, worse for +91 numbers), so a user who opens this email
        // during that wait and clicks a "your account is ready" CTA to /app would just bounce
        // straight back to the verification screen -- a promise the account can't keep yet.
        String bodyHtml = """
                <p>Hi %s,</p>
                <p>Your Fynora account has been created.</p>
                <p>One step left: verify your phone number to finish setting up your account and
                start importing your bank statements.</p>
                """.formatted(escaped(fullName));
        String verifyPhoneUrl = emailProperties.resolveBaseUrl(null) + "/verify-phone";
        String html = EmailLayout.wrap("Welcome to Fynora", bodyHtml,
                new EmailLayout.CtaButton("Verify phone number", verifyPhoneUrl), EmailLayout.Footer.SUPPORT_LINK,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Welcome to Fynora", html);
    }

    @Override
    public EmailResult sendPasswordChangedEmail(String toEmail) {
        return send(buildPasswordChangedMessage(toEmail));
    }

    EmailMessage buildPasswordChangedMessage(String toEmail) {
        String bodyHtml = """
                <p>Your Fynora password was changed.</p>
                <p>If you made this change, no further action is needed.</p>
                <p>If this wasn't you, reset your password straight away using Forgot password on the sign-in page, then contact us.</p>
                """;
        String securityUrl = emailProperties.resolveBaseUrl(null) + "/app/settings";
        String html = EmailLayout.wrap("Password changed", bodyHtml,
                new EmailLayout.CtaButton("Review account security", securityUrl),
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora password was changed", html);
    }

    @Override
    public EmailResult sendEmailAddressChangedEmail(String toOldEmail, Instant changedAt) {
        return send(buildEmailAddressChangedMessage(toOldEmail, changedAt));
    }

    EmailMessage buildEmailAddressChangedMessage(String toOldEmail, Instant changedAt) {
        String when = DEACTIVATED_AT_FORMAT.format(changedAt.atZone(INDIA));
        // No button and no link to the app: someone who did not make this change may already be
        // signed out everywhere, and a password reset would now go to the new address. A reply is
        // the one thing this reader can certainly still do, so the message goes out from support@.
        // No device, network address or new address either: see EmailProvider for who may be reading.
        String bodyHtml = """
                <p>The email address on your Fynora account was changed on %s (IST).</p>
                <p>Messages about the account, including password reset links, now go to the new address and no longer to this one.</p>
                <p>If you made this change, no further action is needed.</p>
                <p>If this wasn't you, reply to this email straight away so we can help you secure your account.</p>
                """.formatted(when);
        String subject = "The email address on your Fynora account was changed";
        String html = EmailLayout.wrap("Email address changed", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toOldEmail, subject, html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendPhoneNumberChangedEmail(String toEmail, String newPhoneNumber, boolean replaced,
                                                   boolean bySupport, Instant changedAt, String device, String ip) {
        return send(buildPhoneNumberChangedMessage(toEmail, newPhoneNumber, replaced, bySupport, changedAt, device, ip));
    }

    EmailMessage buildPhoneNumberChangedMessage(String toEmail, String newPhoneNumber, boolean replaced,
                                                boolean bySupport, Instant changedAt, String device, String ip) {
        String when = DEACTIVATED_AT_FORMAT.format(changedAt.atZone(INDIA));
        String ending = lastDigits(newPhoneNumber);
        String whatHappened = replaced
                ? "The phone number on your Fynora account was changed%s on %s (IST)."
                        .formatted(ending.isEmpty() ? "" : " to one ending in " + ending, when)
                : "A phone number%s was added to your Fynora account on %s (IST)."
                        .formatted(ending.isEmpty() ? "" : " ending in " + ending, when);
        // An admin's device and address say nothing to the customer about who is on their account,
        // so they are never shown for a change support made, whatever the caller passed.
        String whoOrWhere = bySupport
                ? "<p>The change was made by Fynora support.</p>"
                : whereFromLines(device, ip);
        String ifNotYou = bySupport
                ? "<p>If you didn't ask for this, reply to this email straight away.</p>"
                : "<p>If you made this change, no further action is needed.</p>"
                        + "<p>If this wasn't you, change your password and reply to this email straight away.</p>";
        String bodyHtml = """
                <p>%s</p>
                %s
                <p>This number is used to sign in to the account and to confirm changes to it.</p>
                %s
                """.formatted(whatHappened, whoOrWhere, ifNotYou);
        String heading = replaced ? "Phone number changed" : "Phone number added";
        String subject = replaced
                ? "The phone number on your Fynora account was changed"
                : "A phone number was added to your Fynora account";
        String html = EmailLayout.wrap(heading, bodyHtml, null,
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, subject, html, EmailMessage.Sender.SUPPORT);
    }

    /** The "Device:" and "IP address:" lines of a security notice, each left out when unknown. Both
     *  values come from the request that made the change, so both are escaped. */
    private static String whereFromLines(String device, String ip) {
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(HtmlUtils.htmlEscape(device)) : "";
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s (shared networks and VPNs can make an address look unfamiliar)</p>"
                        .formatted(HtmlUtils.htmlEscape(ip)) : "";
        return deviceLine + ipLine;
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
        // India time, explicitly labelled (see INDIA): a bare local-looking time would be ambiguous.
        String when = DEACTIVATED_AT_FORMAT.format(deactivatedAt.atZone(INDIA));
        // Best-effort labels degrade to omission, not a placeholder like "Unknown" that would read
        // as a real (if unhelpful) fact about the request.
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(escaped(device)) : "";
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s</p>".formatted(escaped(ip)) : "";
        String bodyHtml = """
                <p>Your Fynora account was deactivated on %s (IST).</p>
                %s%s
                <p>Your data is kept while your account is deactivated. Sign in again at any time to reactivate your account.</p>
                <p>If this wasn't you, sign in, change your password and contact us straight away.</p>
                """.formatted(when, deviceLine, ipLine);
        String html = EmailLayout.wrap("Account deactivated", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account was deactivated", html);
    }

    @Override
    public EmailResult sendAccountLockedEmail(String toEmail, Instant lockedAt, Instant unlocksAt, String device, String ip) {
        return send(buildAccountLockedMessage(toEmail, lockedAt, unlocksAt, device, ip));
    }

    EmailMessage buildAccountLockedMessage(String toEmail, Instant lockedAt, Instant unlocksAt, String device, String ip) {
        String locked = DEACTIVATED_AT_FORMAT.format(lockedAt.atZone(INDIA));
        String unlocks = DEACTIVATED_AT_FORMAT.format(unlocksAt.atZone(INDIA));
        // The labels are HTML-escaped, as in the deactivated email above: they describe a request
        // made by someone who is, in this email, a suspected attacker, and the IP comes from a
        // request header. Omitted when unavailable, never a placeholder.
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(HtmlUtils.htmlEscape(device)) : "";
        // The caveat is not decoration: the address the app records is often a shared network or VPN
        // exit, not the person's own, so an unexplained one would otherwise read as more precise
        // than it is.
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s (shared networks and VPNs can make an address look unfamiliar)</p>"
                        .formatted(HtmlUtils.htmlEscape(ip)) : "";
        String bodyHtml = """
                <p>The wrong password was entered for your Fynora account too many times, so we locked it on %s (IST).</p>
                %s%s
                <p>None of those attempts got in. The account unlocks by itself at %s (IST).</p>
                <p>If this was you, wait until then and sign in again. If it wasn't you, change your password and sign out of other devices once you are back in.</p>
                """.formatted(locked, deviceLine, ipLine, unlocks);
        String html = EmailLayout.wrap("Account locked", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account is locked for now", html);
    }

    @Override
    public EmailResult sendTwoStepPausedEmail(String toEmail, Instant pausedAt, Instant resumesAt, String device, String ip) {
        return send(buildTwoStepPausedMessage(toEmail, pausedAt, resumesAt, device, ip));
    }

    EmailMessage buildTwoStepPausedMessage(String toEmail, Instant pausedAt, Instant resumesAt, String device, String ip) {
        String paused = DEACTIVATED_AT_FORMAT.format(pausedAt.atZone(INDIA));
        String resumes = DEACTIVATED_AT_FORMAT.format(resumesAt.atZone(INDIA));
        // Escaped and omitted when missing, exactly as in the account-locked email above.
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(HtmlUtils.htmlEscape(device)) : "";
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s (shared networks and VPNs can make an address look unfamiliar)</p>"
                        .formatted(HtmlUtils.htmlEscape(ip)) : "";
        String bodyHtml = """
                <p>Too many incorrect codes from your authenticator app were entered for your Fynora account, so we paused two-step sign-in on %s (IST).</p>
                %s%s
                <p>None of those codes worked. You can try signing in again from %s (IST).</p>
                <p>To reach the code step, someone first had to sign in with your password, a sign-in code, or your Google or Apple account. If this wasn't you, change your password and secure your email and Google or Apple account as soon as you can.</p>
                """.formatted(paused, deviceLine, ipLine, resumes);
        String html = EmailLayout.wrap("Two-step sign-in paused", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Two-step sign-in for your Fynora account was paused", html);
    }

    @Override
    public EmailResult sendTwoStepChangedEmail(String toEmail, TwoStepChange change, Instant at, String device, String ip) {
        return send(buildTwoStepChangedMessage(toEmail, change, at, device, ip));
    }

    EmailMessage buildTwoStepChangedMessage(String toEmail, TwoStepChange change, Instant at, String device, String ip) {
        String when = DEACTIVATED_AT_FORMAT.format(at.atZone(INDIA));
        // Escaped and omitted when missing, exactly as in the account-locked email above.
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(HtmlUtils.htmlEscape(device)) : "";
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s (shared networks and VPNs can make an address look unfamiliar)</p>"
                        .formatted(HtmlUtils.htmlEscape(ip)) : "";
        String heading;
        String subject;
        String what;
        switch (change) {
            case TURNED_ON -> {
                heading = "Two-step sign-in is on";
                subject = "Two-step sign-in is now on for your Fynora account";
                what = "Two-step sign-in was turned on for your Fynora account on %s (IST). Signing in now also needs a code from your authenticator app, or one of your recovery codes, and every other device was signed out.";
            }
            case TURNED_OFF -> {
                heading = "Two-step sign-in is off";
                subject = "Two-step sign-in was turned off for your Fynora account";
                what = "Two-step sign-in was turned off for your Fynora account on %s (IST). Signing in no longer needs a code from your authenticator app, and every other device was signed out.";
            }
            case PASSKEY_ADDED -> {
                heading = "New passkey added";
                subject = "A passkey was added to your Fynora account";
                what = "A passkey was added to your Fynora account on %s (IST). It signs in on its own, without your password or a code from your authenticator app. If you didn't add it, remove it under Settings in the admin portal.";
            }
            case PASSKEY_REMOVED -> {
                heading = "Passkey removed";
                subject = "A passkey was removed from your Fynora account";
                what = "A passkey was removed from your Fynora account on %s (IST). It can no longer be used to sign in.";
            }
            default -> {
                heading = "New recovery codes";
                subject = "New two-step recovery codes for your Fynora account";
                what = "New recovery codes were made for your Fynora account on %s (IST). The old ones no longer work.";
            }
        }
        String bodyHtml = """
                <p>%s</p>
                %s%s
                <p>If this wasn't you, change your password and secure your email and Google or Apple account as soon as you can, then contact us.</p>
                """.formatted(what.formatted(when), deviceLine, ipLine);
        String html = EmailLayout.wrap(heading, bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, subject, html);
    }

    @Override
    public EmailResult sendTwoStepSkippedEmail(String toEmail, Instant signedInAt, String device, String ip) {
        return send(buildTwoStepSkippedMessage(toEmail, signedInAt, device, ip));
    }

    EmailMessage buildTwoStepSkippedMessage(String toEmail, Instant signedInAt, String device, String ip) {
        String at = DEACTIVATED_AT_FORMAT.format(signedInAt.atZone(INDIA));
        // Escaped and omitted when missing, exactly as in the account-locked email above.
        String deviceLine = (device != null && !device.isBlank())
                ? "<p>Device: %s</p>".formatted(HtmlUtils.htmlEscape(device)) : "";
        String ipLine = (ip != null && !ip.isBlank())
                ? "<p>IP address: %s (shared networks and VPNs can make an address look unfamiliar)</p>"
                        .formatted(HtmlUtils.htmlEscape(ip)) : "";
        String bodyHtml = """
                <p>There was a sign-in to your Fynora account on %s (IST) without a code from your authenticator app.</p>
                %s%s
                <p>We've switched the code step off for now while we fix a problem with it. Your two-step setting hasn't changed, and the code step will come back on without you doing anything.</p>
                <p>If this sign-in wasn't you, change your password and secure your email and Google or Apple account as soon as you can, then contact us.</p>
                """.formatted(at, deviceLine, ipLine);
        String html = EmailLayout.wrap("Signed in without your two-step code", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "A sign-in to your Fynora account skipped the two-step code", html);
    }

    @Override
    public EmailResult sendAccountSuspendedEmail(String toEmail, String reasonText, String message, String storeName) {
        return send(buildAccountSuspendedMessage(toEmail, reasonText, message, storeName));
    }

    EmailMessage buildAccountSuspendedMessage(String toEmail, String reasonText, String message, String storeName) {
        // The admin's message is free text typed by staff: escaped like any other value that did not
        // come from this template. The reason text is a fixed enum string, escaped anyway.
        String messageLine = (message != null && !message.isBlank())
                ? "<p>Message from Fynora: %s</p>".formatted(HtmlUtils.htmlEscape(message.strip())) : "";
        String storeLine = storeName != null
                ? ("<p>You pay for Fynora Plus through %s. Fynora can't stop it, so cancel it "
                        + "in %s if you don't want to be charged again.</p>")
                        .formatted(escaped(storeName), escaped(storeName))
                : "";
        String bodyHtml = """
                <p>We've suspended your Fynora account. %s</p>
                %s
                <p>While your account is suspended, you can't use Fynora's features. When you sign in on the Fynora website, you can still:</p>
                <ul>
                <li>read why it was suspended,</li>
                <li>appeal, if you think this is a mistake,</li>
                <li>download a copy of your data, and</li>
                <li>ask us to delete your account.</li>
                </ul>
                <p>If you pay for Fynora Plus on our website, it won't renew. It stays paid until the end of the period you've paid for.</p>
                %s
                """.formatted(HtmlUtils.htmlEscape(reasonText), messageLine, storeLine);
        // The website, not "sign in" in general: the apps already in the stores show only the old
        // "suspended" message, so the website is where these options are today.
        String signInUrl = emailProperties.resolveBaseUrl(null) + "/auth";
        String html = EmailLayout.wrap("Account suspended", bodyHtml,
                new EmailLayout.CtaButton("Sign in on the website", signInUrl),
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account has been suspended", html);
    }

    @Override
    public EmailResult sendSuspensionLiftedEmail(String toEmail) {
        return send(buildSuspensionLiftedMessage(toEmail));
    }

    EmailMessage buildSuspensionLiftedMessage(String toEmail) {
        String bodyHtml = """
                <p>We've lifted the suspension on your Fynora account. You can sign in and use Fynora again.</p>
                <p>If you pay for Fynora Plus on our website, its automatic renewal was turned off when your account was suspended. Settings shows whether you can turn renewal back on; if not, you can subscribe again when your current period ends.</p>
                """;
        String html = EmailLayout.wrap("Suspension lifted", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account is active again", html);
    }

    @Override
    public EmailResult sendAccountReactivatedEmail(String toEmail) {
        return send(buildAccountReactivatedMessage(toEmail));
    }

    EmailMessage buildAccountReactivatedMessage(String toEmail) {
        String bodyHtml = """
                <p>Your Fynora account has been reactivated.</p>
                <p>If this wasn't you, change your password straight away and contact us.</p>
                """;
        String html = EmailLayout.wrap("Welcome back", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account was reactivated", html);
    }

    @Override
    public EmailResult sendAccountDeletedEmail(String toEmail, Instant deletedAt) {
        return send(buildAccountDeletedMessage(toEmail, deletedAt));
    }

    EmailMessage buildAccountDeletedMessage(String toEmail, Instant deletedAt) {
        String when = DEACTIVATED_AT_FORMAT.format(deletedAt.atZone(INDIA));
        String bodyHtml = """
                <p>Your Fynora account and its data were deleted on %s (IST).</p>
                <p>This cannot be undone. Our privacy policy explains the few records we keep.</p>
                <p>If you didn't do this, contact us immediately.</p>
                """.formatted(when);
        String html = EmailLayout.wrap("Account deleted", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora account has been deleted", html);
    }

    @Override
    public EmailResult sendSubscriptionActivatedEmail(String toEmail, String fullName, String planName, String billingCycle) {
        return send(buildSubscriptionActivatedMessage(toEmail, fullName, planName, billingCycle));
    }

    EmailMessage buildSubscriptionActivatedMessage(String toEmail, String fullName, String planName, String billingCycle) {
        String cadence = "YEARLY".equals(billingCycle) ? "yearly" : "monthly";
        String bodyHtml = """
                <p>Hi %s,</p>
                <p>Your Fynora <strong>%s</strong> subscription is now active, billed %s.</p>
                <p>You can review your plan, payment history, or make changes any time from Billing in
                the app.</p>
                <p>Questions about this charge? Just reply to this email.</p>
                """.formatted(escaped(fullName), escaped(planName), cadence);
        String html = EmailLayout.wrap("Subscription active", bodyHtml, null,
                EmailLayout.Footer.NONE, emailProperties.getSupportFromAddress());
        EmailMessage plain = EmailMessage.html(toEmail, "Your Fynora " + planName + " subscription is active", html);
        return new EmailMessage(plain.to(), plain.subject(), plain.html(), plain.text(),
                plain.attachments(), plain.templateVariables(), EmailMessage.Sender.BILLING);
    }

    @Override
    public EmailResult sendPlusGiftEmail(String toEmail, String firstName, int months, java.time.Instant endsAt) {
        return send(buildPlusGiftMessage(toEmail, firstName, months, endsAt));
    }

    /** The hero GIFs live with the web app's static files (frontend/public/email/), one per gift
     *  length PlusGiftService allows (1-12 months). Each one's first frame is the whole picture, so
     *  a client that shows only the first frame (Outlook on Windows) or blocks images still reads
     *  the same message -- every word in it is also in the text below. */
    /** The store listings -- the same URLs as frontend/src/lib/openInApp.ts (PLAY_STORE_URL,
     *  APP_STORE_URL; the App Store one needs the India storefront in its path). Both answered 200
     *  on 2026-12-05. */
    static final String PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.fynora.android";
    static final String APP_STORE_URL = "https://apps.apple.com/in/app/fynora-personal-finance/id6809816093"; // synthetic-ok: public App Store id

    static String plusGiftGifPath(int months) {
        return "/email/plus-gift-" + months + (months == 1 ? "-month" : "-months") + ".gif";
    }

    EmailMessage buildPlusGiftMessage(String toEmail, String firstName, int months, java.time.Instant endsAt) {
        String length = months == 1 ? "1 month" : months + " months";
        String endDate = ReferralGrantSweepService.EXPIRY_DATE_FORMAT.format(endsAt);
        String baseUrl = emailProperties.resolveBaseUrl(null);
        String greeting = firstName == null || firstName.isBlank() ? "Hi," : "Hi " + HtmlUtils.htmlEscape(firstName) + ",";
        String hero = months < 1 || months > 12 ? "" : """
                <p style="margin:0 0 20px 0;"><img src="%s" width="416" alt="%s of Plus, free" \
                style="display:block;width:100%%;max-width:416px;height:auto;border:0;border-radius:10px;"></p>
                """.formatted(HtmlUtils.htmlEscape(baseUrl + plusGiftGifPath(months)), length);
        String li = "<li style=\"margin:0 0 6px 0;\">";
        String bodyHtml = hero + """
                <p>%s</p>
                <p>Thank you for using Fynora. We've added <strong>%s of \
                Fynora Plus</strong> to your account, free.</p>
                <p style="margin:16px 0 6px 0;"><strong>What Plus adds</strong></p>
                <ul style="margin:0 0 16px 0;padding-left:20px;">
                %sUnlimited accounts</li>
                %sStatements longer than one month</li>
                %sAdvanced reports: spend trend, top merchants, multi-year comparison</li>
                %sAsk Fyn with no daily limit (fair use)</li>
                </ul>
                <p>It's already switched on. There's nothing to pay and nothing to cancel: Plus ends on \
                its own on <strong>%s</strong>, and your account goes back to the Free plan. Everything \
                you've added stays.</p>
                <p style="margin:20px 0 8px 0;"><strong>Fynora on your phone</strong></p>
                <p style="margin:0 0 8px 0;">You can use Plus in the Fynora phone app too. Sign in with this same account.</p>
                <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;">
                  <tr>
                    <td style="padding:0 8px 8px 0;"><a href="%s" style="display:inline-block;padding:10px 16px;\
                font-size:13px;font-weight:600;color:#262A33;text-decoration:none;border:1px solid #262A33;\
                border-radius:8px;">Get it on Google Play</a></td>
                    <td style="padding:0 0 8px 0;"><a href="%s" style="display:inline-block;padding:10px 16px;\
                font-size:13px;font-weight:600;color:#262A33;text-decoration:none;border:1px solid #262A33;\
                border-radius:8px;">Download on the App Store</a></td>
                  </tr>
                </table>
                <p style="margin:20px 0 8px 0;"><strong>Tell us what you think</strong></p>
                <p>Your feedback shapes what we build next. In the \
                app, open <strong>Settings &rarr; Send Feedback</strong>; on the web, tap the <strong>?</strong> \
                at the top and choose <strong>Send feedback</strong>.</p>
                <p style="margin:20px 0 8px 0;"><strong>Earn more Plus</strong></p>
                <p>Share your code from <strong>Refer &amp; Earn</strong>. Each time %d friends sign up with \
                your code and subscribe to Plus, you get another free month of Plus.</p>
                """.formatted(greeting, length, li, li, li, li, endDate, PLAY_STORE_URL, APP_STORE_URL,
                        ReferralService.MILESTONE_REFERRALS);
        String subject = length + " of Fynora Plus, free";
        String html = EmailLayout.wrap("A gift from Fynora: " + length + " of Plus", bodyHtml,
                new EmailLayout.CtaButton("Open Fynora", baseUrl + "/app/dashboard"),
                EmailLayout.Footer.SUPPORT_LINK, emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, subject, html);
    }

    @Override
    public EmailResult sendInvoiceEmail(String toEmail, String fullName, String planName, EmailAttachment invoicePdf) {
        EmailMessage message = buildInvoiceMessage(toEmail, fullName, planName);
        return send(new EmailMessage(message.to(), message.subject(), message.html(), message.text(),
                List.of(invoicePdf), message.templateVariables(), message.sender()));
    }

    EmailMessage buildInvoiceMessage(String toEmail, String fullName, String planName) {
        String bodyHtml = """
                <p>Hi %s,</p>
                <p>Thank you for your payment. Your invoice for the Fynora <strong>%s</strong> plan is
                attached.</p>
                <p>You can also view or download it any time from Billing in the app.</p>
                """.formatted(escaped(fullName), escaped(planName));
        String billingUrl = emailProperties.resolveBaseUrl(null) + "/app/billing";
        String html = EmailLayout.wrap("Payment received", bodyHtml,
                new EmailLayout.CtaButton("Open Billing", billingUrl), EmailLayout.Footer.NONE,
                emailProperties.getSupportFromAddress());
        return EmailMessage.html(toEmail, "Your Fynora invoice", html, EmailMessage.Sender.BILLING);
    }

    @Override
    public EmailResult sendStatementReadyEmail(String toEmail, String bankName, String jobId) {
        return send(buildStatementReadyMessage(toEmail, bankName, jobId));
    }

    EmailMessage buildStatementReadyMessage(String toEmail, String bankName, String jobId) {
        String bodyHtml = """
                <p>We've finished double-checking your %s statement.</p>
                <p>It's ready for you to review and confirm in Fynora.</p>
                """.formatted(escaped(bankName));
        String statementUrl = emailProperties.resolveBaseUrl(null) + "/app/imports/" + jobId;
        String html = EmailLayout.wrap("Statement ready", bodyHtml,
                new EmailLayout.CtaButton("Review statement", statementUrl),
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, "Your " + bankName + " statement is ready", html,
                EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendStatementHeldEmail(String toEmail) {
        return send(buildStatementHeldMessage(toEmail));
    }

    EmailMessage buildStatementHeldMessage(String toEmail) {
        String bodyHtml = """
                <p>We're double-checking your statement by hand to check that every transaction was
                read correctly.</p>
                <p>This takes up to 48 hours, and we'll notify you as soon as it's done.</p>
                <p>There's nothing you need to do, and you can keep using Fynora in the meantime.</p>
                """;
        // Same words as the held screen on web and mobile and as V263's template rows -- see that
        // migration for why the copy names a time.
        String html = EmailLayout.wrap("We're double-checking your statement", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, "We're double-checking your statement", html,
                EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendStatementRejectedEmail(String toEmail) {
        return send(buildStatementRejectedMessage(toEmail));
    }

    EmailMessage buildStatementRejectedMessage(String toEmail) {
        String bodyHtml = """
                <p>We've finished double-checking your statement.</p>
                <p>We couldn't confirm that every transaction in it was read correctly, so to keep your
                accounts accurate we haven't imported it.</p>
                <p>Nothing was added to your accounts.</p>
                """;
        // No reply line in the body: the SUPPORT_REPLY footer already says "Questions? Reply to this
        // email.", and saying it twice reads as filler.
        String html = EmailLayout.wrap("Your statement wasn't imported", bodyHtml, null,
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, "Your statement wasn't imported", html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendStatementConfirmReminderEmail(String toEmail, int waitingCount) {
        return send(buildStatementConfirmReminderMessage(toEmail, waitingCount));
    }

    EmailMessage buildStatementConfirmReminderMessage(String toEmail, int waitingCount) {
        boolean one = waitingCount <= 1;
        String waiting = one ? "Your statement is" : waitingCount + " of your statements are";
        // "48 hours" is ImportSessionService.SESSION_TTL, as in V269's template rows.
        String bodyHtml = """
                <p>%s ready and waiting for you.</p>
                <p>Transactions are added to your accounts only when you review and confirm them, and
                statements that aren't confirmed are removed 48 hours after they're ready. Statements
                you've already imported aren't affected.</p>
                <p>There's less than a day left. Confirm in Fynora, or upload %s again later.</p>
                """.formatted(waiting, one ? "it" : "them");
        String importUrl = emailProperties.resolveBaseUrl(null) + "/app/import";
        String heading = one ? "Your statement is waiting to be confirmed"
                : "Your statements are waiting to be confirmed";
        String html = EmailLayout.wrap(heading, bodyHtml,
                new EmailLayout.CtaButton(one ? "Review and confirm" : "Review statements", importUrl),
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, heading, html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendFirstStatementEmail(String toEmail, String firstName, String sealedQuestion) {
        return send(buildFirstStatementMessage(toEmail, firstName, sealedQuestion));
    }

    /** Never how a bank builds a statement password (owner decision, 2026-10-31), only that the
     *  customer enters the one they already have. */
    EmailMessage buildFirstStatementMessage(String toEmail, String firstName, String sealedQuestion) {
        String opening = sealedQuestion == null
                ? "Your Fynora account is set up, but it doesn't have a statement yet. Add one and Fynora\n"
                        + "lists your transactions and sorts them into categories."
                : "Your friend asked: " + HtmlUtils.htmlEscape(sealedQuestion)
                        + " Add one statement to see your answer.";
        String baseUrl = emailProperties.resolveBaseUrl(null);
        // Not /app/import: the phone app opens links under /app/imports only, so that one would leave an
        // app customer in a browser, signed out. The web sends this path on to the Import page.
        String addStatementUrl = baseUrl + "/app/imports/new";
        String bodyHtml = """
                <p>%s</p>
                <p>%s</p>
                <ol>
                <li>Download a recent statement as a PDF from your bank's app or website, or find one your
                bank has emailed you. <a href="%s">See the steps for some banks</a>.</li>
                <li>Open Import in Fynora and choose the file.</li>
                <li>If the PDF is locked, enter the password you use to open it.</li>
                <li>Check the transactions and confirm. Nothing is added to your accounts until you do.</li>
                </ol>
                <p>Fynora never asks for your bank login.</p>
                <p>Tried already and it didn't work? Reply and tell us which bank it's from. Please don't
                send the statement or its password by email.</p>
                """.formatted(HtmlUtils.htmlEscape(ResendRequestEmail.greeting(firstName)), opening, baseUrl + "/banks");
        String heading = sealedQuestion == null ? "Add your first bank statement" : "Your question is still sealed";
        String html = EmailLayout.wrap(heading, bodyHtml,
                new EmailLayout.CtaButton("Add a statement", addStatementUrl),
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, heading, html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendResendRequestEmail(String toEmail, String firstName, java.time.LocalDate failedOn) {
        return send(buildResendRequestMessage(toEmail, firstName, failedOn));
    }

    EmailMessage buildResendRequestMessage(String toEmail, String firstName, java.time.LocalDate failedOn) {
        String importUrl = emailProperties.resolveBaseUrl(null) + "/app/import";
        ResendRequestEmail.ResendEmailContent c = ResendRequestEmail.content(firstName, failedOn, importUrl);
        // Every line is escaped: the first name comes from the account, not from this template.
        StringBuilder body = new StringBuilder();
        body.append("<p>").append(HtmlUtils.htmlEscape(c.greeting())).append("</p>\n");
        c.intro().forEach(p -> body.append("<p>").append(HtmlUtils.htmlEscape(p)).append("</p>\n"));
        body.append("<ol>\n");
        c.steps().forEach(s -> body.append("<li>").append(HtmlUtils.htmlEscape(s)).append("</li>\n"));
        body.append("</ol>\n");
        c.after().forEach(p -> body.append("<p>").append(HtmlUtils.htmlEscape(p)).append("</p>\n"));
        body.append("<p>").append(HtmlUtils.htmlEscape(c.signOff())).append("</p>\n");
        String html = EmailLayout.wrap(c.subject(), body.toString(),
                new EmailLayout.CtaButton("Open Import", importUrl),
                EmailLayout.Footer.SUPPORT_REPLY, emailProperties.getSupportFromAddress(),
                notificationSettingsUrl());
        return EmailMessage.html(toEmail, c.subject(), html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendSupportTicketReceivedEmail(String toEmail, String ticketNumber, String ticketId) {
        return send(buildSupportTicketReceivedMessage(toEmail, ticketNumber, ticketId));
    }

    EmailMessage buildSupportTicketReceivedMessage(String toEmail, String ticketNumber, String ticketId) {
        // No promised response time: nothing in the product commits to one for tickets. Same words
        // as V287's template row. The reply invitation is the footer's, not repeated here.
        String reference = HtmlUtils.htmlEscape(ticketNumber == null ? "" : ticketNumber);
        String bodyHtml = """
                <p>Thanks for contacting Fynora support.</p>
                <p>We have received your request, reference <strong>%s</strong>. We'll email you when
                we have an update.</p>
                """.formatted(reference);
        EmailLayout.CtaButton button = ticketId == null || ticketId.isBlank() ? null
                : new EmailLayout.CtaButton("View your request",
                        emailProperties.resolveBaseUrl(null) + "/app/support/" + HtmlUtils.htmlEscape(ticketId));
        String subject = "We received your support request " + ticketNumber;
        // Null opt-out URL: a SECURITY notification the user cannot switch off must not claim one.
        String html = EmailLayout.wrap(subject, bodyHtml, button, EmailLayout.Footer.SUPPORT_REPLY,
                emailProperties.getSupportFromAddress(), null);
        return EmailMessage.html(toEmail, subject, html, EmailMessage.Sender.SUPPORT);
    }

    @Override
    public EmailResult sendSupportTicketFinishedEmail(String toEmail, String ticketNumber, String ticketId,
                                                      boolean resolved, String message) {
        return send(buildSupportTicketFinishedMessage(toEmail, ticketNumber, ticketId, resolved, message));
    }

    /** Same words as V311's rows, plus the admin's message when there is one. The message is the
     *  admin's plain text: HTML-escaped, with its line breaks kept. */
    EmailMessage buildSupportTicketFinishedMessage(String toEmail, String ticketNumber, String ticketId,
                                                   boolean resolved, String message) {
        String reference = HtmlUtils.htmlEscape(ticketNumber == null ? "" : ticketNumber);
        String outcome = resolved ? "resolved" : "closed";
        // "Marked as resolved", not "resolved": marking it is what we did; whether the problem is
        // gone is the customer's to say, and both endings offer the same next step.
        String nextStep = "If you still need help with it, reply to this email and mention your reference.";
        StringBuilder bodyHtml = new StringBuilder()
                .append(resolved ? "<p>We've marked your support request <strong>" : "<p>We have closed your support request <strong>")
                .append(reference).append(resolved ? "</strong> as resolved.</p>" : "</strong>.</p>");
        if (message != null && !message.isBlank()) {
            bodyHtml.append("<p>A note from our team:</p><blockquote style=\"margin:0 0 16px;padding-left:12px;"
                            + "border-left:3px solid #d0d0d0;\">")
                    .append(HtmlUtils.htmlEscape(message.strip()).replace("\r\n", "\n").replace("\n", "<br>"))
                    .append("</blockquote>");
        }
        bodyHtml.append("<p>").append(nextStep).append("</p>");
        EmailLayout.CtaButton button = ticketId == null || ticketId.isBlank() ? null
                : new EmailLayout.CtaButton("View your request",
                        emailProperties.resolveBaseUrl(null) + "/app/support/" + HtmlUtils.htmlEscape(ticketId));
        String subject = "Your support request " + ticketNumber + " is " + outcome;
        // Null opt-out URL: a SECURITY notification the user cannot switch off must not claim one.
        String html = EmailLayout.wrap(subject, bodyHtml.toString(), button, EmailLayout.Footer.SUPPORT_REPLY,
                emailProperties.getSupportFromAddress(), null);
        return EmailMessage.html(toEmail, subject, html, EmailMessage.Sender.SUPPORT);
    }

    /** Every statement email is a FINANCIAL notification (StatementStatusNotifier), which the user
     *  can switch off, so each carries the opt-out line. */
    private String notificationSettingsUrl() {
        return emailProperties.resolveBaseUrl(null) + EmailLayout.NOTIFICATION_SETTINGS_PATH;
    }
}
