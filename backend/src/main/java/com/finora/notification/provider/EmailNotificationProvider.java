package com.finora.notification.provider;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.notification.domain.Notification;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationType;
import com.finora.repository.UserRepository;
import com.finora.service.EmailBody;
import com.finora.service.EmailLayout;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.service.ResendRequestEmail;
import java.util.EnumSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Wraps the existing EmailProvider. Deliberately a wrapper, not a replacement: ResendEmailProvider
 * is already tested, already handles timeouts and masking, and already has live callers.
 */
@Component
public class EmailNotificationProvider implements NotificationChannelProvider {

    private static final Logger log = LoggerFactory.getLogger(EmailNotificationProvider.class);
    private static final String PROVIDER_NAME = "email";

    /**
     * Product decision, 2026-09-06: an email a customer might reasonably want to reply to and
     * reach a person -- a statement held for review, released and ready, rejected, or opened by our
     * team to fix a reading problem -- goes out as
     * {@code support@}, not {@code noreply@}. {@code PASSWORD_CHANGED}'s template row exists
     * ({@code V127}) but has no live caller (the actual password-changed email is
     * {@code ResendEmailProvider.sendPasswordChangedEmail}, a hand-built send outside this outbox
     * entirely) -- included here anyway against the day it gains one, so a future caller inherits
     * the right sender by construction instead of by remembering to update this set.
     */
    private static final Set<NotificationType> SUPPORT_SENDER_TYPES =
            EnumSet.of(NotificationType.IMPORT_STATEMENT_HELD, NotificationType.IMPORT_STATEMENT_READY,
                    NotificationType.IMPORT_STATEMENT_RESOLVED, NotificationType.IMPORT_STATEMENT_REJECTED,
                    NotificationType.IMPORT_STATEMENT_CONFIRM_REMINDER,
                    // Invites a customer who got stuck on their first statement to reply.
                    NotificationType.FIRST_STATEMENT_REMINDER,
                    NotificationType.IMPORT_STATEMENT_OPENED_FOR_FIX,
                    // Our team asks the customer to send a statement again; a reply should reach a person.
                    NotificationType.IMPORT_RESEND_REQUESTED,
                    // Our team closed the customer's ticket as a duplicate and invites a reply if it was not one.
                    NotificationType.SUPPORT_TICKET_DUPLICATE,
                    // Our team applied a statement correction for the user; a reply should reach a person.
                    NotificationType.STATEMENT_CORRECTED_BY_SUPPORT,
                    // The customer's own ticket; a reply to this email is them adding to it.
                    NotificationType.SUPPORT_TICKET_RECEIVED,
                    // Our team resolved or closed the customer's ticket; a reply should reach a person.
                    NotificationType.SUPPORT_TICKET_RESOLVED,
                    NotificationType.SUPPORT_TICKET_CLOSED);

    private final EmailProvider emailProvider;
    private final UserRepository userRepository;
    private final EmailProperties emailProperties;

    public EmailNotificationProvider(EmailProvider emailProvider, UserRepository userRepository,
                                      EmailProperties emailProperties) {
        this.emailProvider = emailProvider;
        this.userRepository = userRepository;
        this.emailProperties = emailProperties;
    }

    /** People Part 17 PR 3: builds the monthly email at send time. Setter-injected and lazy: People sits on
     *  top of the notification platform, and tests that build this class by hand need no change. */
    private com.finora.people.PeopleMonthlyEmail peopleMonthlyEmail;

    @org.springframework.beans.factory.annotation.Autowired
    public void setPeopleMonthlyEmail(@org.springframework.context.annotation.Lazy com.finora.people.PeopleMonthlyEmail peopleMonthlyEmail) {
        this.peopleMonthlyEmail = peopleMonthlyEmail;
    }

    /** Setter-injected and lazy for the same reasons; null in tests that build this class by hand. */
    private com.finora.sealedpass.SealedPassService sealedPasses;

    @org.springframework.beans.factory.annotation.Autowired
    public void setSealedPasses(@org.springframework.context.annotation.Lazy com.finora.sealedpass.SealedPassService sealedPasses) {
        this.sealedPasses = sealedPasses;
    }

    /** The question on a friend's pass this customer has claimed and not used, or null. A failed
     *  lookup costs them the question, never the email. */
    private String sealedQuestionOf(java.util.UUID userId) {
        if (sealedPasses == null) return null;
        try {
            return sealedPasses.waitingQuestion(userId).map(com.finora.sealedpass.SealedPassQuestion::text).orElse(null);
        } catch (RuntimeException e) {
            log.warn("Sealed pass lookup failed; sending the usual first-statement email", e);
            return null;
        }
    }

    @Override
    public NotificationChannel channel() {
        return NotificationChannel.EMAIL;
    }

    @Override
    public boolean isConfigured() {
        return emailProvider.isConfigured();
    }

