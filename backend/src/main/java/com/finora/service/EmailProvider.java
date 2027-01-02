package com.finora.service;

import java.time.Instant;

/**
 * Abstraction over "actually send an email" so business services never talk to Resend (or any
 * future replacement) directly -- same PhoneVerificationProvider-style boundary. isConfigured()
 * is what lets AuthService.forgotPassword() decide whether it's safe to omit the reset link from
 * the API response (real email exists, so leaking the link in the response body would be a
 * needless exposure) or whether it needs to fall back to returning the link directly (no email
 * provider configured -- a dev-environment convenience, not a production posture).
 *
 * send() is the generic entry point (HTML/plaintext/attachments/template variables -- see
 * EmailMessage); sendPasswordResetEmail, sendWelcomeEmail and the rest are the purpose-built
 * emails this app sends today, each building its own EmailMessage internally so
 * callers never construct one by hand for a well-known email type.
 */
public interface EmailProvider {
    boolean isConfigured();

    EmailResult send(EmailMessage message);

    EmailResult sendPasswordResetEmail(String toEmail, String resetLink);
    /** Sent once, when the customer's phone number is first verified ({@link WelcomeEmail}). */
    EmailResult sendWelcomeEmail(String toEmail, String fullName);
    /** D-23. Sent at registration, and again if a Google sign-in later finds a matching but
     *  not-yet-verified account (see AuthService.loginWithGoogle) -- the same link either way,
     *  since verifying is the same action regardless of which flow asked for it. */
    EmailResult sendEmailVerificationEmail(String toEmail, String verifyLink);
    /** The same link for an admin-portal account: sent when a Super Admin adds the account, and
     *  from Settings there. Its own wording because the owner did not create the account
     *  ("ignore this if you didn't sign up" would tell a new admin to ignore it), and because the
     *  link must be opened while signed in to the admin portal. */
    EmailResult sendAdminEmailVerificationEmail(String toEmail, String verifyLink);
    /** Phase 4 (change email). Sent to the NEW address the account is moving to, never the old
     *  one -- proving control of that address is the entire point of this link, the same role
     *  sendEmailVerificationEmail plays at registration. */
    EmailResult sendEmailChangeVerificationEmail(String toEmail, String verifyLink);
    /** OTP login (docs/superpowers/specs/2026-09-22-otp-login-design.md). Unlike every other email
     *  this interface sends, there is no link/button -- the code itself is the credential the user
     *  types back into the app, so the body just displays it prominently. */
    EmailResult sendLoginOtpEmail(String toEmail, String code);
    /** {@code device}/{@code browser} are the best-effort labels of the request that made the change,
     *  null-safe like {@link #sendAccountDeactivatedEmail}.
     *  @param adminAccount an admin-portal account, whose reset page is the portal's own */
    EmailResult sendPasswordChangedEmail(String toEmail, Instant changedAt, String device, String browser,
                                         boolean adminAccount);
    /** {@link SignInAlertNotifier}: a sign-in from a browser or device the account has not recently used.
     *  Values are the notification row's own params, so {@code time} is already written out and a label
     *  nobody could work out says "Unknown". */
    EmailResult sendNewSignInEmail(String toEmail, String device, String browser, String ip, String time,
                                   boolean adminAccount);
    /** {@link SignInCodePause}: too many incorrect emailed codes. Same kind of values as above. */
    EmailResult sendSignInCodePausedEmail(String toEmail, String count, String ip, String time, boolean adminAccount);
    /** Sent to the address an account has just moved AWAY from (ContactChangeNotifier), so its
     *  owner hears about a change they may not have made. It is the last message that address
     *  gets: password reset links go to the new one from here on, which is why the copy asks for a
     *  reply rather than pointing at a screen the reader may no longer be able to reach.
     *
     *  <p>It says when, and nothing else. The old address may be an inbox the customer has lost,
     *  or one that was never theirs (a mistyped address nobody confirmed), so neither the new
     *  address nor the device and network the change came from is put in front of its reader. */
    EmailResult sendEmailAddressChangedEmail(String toOldEmail, Instant changedAt);
    /** Sent to the account's email address when its phone number is added or replaced.
     *
     *  @param newPhoneNumber the number now on the account; only its last digits are shown
     *  @param replaced       true when there was a number before, false when this is the first
     *  @param bySupport      true when an admin made the change; {@code device}/{@code ip} are
     *                        then the admin's and must be passed as null */
    EmailResult sendPhoneNumberChangedEmail(String toEmail, String newPhoneNumber, boolean replaced,
                                            boolean bySupport, Instant changedAt, String device, String ip);
    /** device/ip are the best-effort RequestMetadata labels for the request that made the
     *  deactivation call -- null-safe, since this is a security notification whose value degrades
     *  gracefully rather than failing outright when either is unavailable (e.g. a test harness, or
     *  a future non-HTTP caller). Lets a user who did not deactivate their own account tell, from
     *  the email alone, that this was not them. */
    EmailResult sendAccountDeactivatedEmail(String toEmail, Instant deactivatedAt, String device, String ip);
    /** Sent to the account's owner when repeated wrong passwords lock the account, so someone who
     *  was asleep (or never saw the attempts) still learns that something tried to get in, and from
     *  where. {@code device}/{@code ip} are the best-effort labels of the attempt that tipped the
     *  account into the lock, null-safe like {@link #sendAccountDeactivatedEmail}.
     *  @param adminAccount     an admin-portal account, whose reset page is the portal's own
     *  @param canResetPassword false when the account has no phone number, which a reset needs */
    EmailResult sendAccountLockedEmail(String toEmail, Instant lockedAt, Instant unlocksAt, String device, String ip,
                                       boolean adminAccount, boolean canResetPassword);
    /** FYN-17. Sent when too many wrong two-step codes pause two-step sign-in for the account.
     *  Reaching the code step needs the first sign-in step (password, a sign-in code, Google or
     *  Apple) to have succeeded, so this tells the owner that step is probably in someone else's
     *  hands. Same null-safe {@code device}/{@code ip} as {@link #sendAccountLockedEmail}. */
    EmailResult sendTwoStepPausedEmail(String toEmail, Instant pausedAt, Instant resumesAt, String device, String ip);
    /** FYN-17. Sent for each sign-in that skipped the two-step code because the emergency switch
     *  ({@code app.customer-mfa.enforced=false}) was off. Same null-safe {@code device}/{@code ip}
     *  as {@link #sendAccountLockedEmail}. */
    EmailResult sendTwoStepSkippedEmail(String toEmail, Instant signedInAt, String device, String ip);
    /** FYN-17. The changes a customer makes to two-step sign-in, each emailed to them. */
    enum TwoStepChange { TURNED_ON, TURNED_OFF, NEW_RECOVERY_CODES, PASSKEY_ADDED, PASSKEY_REMOVED }
    /** FYN-17. Sent when two-step sign-in is turned on or off, or the recovery codes are replaced.
     *  Same null-safe {@code device}/{@code ip} as {@link #sendAccountLockedEmail}. */
    EmailResult sendTwoStepChangedEmail(String toEmail, TwoStepChange change, Instant at, String device, String ip);
    EmailResult sendAccountReactivatedEmail(String toEmail);
    /** Privacy workstream 10. The suspension notice: the ground ({@code reasonText}, from
     *  {@code SuspensionReason.customerText}), the admin's message to the customer (null for none),
     *  and what they can still do. {@code storeName} is "the App Store" or "Google Play" when the
     *  customer pays for Plus through a store, which Fynora cannot stop, and null otherwise. */
    EmailResult sendAccountSuspendedEmail(String toEmail, String reasonText, String message, String storeName);
    /** Sent when an admin lifts a suspension. Not {@link #sendAccountReactivatedEmail}, whose
     *  "if you didn't do this" copy is written for the customer reactivating their own account. */
    EmailResult sendSuspensionLiftedEmail(String toEmail);
    /** Sent after the account and all its data have already been purged, not before -- deletion is
     *  synchronous (product decision), so there is nothing left to warn about in advance and no
     *  cancel window to describe. Purely informational: what happened and when. */
    EmailResult sendAccountDeletedEmail(String toEmail, Instant deletedAt);

