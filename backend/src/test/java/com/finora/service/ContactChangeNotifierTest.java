package com.finora.service;

import com.finora.config.EmailProperties;
import com.finora.config.RequestMetadata;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * FYN-20: who is told, and where, when an account's email address or phone number changes.
 *
 * <p>These tests call the notifier with no transaction in play, where {@code AfterCommit} runs the
 * work at once. That a notice waits for a real commit, and is not sent for a change that rolls
 * back, is checked against a real database in ContactChangeNoticeIT.
 */
class ContactChangeNotifierTest {

    private static final String OLD_NUMBER = "+919876500001";  // synthetic-ok: sequential test number, not a real subscriber
    private static final String NEW_NUMBER = "+919876500002";  // synthetic-ok: sequential test number, not a real subscriber

    private EmailProvider emailProvider;
    private SmsProvider smsProvider;
    private AuditService auditService;
    private RequestMetadata requestMetadata;
    private ContactChangeNotifier notifier;
    private final UUID userId = UUID.randomUUID();
    private final Instant when = Instant.parse("2026-12-09T10:15:00Z");

    @BeforeEach
    void setUp() {
        emailProvider = mock(EmailProvider.class);
        smsProvider = mock(SmsProvider.class);
        auditService = mock(AuditService.class);
        requestMetadata = mock(RequestMetadata.class);
        when(requestMetadata.device()).thenReturn("Chrome on macOS");
        when(requestMetadata.ip()).thenReturn("203.0.113.4");
        when(emailProvider.sendEmailAddressChangedEmail(any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "m-1"));
        when(emailProvider.sendPhoneNumberChangedEmail(any(), any(), anyBoolean(), anyBoolean(), any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "m-2"));
        when(smsProvider.send(any())).thenReturn(SmsResult.success(ProviderType.TWO_FACTOR, "s-1"));

        EmailProperties emailProperties = new EmailProperties();
        emailProperties.setSupportFromAddress("support@example.test");
        notifier = new ContactChangeNotifier(emailProvider, smsProvider, auditService, requestMetadata, emailProperties);
    }

    // --- email address changed ---