    @Override
    public ChannelSendResult send(Notification notification) {
        try {
            Optional<User> user = userRepository.findById(notification.getUserId());
            if (user.isEmpty()) {
                // Permanent: retrying cannot make a user row that doesn't exist appear.
                return ChannelSendResult.permanentFailure(PROVIDER_NAME, "no email address on file");
            }
            User u = user.get();
            // A purged account's email is overwritten with a synthetic, non-blank sentinel
            // ("deleted-<id>@deleted.finora.invalid" -- see AccountPurgeSweepService.purgeOne()),
            // so the null/blank check below would not catch it. A notification for this user can
            // still be in flight (queued, mid-retry-backoff, or recovered from an abandoned
            // PROCESSING row) after the purge runs, and must not be handed to the real provider.
            if (u.isDeleted()) {
                // Permanent: a purge is not undone by waiting and retrying.
                return ChannelSendResult.permanentFailure(PROVIDER_NAME, "user account deleted");
            }
            if (u.getEmail() == null || u.getEmail().isBlank()) {
                // Never put the (missing or present) address in the detail -- it lands in
                // notification_logs, which admins read. Permanent: nothing about a retry populates
                // this user's email address.
                return ChannelSendResult.permanentFailure(PROVIDER_NAME, "no email address on file");
            }
            EmailResult result;
            if (notification.getType() == NotificationType.PEOPLE_MONTHLY) {
                // People Part 17 PR 3: names and amounts go only to an address the user proved is theirs.
                if (!u.isEmailVerified()) {
                    return ChannelSendResult.permanentFailure(PROVIDER_NAME, "email address not verified");
                }
                java.time.YearMonth month = monthOf(notification.getParams());
                // Only the job writes these, always with a month; one without can never be sent.
                if (month == null) return ChannelSendResult.permanentFailure(PROVIDER_NAME, "no month");
                Optional<EmailMessage> monthly = peopleMonthlyEmail == null ? Optional.empty()
                        : peopleMonthlyEmail.build(notification.getUserId(), u.getEmail(), month);
                // Everything settled since it was queued: no email, and no retry would change that.
                if (monthly.isEmpty()) return ChannelSendResult.permanentFailure(PROVIDER_NAME, "nothing to send");
                result = emailProvider.send(monthly.get());
            } else if (notification.getType() == NotificationType.FIRST_STATEMENT_REMINDER) {
                result = emailProvider.sendFirstStatementEmail(
                        u.getEmail(), ResendRequestEmail.firstNameOf(u.getFullName()), sealedQuestionOf(u.getId()));
            } else {
                result = sendFor(u, notification);
            }
            return result.success()
                    ? ChannelSendResult.success(PROVIDER_NAME, result.provider().name())
                    : ChannelSendResult.failure(PROVIDER_NAME, "provider reported failure");
        } catch (RuntimeException e) {
            log.error("Email notification {} could not be sent", notification.getId(), e);
            return ChannelSendResult.failure(PROVIDER_NAME,
                    "exception: " + e.getClass().getSimpleName());
        }
    }

