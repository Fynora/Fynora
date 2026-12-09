package com.finora.service;

import com.finora.config.EmailProperties;
import com.finora.config.RequestMetadata;
import com.finora.util.AfterCommit;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * Tells an account's owner, at the contact detail they had BEFORE a change, that the change
 * happened (security audit 2026-12-09, FYN-20).
 *
 * <p>An email address and a phone number are how this app reaches a customer and how the customer
 * gets back in: password reset links go to the address, and the number signs the account in and
 * confirms changes to it. Until this class existed, moving either one was silent at the place it
 * moved away from. The confirmation link for a new address goes to the new address, the code for a
 * new number goes to the new number, and so someone who made the change with a stolen session was
 * the only person who heard anything about it.
 *
 * <p>What is sent:
 * <ul>
 *   <li><b>Email address changed</b>: an email to the old address.</li>
 *   <li><b>Phone number added or replaced</b>: an email to the account's address, and a text to
 *       the old number when there was one and it had been confirmed.</li>
 * </ul>
 *
 * <p>Every send waits for the change to commit ({@link AfterCommit}), so a change that rolls back
 * tells nobody about something that did not happen, and a slow provider never holds a database
 * connection. A send that fails is recorded in the audit trail and does not undo the change: the
 * change is already real, and failing the customer's request over a notice would be worse.
 *
 * <p>Callers pass the values as they were before the change. Nothing here reads the user row, since
 * by the time these run the row holds the new values.
 */
@Service
public class ContactChangeNotifier {

    private final EmailProvider emailProvider;
    private final SmsProvider smsProvider;
    private final AuditService auditService;
    private final RequestMetadata requestMetadata;
    private final EmailProperties emailProperties;

    public ContactChangeNotifier(EmailProvider emailProvider, SmsProvider smsProvider, AuditService auditService,
                                 RequestMetadata requestMetadata, EmailProperties emailProperties) {
        this.emailProvider = emailProvider;
        this.smsProvider = smsProvider;
        this.auditService = auditService;
        this.requestMetadata = requestMetadata;
        this.emailProperties = emailProperties;
    }

    /** The account's email address has just been replaced. {@code oldEmail} is the address that was
     *  on the account a moment ago, which is where the notice goes. */
    public void emailChanged(UUID userId, String oldEmail, Instant changedAt) {
        if (isBlank(oldEmail)) return;
        AfterCommit.run("email address changed notice", () -> {
            EmailResult result = emailProvider.sendEmailAddressChangedEmail(oldEmail, changedAt);
            recordEmail(userId, "email_address_changed", result);
        });
    }

    /** The customer has just added or replaced the phone number on their own account. The email
     *  goes to the account's own, current address, so it carries the device and network the change
     *  came from; they are read here, on the request's thread, before the commit. */
    public void phoneChanged(UUID userId, String accountEmail, String oldPhoneNumber, boolean oldPhoneVerified,
                             String newPhoneNumber, Instant changedAt) {
        notifyPhoneChanged(userId, accountEmail, oldPhoneNumber, oldPhoneVerified, newPhoneNumber, changedAt,
                false, requestMetadata.device(), requestMetadata.ip());
    }

    /** An admin has just replaced the phone number on a customer's account. The request's device
     *  and address are the admin's, so they are not passed on. */
    public void phoneChangedBySupport(UUID userId, String accountEmail, String oldPhoneNumber,
                                      boolean oldPhoneVerified, String newPhoneNumber, Instant changedAt) {
        notifyPhoneChanged(userId, accountEmail, oldPhoneNumber, oldPhoneVerified, newPhoneNumber, changedAt,
                true, null, null);
    }

    private void notifyPhoneChanged(UUID userId, String accountEmail, String oldPhoneNumber,
                                    boolean oldPhoneVerified, String newPhoneNumber, Instant changedAt,
                                    boolean bySupport, String device, String ip) {
        boolean replaced = !isBlank(oldPhoneNumber);
        if (!isBlank(accountEmail)) {
            AfterCommit.run("phone number changed notice (email)", () -> {
                EmailResult result = emailProvider.sendPhoneNumberChangedEmail(
                        accountEmail, newPhoneNumber, replaced, bySupport, changedAt, device, ip);
                recordEmail(userId, "phone_number_changed", result);
            });
        }
        // Only a number the customer had confirmed gets the text. One that was never confirmed may
        // be a mistyped number belonging to a stranger, who should not hear about this account.
        if (replaced && oldPhoneVerified && !oldPhoneNumber.equals(newPhoneNumber)) {
            String text = oldNumberText(emailProperties.getSupportFromAddress());
            // Its own registration, so a failure in the email above cannot stop the text.
            AfterCommit.run("phone number changed notice (text to old number)", () -> {
                SmsResult result = smsProvider.send(new SmsRequest(oldPhoneNumber, text));
                auditService.recordEvenOnRollback(userId, "SMS_SENT", "User", userId, Map.of(
                        "type", "phone_number_changed", "provider", result.provider().name(),
                        "success", result.success()));
            });
        }
    }

    /** The text the old number receives. Fixed words only: nothing about the account, and no part
     *  of the new number, goes to a handset that may no longer be the customer's. Package-private
     *  so a test can pin it exactly. */
    static String oldNumberText(String supportAddress) {
        String howToReachUs = isBlank(supportAddress) ? "contact Fynora support" : "email " + supportAddress;
        return "Fynora: the phone number on your account was changed and this number was removed. "
                + "If this was not you, " + howToReachUs + " now.";
    }

    /** recordEvenOnRollback, not record: this runs inside afterCommit(), where a plain record()
     *  joins the transaction that has already committed and is silently lost. See
     *  {@link AuditService#recordEvenOnRollback}. */
    private void recordEmail(UUID userId, String type, EmailResult result) {
        auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                "type", type, "provider", result.provider().name(), "success", result.success()));
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