    @Test
    void emailChanged_writesToTheOldAddress_andReadsNothingAboutTheRequest() {
        notifier.emailChanged(userId, "old@example.test", when);

        verify(emailProvider).sendEmailAddressChangedEmail("old@example.test", when);
        // The old address may not be the customer's any more: no device or network address goes to it.
        verifyNoInteractions(requestMetadata);
        verify(auditService).recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId,
                Map.of("type", "email_address_changed", "provider", "RESEND", "success", true));
        verifyNoInteractions(smsProvider);
    }

    @Test
    void emailChanged_recordsASendThatFailed_andDoesNotThrow() {
        when(emailProvider.sendEmailAddressChangedEmail(any(), any()))
                .thenReturn(EmailResult.failure(ProviderType.RESEND, "provider down"));

        notifier.emailChanged(userId, "old@example.test", when);

        verify(auditService).recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId,
                Map.of("type", "email_address_changed", "provider", "RESEND", "success", false));
    }

    /** The change has already been made by the time a notice is sent. A provider that throws must
     *  not turn the customer's successful request into an error. */
    @Test
    void emailChanged_whenTheProviderThrows_doesNotReachTheCaller() {
        when(emailProvider.sendEmailAddressChangedEmail(any(), any()))
                .thenThrow(new IllegalStateException("boom"));

        notifier.emailChanged(userId, "old@example.test", when);

        verify(auditService, never()).recordEvenOnRollback(any(), any(), any(), any(), any());
    }

    @Test
    void emailChanged_withNoOldAddress_sendsNothing() {
        notifier.emailChanged(userId, null, when);
        notifier.emailChanged(userId, "  ", when);

        verifyNoInteractions(emailProvider, smsProvider, auditService);
    }

    // --- phone number changed by the customer ---

    @Test
    void phoneChanged_replacingAConfirmedNumber_emailsTheAccount_andTextsTheOldNumber() {
        notifier.phoneChanged(userId, "jane@example.test", OLD_NUMBER, true, NEW_NUMBER, when);

        verify(emailProvider).sendPhoneNumberChangedEmail("jane@example.test", NEW_NUMBER, true, false, when,
                "Chrome on macOS", "203.0.113.4");
        ArgumentCaptor<SmsRequest> text = ArgumentCaptor.forClass(SmsRequest.class);
        verify(smsProvider).send(text.capture());
        assertThat(text.getValue().to()).isEqualTo(OLD_NUMBER);
        assertThat(text.getValue().message()).isEqualTo(ContactChangeNotifier.oldNumberText("support@example.test"));
        verify(auditService).recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId,
                Map.of("type", "phone_number_changed", "provider", "RESEND", "success", true));
        verify(auditService).recordEvenOnRollback(userId, "SMS_SENT", "User", userId,
                Map.of("type", "phone_number_changed", "provider", "TWO_FACTOR", "success", true));
    }

    /** A number nobody confirmed may be a mistyped one that belongs to a stranger. */
    @Test
    void phoneChanged_replacingANumberThatWasNeverConfirmed_emailsButSendsNoText() {
        notifier.phoneChanged(userId, "jane@example.test", OLD_NUMBER, false, NEW_NUMBER, when);

        verify(emailProvider).sendPhoneNumberChangedEmail("jane@example.test", NEW_NUMBER, true, false, when,
                "Chrome on macOS", "203.0.113.4");
        verifyNoInteractions(smsProvider);
    }

    @Test
    void phoneChanged_addingAFirstNumber_emailsThatOneWasAdded_andSendsNoText() {
        notifier.phoneChanged(userId, "jane@example.test", null, false, NEW_NUMBER, when);

        verify(emailProvider).sendPhoneNumberChangedEmail("jane@example.test", NEW_NUMBER, false, false, when,
                "Chrome on macOS", "203.0.113.4");
        verifyNoInteractions(smsProvider);
    }

    /** The two sends are independent: the old number still hears when the email cannot be sent. */
    @Test
    void phoneChanged_whenTheEmailThrows_theOldNumberIsStillTexted() {
        when(emailProvider.sendPhoneNumberChangedEmail(any(), any(), anyBoolean(), anyBoolean(), any(), any(), any()))
                .thenThrow(new IllegalStateException("boom"));

        notifier.phoneChanged(userId, "jane@example.test", OLD_NUMBER, true, NEW_NUMBER, when);

        verify(smsProvider).send(any());
        verify(auditService).recordEvenOnRollback(eq(userId), eq("SMS_SENT"), eq("User"), eq(userId), any());
    }

    @Test
    void phoneChanged_whenTheTextFails_itIsRecordedAsFailed() {
        when(smsProvider.send(any())).thenReturn(SmsResult.failure(ProviderType.TWO_FACTOR, "rejected"));

        notifier.phoneChanged(userId, "jane@example.test", OLD_NUMBER, true, NEW_NUMBER, when);

        verify(auditService).recordEvenOnRollback(userId, "SMS_SENT", "User", userId,
                Map.of("type", "phone_number_changed", "provider", "TWO_FACTOR", "success", false));
    }

    @Test
    void phoneChanged_onAnAccountWithNoEmailAddress_stillTextsTheOldNumber() {
        notifier.phoneChanged(userId, null, OLD_NUMBER, true, NEW_NUMBER, when);

        verifyNoInteractions(emailProvider);
        verify(smsProvider).send(any());
    }

    // --- phone number changed by an admin ---

    /** The request is the admin's, so its device and address are not the customer's business and
     *  would mislead them about who is on their account. */
    @Test
    void phoneChangedBySupport_saysSupportMadeTheChange_andPassesNoDeviceOrAddress() {
        notifier.phoneChangedBySupport(userId, "jane@example.test", OLD_NUMBER, true, NEW_NUMBER, when);

        verify(emailProvider).sendPhoneNumberChangedEmail(eq("jane@example.test"), eq(NEW_NUMBER), eq(true), eq(true),
                eq(when), isNull(), isNull());
        verify(smsProvider).send(any());
        verifyNoInteractions(requestMetadata);
    }

    // --- the text itself ---

    @Test
    void oldNumberText_isFixedWords_namesSupport_andFitsOneMessage() {
        String text = ContactChangeNotifier.oldNumberText("support@example.test");

        assertThat(text).isEqualTo("Fynora: the phone number on your account was changed and this number was "
                + "removed. If this was not you, email support@example.test now.");
        assertThat(text.length()).isLessThanOrEqualTo(160);
        assertThat(text).doesNotContainPattern("\\d{3,}");
    }

    @Test
    void oldNumberText_withNoSupportAddressConfigured_stillSaysWhatToDo() {
        assertThat(ContactChangeNotifier.oldNumberText(null)).endsWith("If this was not you, contact Fynora support now.");
        assertThat(ContactChangeNotifier.oldNumberText(" ")).endsWith("If this was not you, contact Fynora support now.");
    }
}