    /**
     * Dispatches to {@link EmailProvider}'s own rich-HTML builders for the types that have one
     * (statement held, ready, rejected and the confirm reminder), instead of this class's generic DB-template path -- see
     * {@code EmailProvider.sendStatementReadyEmail}'s own doc for why these carry a branded email that
     * a plain {{placeholder}} template row cannot express. {@code notification.getParams()} is the
     * {@code NotificationRequest.params()} map {@code StatementStatusNotifier} built, persisted
     * verbatim (V194) precisely so it survives past {@code TemplateRenderer.render}'s flattening
     * into plain title/message strings -- {@code bank}/{@code jobId} are never present in a
     * rendered {@code notification.getTitle()}/{@code getMessage()} otherwise.
     */
    private EmailResult sendFor(User user, Notification notification) {
        String to = user.getEmail();
        boolean admin = User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope());
        Map<String, String> params = notification.getParams();
        return switch (notification.getType()) {
            case NEW_SIGN_IN -> emailProvider.sendNewSignInEmail(to, params.get("device"), params.get("browser"),
                    params.get("ip"), params.get("time"), admin);
            case SIGN_IN_CODE_PAUSED -> emailProvider.sendSignInCodePausedEmail(to, params.get("count"),
                    params.get("ip"), params.get("time"), admin);
            case IMPORT_STATEMENT_READY -> emailProvider.sendStatementReadyEmail(
                    to, params.get("bank"), params.get("jobId"));
            case IMPORT_STATEMENT_HELD -> emailProvider.sendStatementHeldEmail(to);
            case IMPORT_STATEMENT_REJECTED -> emailProvider.sendStatementRejectedEmail(to);
            case IMPORT_STATEMENT_CONFIRM_REMINDER -> emailProvider.sendStatementConfirmReminderEmail(
                    to, waitingCount(params));
            case IMPORT_RESEND_REQUESTED -> emailProvider.sendResendRequestEmail(
                    to, params.get("firstName"), java.time.LocalDate.parse(params.get("failedOn")));
            case SUPPORT_TICKET_RECEIVED -> emailProvider.sendSupportTicketReceivedEmail(
                    to, params.get("ticketNumber"), params.get("ticketId"));
            case SUPPORT_TICKET_RESOLVED, SUPPORT_TICKET_CLOSED -> emailProvider.sendSupportTicketFinishedEmail(
                    to, params.get("ticketNumber"), params.get("ticketId"),
                    notification.getType() == NotificationType.SUPPORT_TICKET_RESOLVED, params.get("message"));
            default -> emailProvider.send(buildMessage(to, notification.getType(),
                    notification.getCategory(), notification.getTitle(), notification.getMessage()));
        };
    }

    /** People Part 17 PR 3: the monthly email's month (yyyy-MM), or null when missing or unreadable. */
    static java.time.YearMonth monthOf(Map<String, String> params) {
        if (params == null || params.get("month") == null) return null;
        try {
            return java.time.YearMonth.parse(params.get("month"));
        } catch (java.time.format.DateTimeParseException e) {
            return null;
        }
    }

    /** The reminder's statement count, read back from its params. A missing or unreadable value
     *  falls back to one statement: the singular wording is still true of at least one. */
    static int waitingCount(Map<String, String> params) {
        if (params == null || params.get("count") == null) return 1;
        try {
            return Math.max(1, Integer.parseInt(params.get("count")));
        } catch (NumberFormatException e) {
            return 1;
        }
    }

    // The types with no builder of their own: the template's words in the same frame as every other
    // email, with a button where there is one obvious place to go.
    //
    // A FINANCIAL email carries the "turn these off" line (NotificationPreferenceService is where
    // that switch lives); SECURITY never does, since the resolver forces those on regardless.
    private EmailMessage buildMessage(String to, NotificationType type, NotificationCategory category,
            String subject, String body) {
        EmailMessage.Sender sender = SUPPORT_SENDER_TYPES.contains(type)
                ? EmailMessage.Sender.SUPPORT : EmailMessage.Sender.DEFAULT;
        String baseUrl = emailProperties.resolveBaseUrl(null);
        EmailLayout.Kind kind = kindOf(type);
        String manageUrl = category == NotificationCategory.FINANCIAL && kind != EmailLayout.Kind.SECURITY
                ? baseUrl + EmailLayout.NOTIFICATION_SETTINGS_PATH : null;
        EmailBody content = new EmailBody().paragraphs(body);
        addButton(content, type, baseUrl);
        EmailLayout.Rendered email = EmailLayout.render(new EmailLayout.Frame(kind, null,
                sender == EmailMessage.Sender.SUPPORT ? EmailLayout.Footer.SUPPORT_REPLY : EmailLayout.Footer.SUPPORT_LINK,
                baseUrl, emailProperties.getSupportFromAddress(), manageUrl), subject, content);
        return new EmailMessage(to, subject, email.html(), email.text(), null, null, sender);
    }

    static EmailLayout.Kind kindOf(NotificationType type) {
        String name = type.name();
        if (name.startsWith("IMPORT_") || name.startsWith("STATEMENT_")) return EmailLayout.Kind.STATEMENTS;
        if (name.startsWith("SUPPORT_")) return EmailLayout.Kind.SUPPORT;
        if (name.startsWith("REFERRAL_") || name.startsWith("SEALED_PASS_")) return EmailLayout.Kind.REWARDS;
        if (name.startsWith("PEOPLE_")) return EmailLayout.Kind.PEOPLE;
        return switch (type) {
            case PASSWORD_CHANGED, NEW_SIGN_IN, SIGN_IN_CODE_PAUSED -> EmailLayout.Kind.SECURITY;
            default -> EmailLayout.Kind.ACCOUNT;
        };
    }

    /** None for the locked-statement password emails: they tell the reader to open Fynora themselves, and
     *  a button in an email that asks for a password is what a fake one would have. */
    private static void addButton(EmailBody content, NotificationType type, String baseUrl) {
        switch (type) {
            case STATEMENT_REFRESH_AVAILABLE, STATEMENT_CORRECTED_BY_SUPPORT ->
                    content.button("Open your statements", baseUrl + "/app/statements");
            case REFERRAL_FRIEND_SUBSCRIBED, REFERRAL_MILESTONE_REACHED, REFERRAL_REVERSED, SEALED_PASS_USED ->
                    content.button("Open Refer and earn", baseUrl + "/app/referrals");
            case REFERRAL_GRANT_ACTIVATED, SEALED_PASS_PLUS_STARTED ->
                    content.button("Open Fynora", baseUrl + "/app/dashboard");
            case SUPPORT_TICKET_DUPLICATE -> content.button("View your requests", baseUrl + "/app/support");
            default -> { }
        }
    }
}
