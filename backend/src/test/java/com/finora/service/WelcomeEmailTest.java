package com.finora.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.finora.entity.User;
import com.finora.repository.UserRepository;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

/** {@link WelcomeEmailIT} covers when it goes and that it goes once; this, which thread sends it. */
class WelcomeEmailTest {

    /** The customer is waiting on the verify screen, and a slow provider can take 30 seconds to fail. */
    @Test
    void isHandedToTheEmailThread_notSentOnTheRequestThread() {
        UserRepository users = mock(UserRepository.class);
        EmailProvider emails = mock(EmailProvider.class);
        List<Runnable> handedOver = new ArrayList<>();
        User user = new User();
        ReflectionTestUtils.setField(user, "id", UUID.randomUUID());
        user.setEmail("new@example.test");
        user.setFullName("Asha Test");
        user.setAccountScope(User.SCOPE_USER);
        when(users.claimWelcome(any(), any())).thenReturn(1);
        when(emails.sendWelcomeEmail(any(), any())).thenReturn(EmailResult.success(ProviderType.RESEND, "id"));

        new WelcomeEmail(users, emails, mock(AuditService.class), handedOver::add).phoneVerified(user);

        verify(emails, never()).sendWelcomeEmail(any(), any());
        assertThat(handedOver).hasSize(1);
        handedOver.get(0).run();
        verify(emails).sendWelcomeEmail("new@example.test", "Asha Test");
    }
}
