package com.finora.notification.provider;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.notification.domain.Notification;
import com.finora.notification.domain.NotificationCategory;
import com.finora.notification.domain.NotificationChannel;
import com.finora.notification.domain.NotificationPriority;
import com.finora.notification.domain.NotificationType;
import com.finora.repository.UserRepository;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.service.ProviderType;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class EmailNotificationProviderTest {

    private EmailProvider emailProvider;
    private UserRepository userRepository;
    private EmailNotificationProvider provider;

    @BeforeEach
    void setUp() {
        emailProvider = mock(EmailProvider.class);
        userRepository = mock(UserRepository.class);
        EmailProperties emailProperties = new EmailProperties();
        emailProperties.setSupportFromAddress("support@example.test");
        provider = new EmailNotificationProvider(emailProvider, userRepository, emailProperties);
        when(emailProvider.isConfigured()).thenReturn(true);
    }

    // PASSWORD_CHANGED, not either statement type: the generic pre-flight guards and the
    // buildMessage() path this default backs are not type-specific, and PASSWORD_CHANGED is the
    // one NotificationType this class does not special-case (see sendFor's own doc).
    private Notification notification() {
        return notification(NotificationType.PASSWORD_CHANGED);
    }

    private Notification notification(NotificationType type) {
        return Notification.create(UUID.randomUUID(), type,
                NotificationCategory.FINANCIAL, NotificationChannel.EMAIL,
                NotificationPriority.NORMAL, "K1:EMAIL", "Statement ready",
                "We finished importing your statement.", Instant.now());
    }

    private Notification notification(NotificationType type, Map<String, String> params) {
        return Notification.create(UUID.randomUUID(), type,
                NotificationCategory.FINANCIAL, NotificationChannel.EMAIL,
                NotificationPriority.NORMAL, "K1:EMAIL", "Statement ready",
                "We finished importing your statement.", params, Instant.now());
    }

    private User activeUser() {
        User user = new User();
        user.setEmail("user@example.com");
        user.setStatus(User.STATUS_ACTIVE);
        return user;
    }

    @Test
    void channel_isEmail() {
        assertThat(provider.channel()).isEqualTo(NotificationChannel.EMAIL);
    }

    @Test
    void send_failsWhenTheUserHasNoEmailOnFile() {
        when(userRepository.findById(any())).thenReturn(Optional.empty());

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        assertThat(result.detail()).doesNotContain("@");
        // Fix wave, IMPORTANT 4: retrying cannot make a user row that doesn't exist appear.
        assertThat(result.permanent()).isTrue();
    }

    @Test
    void send_neverThrowsWhenTheUnderlyingProviderThrows() {
        when(userRepository.findById(any())).thenThrow(new RuntimeException("db down"));

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        // A transient infrastructure exception carries no evidence this is permanently
        // undeliverable -- must stay on the ordinary retry path.
        assertThat(result.permanent()).isFalse();
    }

    @Test
    void send_failsWithoutLeakingWhenTheUserHasABlankEmail() {
        User user = new User();
        user.setEmail("");
        user.setStatus(User.STATUS_ACTIVE);
        when(userRepository.findById(any())).thenReturn(Optional.of(user));

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        assertThat(result.detail()).doesNotContain("@");
        assertThat(result.permanent()).isTrue();
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_failsWithoutLeakingWhenTheUserHasANullEmail() {
        User user = new User();
        user.setEmail(null);
        user.setStatus(User.STATUS_ACTIVE);
        when(userRepository.findById(any())).thenReturn(Optional.of(user));

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        assertThat(result.detail()).doesNotContain("@");
        assertThat(result.permanent()).isTrue();
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_refusesDeliveryToAPurgedUserEvenThoughItsSentinelEmailIsNonBlank() {
        User user = new User();
        // AccountPurgeSweepService.purgeOne() overwrites a purged account's email with this
        // synthetic, non-blank sentinel -- a null/blank check alone would miss it.
        user.setEmail("deleted-" + UUID.randomUUID() + "@deleted.finora.invalid");
        user.setStatus(User.STATUS_DELETED);
        when(userRepository.findById(any())).thenReturn(Optional.of(user));

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        assertThat(result.detail()).doesNotContain("@");
        // A purge is not undone by waiting and retrying.
        assertThat(result.permanent()).isTrue();
        verify(emailProvider, never()).send(any());
    }

    /** The flip side: a real provider call that itself reports failure is not confidently
     *  permanent (could be a transient outage on the provider's side) and must stay retryable. */
    @Test
    void send_aProviderReportedFailureIsNotPermanent() {
        User user = new User();
        user.setEmail("user@example.com");
        user.setStatus(User.STATUS_ACTIVE);
        when(userRepository.findById(any())).thenReturn(Optional.of(user));
        when(emailProvider.send(any()))
                .thenReturn(EmailResult.failure(ProviderType.RESEND, "provider outage"));

        ChannelSendResult result = provider.send(notification());

        assertThat(result.success()).isFalse();
        assertThat(result.permanent()).isFalse();
    }

    // ------------------------------------------------------------------ sender + HTML wrapping

    /**
     * The two statement types bypass {@code buildMessage()}/{@code EmailLayout} entirely and
     * delegate straight to {@link EmailProvider}'s own rich-HTML builders -- the branded wrapper,
     * CTA button, and support-sender choice are all {@code ResendEmailProvider}'s own tested
     * responsibility now (see {@code ResendEmailProviderTest.statementReady_...}/
     * {@code statementHeld_...}), not this class's. What this class still owns is recovering
     * {@code bank}/{@code jobId} from {@link Notification#getParams()} -- lost the moment
     * title/message were rendered to plain strings -- and calling the right method with them.
     */
    @Test
    void send_delegatesToTheStatementReadyBuilderWithBankAndJobIdFromParams() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendStatementReadyEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        Notification notification = notification(NotificationType.IMPORT_STATEMENT_READY,
                Map.of("bank", "HDFC Bank", "jobId", "11111111-1111-1111-1111-111111111111"));

        provider.send(notification);

        verify(emailProvider).sendStatementReadyEmail(
                "user@example.com", "HDFC Bank", "11111111-1111-1111-1111-111111111111");
        verify(emailProvider, never()).send(any());
    }

    /** No params needed for held -- there is nothing yet to review, only to wait for, so
     *  {@code EmailProvider.sendStatementHeldEmail} takes no job-specific argument at all. */
    @Test
    void send_delegatesToTheStatementHeldBuilder() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendStatementHeldEmail(any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.IMPORT_STATEMENT_HELD));

        verify(emailProvider).sendStatementHeldEmail("user@example.com");
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_delegatesTheConfirmReminderWithItsCount() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendStatementConfirmReminderEmail(any(), org.mockito.ArgumentMatchers.anyInt()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.IMPORT_STATEMENT_CONFIRM_REMINDER, Map.of("count", "3")));

        verify(emailProvider).sendStatementConfirmReminderEmail("user@example.com", 3);
        verify(emailProvider, never()).send(any());
    }

    /** The name comes from the account when the email is sent; the outbox row never holds it. */
    @Test
    void send_delegatesTheFirstStatementEmail_withTheNameFromTheAccount() {
        User user = activeUser();
        user.setFullName("ASHA RAO");
        when(userRepository.findById(any())).thenReturn(Optional.of(user));
        when(emailProvider.sendFirstStatementEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.FIRST_STATEMENT_REMINDER));

        verify(emailProvider).sendFirstStatementEmail("user@example.com", "Asha", null);
        verify(emailProvider, never()).send(any());
    }

    /** Read when the email is sent, so a pass claimed or used since it was queued is not missed. */
    @Test
    void send_namesTheSealedQuestionOfSomeoneWithAWaitingPass() {
        com.finora.sealedpass.SealedPassService passes = org.mockito.Mockito.mock(com.finora.sealedpass.SealedPassService.class);
        provider.setSealedPasses(passes);
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(passes.waitingQuestion(any())).thenReturn(Optional.of(com.finora.sealedpass.SealedPassQuestion.EATING_OUT));
        when(emailProvider.sendFirstStatementEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.FIRST_STATEMENT_REMINDER));

        verify(emailProvider).sendFirstStatementEmail(any(), any(), eq("What did eating out really cost?"));
    }

    @Test
    void send_aFailedPassLookupStillSendsTheUsualEmail() {
        com.finora.sealedpass.SealedPassService passes = org.mockito.Mockito.mock(com.finora.sealedpass.SealedPassService.class);
        provider.setSealedPasses(passes);
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(passes.waitingQuestion(any())).thenThrow(new IllegalStateException("lookup failed"));
        when(emailProvider.sendFirstStatementEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        assertThat(provider.send(notification(NotificationType.FIRST_STATEMENT_REMINDER)).success()).isTrue();

        verify(emailProvider).sendFirstStatementEmail(any(), any(), org.mockito.ArgumentMatchers.isNull());
    }

    /** A missing, unreadable or impossible count still sends the reminder, in its singular wording,
     *  which is true of at least one statement. */
    @Test
    void waitingCount_fallsBackToOneStatement() {
        assertThat(EmailNotificationProvider.waitingCount(null)).isEqualTo(1);
        assertThat(EmailNotificationProvider.waitingCount(Map.of())).isEqualTo(1);
        assertThat(EmailNotificationProvider.waitingCount(Map.of("count", "x"))).isEqualTo(1);
        assertThat(EmailNotificationProvider.waitingCount(Map.of("count", "0"))).isEqualTo(1);
        assertThat(EmailNotificationProvider.waitingCount(Map.of("count", "-2"))).isEqualTo(1);
        assertThat(EmailNotificationProvider.waitingCount(Map.of("count", "2"))).isEqualTo(2);
    }

    @Test
    void send_delegatesToTheStatementRejectedBuilder() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendStatementRejectedEmail(any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.IMPORT_STATEMENT_REJECTED));

        verify(emailProvider).sendStatementRejectedEmail("user@example.com");
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_delegatesTheResendRequestToItsBuilder_withTheNameAndDay() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendResendRequestEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.IMPORT_RESEND_REQUESTED,
                Map.of("firstName", "Asha", "failedOn", "2026-11-29")));

        verify(emailProvider).sendResendRequestEmail("user@example.com", "Asha", java.time.LocalDate.of(2026, 11, 29));
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_resendRequestWithoutAName_passesNull() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendResendRequestEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.IMPORT_RESEND_REQUESTED, Map.of("failedOn", "2026-11-29")));

        verify(emailProvider).sendResendRequestEmail("user@example.com", null, java.time.LocalDate.of(2026, 11, 29));
    }

    /**
     * An admin's reply about a statement is exactly the email a person will answer, so it goes out as
     * support@ like the held and ready emails, not noreply@.
     */
    @Test
    void send_usesTheSupportSenderForAnAdminsResolutionMessage() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification(NotificationType.IMPORT_STATEMENT_RESOLVED));

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    /** The ticket acknowledgement is the branded email with a button to the ticket, not the generic
     *  template path -- and the button needs the id, which only survives in the persisted params. */
    @Test
    void send_delegatesTheTicketAcknowledgementWithItsReferenceAndTicketId() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendSupportTicketReceivedEmail(any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.SUPPORT_TICKET_RECEIVED,
                Map.of("ticketNumber", "SUP-000123", "ticketId", "11111111-1111-1111-1111-111111111111")));

        verify(emailProvider).sendSupportTicketReceivedEmail("user@example.com", "SUP-000123",
                "11111111-1111-1111-1111-111111111111");
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_routesTheResolvedEmail_withTheAdminsMessage() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendSupportTicketFinishedEmail(any(), any(), any(), anyBoolean(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.SUPPORT_TICKET_RESOLVED, Map.of("ticketNumber", "SUP-000123",
                "ticketId", "11111111-1111-1111-1111-111111111111", "message", "It is fixed.")));

        verify(emailProvider).sendSupportTicketFinishedEmail("user@example.com", "SUP-000123",
                "11111111-1111-1111-1111-111111111111", true, "It is fixed.");
        verify(emailProvider, never()).send(any());
    }

    @Test
    void send_routesTheClosedEmail_withoutAMessage() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.sendSupportTicketFinishedEmail(any(), any(), any(), anyBoolean(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.SUPPORT_TICKET_CLOSED,
                Map.of("ticketNumber", "SUP-000123", "ticketId", "11111111-1111-1111-1111-111111111111")));

        verify(emailProvider).sendSupportTicketFinishedEmail("user@example.com", "SUP-000123",
                "11111111-1111-1111-1111-111111111111", false, null);
    }

    /** The notice that our team opened a statement is one a customer may well reply to. */
    @Test
    void send_usesTheSupportSenderForTheOpenedForFixNotice() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification(NotificationType.IMPORT_STATEMENT_OPENED_FOR_FIX));

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
    }

    /**
     * The "closed as a duplicate" notice (SupportTicketDuplicateService) invites the customer to reply
     * if it was not a duplicate, so it must reach a person: support@, not noreply@. It is a plain
     * DB-template email, with no dedicated builder like the ticket acknowledgement has, so this also
     * pins that it takes the generic path and sends the stored title and message as written.
     */
    @Test
    void send_sendsTheDuplicateNoticeAsSupportThroughTheGenericTemplatePath() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        Notification duplicate = Notification.create(UUID.randomUUID(), NotificationType.SUPPORT_TICKET_DUPLICATE,
                NotificationCategory.SECURITY, NotificationChannel.EMAIL, NotificationPriority.NORMAL,
                "SUPPORT_TICKET_DUPLICATE_x:EMAIL", "Your support request SUP-000043 is a duplicate",
                "We have closed SUP-000043 as a duplicate of SUP-000042, which you raised earlier.",
                Map.of("ticketNumber", "SUP-000043", "referenceNumber", "SUP-000042"), Instant.now());

        ChannelSendResult result = provider.send(duplicate);

        assertThat(result.success()).isTrue();
        verify(emailProvider).send(captor.capture());
        EmailMessage sent = captor.getValue();
        assertThat(sent.to()).isEqualTo("user@example.com");
        assertThat(sent.sender()).isEqualTo(EmailMessage.Sender.SUPPORT);
        assertThat(sent.subject()).isEqualTo("Your support request SUP-000043 is a duplicate");
        assertThat(sent.html()).contains("SUP-000043").contains("SUP-000042");
        // Not the ticket acknowledgement's dedicated builder.
        verify(emailProvider, never()).sendSupportTicketReceivedEmail(any(), any(), any());
    }

    /**
     * The message is operator-typed free text placed in a customer's inbox. It must arrive as text:
     * markup an admin pastes (or a compromised admin session injects) is escaped, never rendered.
     */
    @Test
    void send_rendersAnAdminsMessageAsTextNotMarkup() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        Notification hostile = Notification.create(UUID.randomUUID(), NotificationType.IMPORT_STATEMENT_RESOLVED,
                NotificationCategory.FINANCIAL, NotificationChannel.EMAIL, NotificationPriority.NORMAL,
                "K2:EMAIL", "Update on your statement",
                "Re-download it <a href=\"https://evil.example\">here</a><script>alert(1)</script>\nThanks",
                Instant.now());

        provider.send(hostile);

        verify(emailProvider).send(captor.capture());
        String html = captor.getValue().html();
        assertThat(html).doesNotContain("<script>").doesNotContain("<a href=\"https://evil.example\">");
        assertThat(html).contains("&lt;script&gt;alert(1)&lt;/script&gt;");
        assertThat(html).as("a newline the admin typed is kept as a line break").contains("<br>Thanks");
    }

    /** Every other DB-template type stays on the default (noreply@) sender -- PASSWORD_CHANGED is
     *  the one other type the enum declares today, even though nothing calls it live yet (the
     *  actual password-changed email is ResendEmailProvider's own hand-built send). */
    @Test
    void send_usesTheDefaultSenderForEveryOtherNotificationType() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification(NotificationType.PASSWORD_CHANGED));

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().sender()).isEqualTo(EmailMessage.Sender.DEFAULT);
    }

    /** V381: an email asking for a statement's password must never invite a reply ("Questions?
     *  Reply to this email."), or a customer may answer it with the password. Default sender, so the
     *  footer points at the support address instead, and the paragraphs keep their breaks. */
    @Test
    void passwordRequests_neverComeFromTheSupportAddress() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        for (NotificationType type : java.util.List.of(NotificationType.IMPORT_STATEMENT_PASSWORD_NEEDED,
                NotificationType.IMPORT_STATEMENT_PASSWORD_REMINDER, NotificationType.IMPORT_STATEMENT_PASSWORD_RESUMED,
                NotificationType.IMPORT_STATEMENT_CLOSED_NO_PASSWORD)) {
            provider.send(Notification.create(UUID.randomUUID(), type, NotificationCategory.FINANCIAL,
                    NotificationChannel.EMAIL, NotificationPriority.NORMAL, "K-" + type + ":EMAIL",
                    "Action needed on your statement", "First paragraph.\n\nSecond paragraph.",
                    Map.of("deadline", "22 Dec 2026, 3:15 pm IST"), Instant.now()));
        }

        verify(emailProvider, org.mockito.Mockito.times(4)).send(captor.capture());
        assertThat(captor.getAllValues()).allSatisfy(m -> {
            assertThat(m.sender()).isEqualTo(EmailMessage.Sender.DEFAULT);
            assertThat(m.html()).doesNotContain("Reply to this email");
            assertThat(m.text()).contains("First paragraph.\n\nSecond paragraph.");
            // A button in an email about a password is what a fake one would have.
            assertThat(m.html()).doesNotContain("bgcolor=\"#1F232B\"");
        });
    }

    /** Found live in testing: this used to send the notification's raw plain-text body with no
     *  styling at all -- "this one line is looking very bad". Both the branded HTML and the
     *  original plain sentence (a fallback for clients that strip HTML) must reach the message. */
    @Test
    void send_wrapsTheBodyInBrandedHtmlWhileKeepingThePlainTextFallback() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification());

        verify(emailProvider).send(captor.capture());
        EmailMessage sent = captor.getValue();
        assertThat(sent.html()).contains("Fynora").contains("We finished importing your statement.");
        assertThat(sent.text()).startsWith("Statement ready\n\nWe finished importing your statement.\n\n");
    }

    /**
     * End-to-end proof for the fix found in review: the branded email footer must show whatever
     * EmailProperties.getSupportFromAddress() actually resolves to, not a hardcoded literal that
     * could silently disagree with it. Uses PASSWORD_CHANGED (a DEFAULT-sender type) so the
     * footer takes the "name the address explicitly" branch rather than the "just reply" one.
     */
    @Test
    void send_pointsTheFooterAtWhateverAddressIsActuallyConfigured() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        EmailProperties emailProperties = new EmailProperties();
        emailProperties.setSupportFromAddress("reconfigured-support@example.test");
        provider = new EmailNotificationProvider(emailProvider, userRepository, emailProperties);
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification(NotificationType.PASSWORD_CHANGED));

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().html()).contains("reconfigured-support@example.test");
    }

    /** Referral emails go through the generic template path; as FINANCIAL they carry the opt-out line. */
    @Test
    void send_aFinancialTemplateEmailLinksToTheNotificationSettings() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);

        provider.send(notification(NotificationType.REFERRAL_GRANT_ACTIVATED));

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().html()).contains("/app/settings?tab=notifications");
        // Text-only mail clients show this part instead of the HTML.
        assertThat(captor.getValue().text()).contains("/app/settings?tab=notifications");
    }

    /** SECURITY cannot be switched off (the resolver forces it on), so its email must not offer to. */
    @Test
    void send_aSecurityTemplateEmailHasNoOptOutLine() {
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()));
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        ArgumentCaptor<EmailMessage> captor = ArgumentCaptor.forClass(EmailMessage.class);
        Notification security = Notification.create(UUID.randomUUID(), NotificationType.PASSWORD_CHANGED,
                NotificationCategory.SECURITY, NotificationChannel.EMAIL, NotificationPriority.NORMAL,
                "K3:EMAIL", "Password changed", "Your password was changed.", Instant.now());

        provider.send(security);

        verify(emailProvider).send(captor.capture());
        assertThat(captor.getValue().html()).doesNotContain("notification settings");
        assertThat(captor.getValue().text()).contains("Your password was changed.").doesNotContain("notification settings");
    }

    @Test
    void send_routesTheSignInAlerts_withTheirOwnParams_andSaysWhichSiteTheAccountUses() {
        User admin = activeUser();
        admin.setAccountScope(User.SCOPE_ADMIN);
        when(userRepository.findById(any())).thenReturn(Optional.of(activeUser()), Optional.of(admin));
        when(emailProvider.sendNewSignInEmail(any(), any(), any(), any(), any(), anyBoolean()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));
        when(emailProvider.sendSignInCodePausedEmail(any(), any(), any(), any(), anyBoolean()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id-1"));

        provider.send(notification(NotificationType.NEW_SIGN_IN,
                Map.of("device", "Mac", "browser", "Chrome", "ip", "203.0.113.4", "time", "t")));
        provider.send(notification(NotificationType.SIGN_IN_CODE_PAUSED,
                Map.of("count", "15", "ip", "203.0.113.4", "time", "t")));

        verify(emailProvider).sendNewSignInEmail("user@example.com", "Mac", "Chrome", "203.0.113.4", "t", false);
        verify(emailProvider).sendSignInCodePausedEmail("user@example.com", "15", "203.0.113.4", "t", true);
        verify(emailProvider, never()).send(any());
    }

    /** A type added later must name its kind by its own words, not fall through by accident. */
    @Test
    void everyType_hasAKind() {
        for (NotificationType type : NotificationType.values()) {
            assertThat(EmailNotificationProvider.kindOf(type)).as(type.name()).isNotNull();
        }
        assertThat(EmailNotificationProvider.kindOf(NotificationType.NEW_SIGN_IN))
                .isEqualTo(com.finora.service.EmailLayout.Kind.SECURITY);
        assertThat(EmailNotificationProvider.kindOf(NotificationType.STATEMENT_CORRECTED_BY_SUPPORT))
                .isEqualTo(com.finora.service.EmailLayout.Kind.STATEMENTS);
    }

    // --- People Part 17 PR 3: the monthly email, built when it is sent ---

    private Notification monthly() {
        return Notification.create(UUID.randomUUID(), NotificationType.PEOPLE_MONTHLY,
                NotificationCategory.PEOPLE, NotificationChannel.EMAIL,
                NotificationPriority.NORMAL, "PEOPLE_MONTHLY_x_2031-04:EMAIL", "Your month with people",
                "Your monthly summary of money with people is ready.", Map.of("month", "2031-04"), Instant.now());
    }

    private com.finora.people.PeopleMonthlyEmail monthlyEmail(User user) {
        com.finora.people.PeopleMonthlyEmail built = mock(com.finora.people.PeopleMonthlyEmail.class);
        provider.setPeopleMonthlyEmail(built);
        when(userRepository.findById(any())).thenReturn(Optional.of(user));
        return built;
    }

    @Test
    void peopleMonthlySendsTheBuiltEmail() {
        User user = activeUser();
        user.setEmailVerified(true);
        com.finora.people.PeopleMonthlyEmail built = monthlyEmail(user);
        EmailMessage message = EmailMessage.html("user@example.com", "Your month with people: April 2031", "<p>x</p>");
        when(built.build(any(), eq("user@example.com"), eq(java.time.YearMonth.of(2031, 4)))).thenReturn(Optional.of(message));
        when(emailProvider.send(message)).thenReturn(EmailResult.success(ProviderType.RESEND, "m-1"));

        ChannelSendResult result = provider.send(monthly());

        assertThat(result.success()).isTrue();
        verify(emailProvider).send(message);
    }

    @Test
    void unverifiedAtSendTimeIsRefused() {
        User user = activeUser();
        user.setEmailVerified(false);
        com.finora.people.PeopleMonthlyEmail built = monthlyEmail(user);

        ChannelSendResult result = provider.send(monthly());

        assertThat(result.success()).isFalse();
        assertThat(result.permanent()).isTrue();
        assertThat(result.detail()).doesNotContain("@");
        verify(built, never()).build(any(), any(), any());
        verify(emailProvider, never()).send(any(EmailMessage.class));
    }

    @Test
    void emptyAtSendTimeSendsNothing() {
        User user = activeUser();
        user.setEmailVerified(true);
        com.finora.people.PeopleMonthlyEmail built = monthlyEmail(user);
        when(built.build(any(), any(), any())).thenReturn(Optional.empty());

        ChannelSendResult result = provider.send(monthly());

        assertThat(result.success()).isFalse();
        assertThat(result.permanent()).isTrue();
        assertThat(result.detail()).isEqualTo("nothing to send");
        verify(emailProvider, never()).send(any(EmailMessage.class));
    }

    @Test
    void monthlyWithoutAReadableMonthIsPermanent() {
        User user = activeUser();
        user.setEmailVerified(true);
        com.finora.people.PeopleMonthlyEmail built = monthlyEmail(user);
        Notification broken = Notification.create(UUID.randomUUID(), NotificationType.PEOPLE_MONTHLY,
                NotificationCategory.PEOPLE, NotificationChannel.EMAIL, NotificationPriority.NORMAL,
                "PEOPLE_MONTHLY_y:EMAIL", "Your month with people", "Ready.", Map.of("month", "April"), Instant.now());

        ChannelSendResult result = provider.send(broken);

        assertThat(result.success()).isFalse();
        assertThat(result.permanent()).isTrue();
        verify(built, never()).build(any(), any(), any());
    }
}