    /** Admin "Gift Plus" (PlusGiftService.sendEmail): tells the customer an admin gave them
     *  {@code months} of Plus, free, ending on its own at {@code endsAt}. {@code firstName} may be
     *  null. Sent directly by the admin's action, not through the notification outbox. */
    EmailResult sendPlusGiftEmail(String toEmail, String firstName, int months, java.time.Instant endsAt);

    /** Subscription billing V3. Sent once, from {@code RazorpayWebhookDispatcher.handleActivated}
     *  after a verified webhook confirms a real charge -- never from a checkout request's own
     *  return value (same "only the webhook activates anything" rule every other part of this
     *  subsystem follows). Fires for both a first-time paid signup and an upgrade's new
     *  subscription; never for a downgrade (no new activation happens) or a renewal (design spec
     *  never asked for a renewal receipt, and inventing one is unrequested scope). Sent from
     *  {@code EmailProperties.billingFromAddress}, not the default from-address -- see
     *  {@link EmailMessage.Sender}'s own doc comment for why. */
    EmailResult sendSubscriptionActivatedEmail(String toEmail, String fullName, String planName, String billingCycle);

    /** Fires from {@code RazorpayWebhookDispatcher.handleCharged} for every successful charge --
     *  first purchase, upgrade, AND renewal alike, unlike {@link #sendSubscriptionActivatedEmail}
     *  above which deliberately skips renewals. That method is a one-time "your plan changed"
     *  notice; this is a per-charge receipt, and a receipt is owed for every payment actually
     *  taken, not just the first one. {@code invoicePdf} is the exact same document
     *  {@code InvoiceService} generates for GET /api/v1/billing/history/{id}/invoice -- one
     *  source of truth for the PDF, whether the user downloads it or it arrives by email. Sent
     *  from {@link EmailMessage.Sender#BILLING}, same as the activation email. */
    EmailResult sendInvoiceEmail(String toEmail, String fullName, String planName, EmailAttachment invoicePdf);

