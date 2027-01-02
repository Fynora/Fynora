package com.finora.service;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.finora.config.RequestMetadata;
import com.finora.entity.ClientPlatform;
import com.finora.entity.User;
import com.finora.support.ClientIdentity;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

class PasswordChangedNoticeTest {

    private final EmailProvider emailProvider = mock(EmailProvider.class);
    private final AuditService auditService = mock(AuditService.class);
    private final RequestMetadata requestMetadata = mock(RequestMetadata.class);
    private final ClientIdentity clientIdentity = mock(ClientIdentity.class);
    private final PasswordChangedNotice notice =
            new PasswordChangedNotice(emailProvider, auditService, new SignInLabels(requestMetadata, clientIdentity), Runnable::run);
    private final Instant at = Instant.parse("2026-12-09T10:15:00Z");
    private User user;

    @BeforeEach
    void setUp() {
        user = new User();
        ReflectionTestUtils.setField(user, "id", UUID.randomUUID());
        user.setEmail("owner@example.test");
        when(clientIdentity.platform()).thenReturn(ClientPlatform.WEB);
        when(requestMetadata.device()).thenReturn("Mac");
        when(requestMetadata.browser()).thenReturn("Chrome");
        when(emailProvider.sendPasswordChangedEmail(any(), any(), any(), any(), anyBoolean()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "id"));
    }

    @Test
    void saysWhenAndFromWhat_andRecordsThatItWasSent() {
        notice.send(user, at);

        verify(emailProvider).sendPasswordChangedEmail("owner@example.test", at, "Mac", "Chrome", false);
        verify(auditService).recordEvenOnRollback(eq(user.getId()), eq("EMAIL_SENT"), eq("User"), eq(user.getId()),
                argThat(m -> "password_changed".equals(m.get("type")) && Boolean.TRUE.equals(m.get("success"))));
    }

    @Test
    void namesThePhoneApp_andAnAdminAccount() {
        when(clientIdentity.platform()).thenReturn(ClientPlatform.MOBILE_IOS);
        user.setAccountScope(User.SCOPE_ADMIN);

        notice.send(user, at);

        verify(emailProvider).sendPasswordChangedEmail("owner@example.test", at, "iPhone", "Fynora app", true);
    }

    /** A slow email provider must not keep the person who changed the password waiting. */
    @Test
    void isHandedToTheEmailThread_notSentOnTheRequestThread() {
        List<Runnable> handedOver = new ArrayList<>();
        new PasswordChangedNotice(emailProvider, auditService, new SignInLabels(requestMetadata, clientIdentity),
                handedOver::add).send(user, at);

        verify(emailProvider, never()).sendPasswordChangedEmail(any(), any(), any(), any(), anyBoolean());
        handedOver.forEach(Runnable::run);
        verify(emailProvider).sendPasswordChangedEmail("owner@example.test", at, "Mac", "Chrome", false);
    }

    /** It must never report a change that then rolled back. */
    @Test
    void waitsForTheChangeToCommit() {
        TransactionSynchronizationManager.initSynchronization();
        try {
            notice.send(user, at);
            verify(emailProvider, never()).sendPasswordChangedEmail(any(), any(), any(), any(), anyBoolean());

            TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
            verify(emailProvider).sendPasswordChangedEmail(any(), any(), any(), any(), anyBoolean());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }
}