    /** Statement-ready and statement-held emails (premium email redesign, 2026-09-11) build their
     *  HTML through {@link EmailLayout}'s branded wrapper and a CTA button the way the other 10
     *  emails in this interface already do, rather than a DB-stored plain-{{placeholder}}
     *  template, which has no way to carry that HTML alongside a reviewable copy-only row. Still
     *  requested and delivered through the notification outbox like every other channel/type --
     *  {@code EmailNotificationProvider} calls this directly instead of its generic
     *  {@code buildMessage} path once a delivery attempt is claimed, reading {@code bankName}/
     *  {@code jobId} back from {@code Notification.getParams()} (the {@code NotificationRequest
     *  .params()} map {@code StatementStatusNotifier} built, persisted verbatim on the outbox row
     *  precisely so a channel provider can recover structured data lost once title/message are
     *  rendered strings). Sent from {@link EmailMessage.Sender#SUPPORT} -- a customer who gets
     *  either of these may reasonably want to reply and reach a person, same reasoning
     *  {@code EmailNotificationProvider.SUPPORT_SENDER_TYPES} already documented for these two
     *  types before this move.
     *
     *  @param jobId the import job's id, as a String, for the "Review Statement" button's
     *                {@code /app/imports/{jobId}} deep link. */
    EmailResult sendStatementReadyEmail(String toEmail, String bankName, String jobId);

    /** See {@link #sendStatementReadyEmail}'s own doc for the outbox delivery path. No CTA button
     *  -- there is nothing yet to review, only to wait for. */
    EmailResult sendStatementHeldEmail(String toEmail);

    /** The answer to the held email's "We'll notify you once it's ready" when a reviewer rejected
     *  the statement. Same layout and sender as the held email, and no CTA button either: there is
     *  nothing for the user to review or do. */
    EmailResult sendStatementRejectedEmail(String toEmail);

    /** A reminder that statements the user can confirm will be removed in less than a day
     *  (UnconfirmedImportReminder). Same layout and sender as the ready email, with a button to the
     *  Import page, which lists every unfinished import -- one reminder can cover several.
     *
     *  @param waitingCount how many statements it covers, at least 1 */
    EmailResult sendStatementConfirmReminderEmail(String toEmail, int waitingCount);

    /** The day after sign-up, to a customer who has not saved a statement (FirstStatementEmailJob):
     *  how to get the file, that a locked PDF is fine, and a button to the Import page. support@
     *  sender, so a customer who got stuck can reply to a person.
     *
     *  @param firstName the customer's first name, or null for "Hi there,"
     *  @param sealedQuestion the question on the friend's sealed pass they have claimed, or null */
    EmailResult sendFirstStatementEmail(String toEmail, String firstName, String sealedQuestion);

    /** Asks a customer stuck on an upload to send the statement again, through the app's "send for
     *  review" offer (StuckCustomerResendService). Words from {@link ResendRequestEmail}; support@
     *  sender, so a reply reaches a person; a button to the Import page.
     *
     *  @param firstName the customer's first name, or null for "Hi there,"
     *  @param failedOn  the day (India time) of their latest failed upload */
    EmailResult sendResendRequestEmail(String toEmail, String firstName, java.time.LocalDate failedOn);

    /** The receipt for a support ticket the customer just raised (SupportTicketService.create).
     *  Same layout and support@ sender as the statement emails, with a button to that ticket. It
     *  carries the ticket reference only -- never the customer's own subject or description -- and
     *  no opt-out line, since the notification cannot be switched off.
     *
     *  @param ticketNumber the reference the customer quotes back, e.g. SUP-000123
     *  @param ticketId the ticket's id for the button's link; blank or null renders no button */
    EmailResult sendSupportTicketReceivedEmail(String toEmail, String ticketNumber, String ticketId);

    /** An admin resolved or closed the customer's support ticket (SupportTicketService.updateStatus).
     *
     *  @param resolved true for resolved, false for closed -- the two say different things
     *  @param message  the admin's note to the customer, plain text; null or blank for none */
    EmailResult sendSupportTicketFinishedEmail(String toEmail, String ticketNumber, String ticketId,
                                               boolean resolved, String message);
}
