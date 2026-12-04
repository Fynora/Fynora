package com.finora.imports;

import com.finora.config.EmailProperties;
import com.finora.entity.User;
import com.finora.repository.UserRepository;
import com.finora.service.EmailMessage;
import com.finora.service.EmailProvider;
import com.finora.service.EmailResult;
import com.finora.service.ProviderType;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class StuckCustomerAlertServiceTest {

    private static final Instant FIRST = Instant.parse("2026-12-03T10:00:00Z");

    private UserRepository userRepository;
    private EmailProvider emailProvider;
    private StuckCustomerAlertService service;

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        emailProvider = mock(EmailProvider.class);
        EmailProperties emailProperties = mock(EmailProperties.class);
        when(emailProperties.getAdminAppBaseUrl()).thenReturn("https://admin.example.com");
        when(emailProvider.send(any())).thenReturn(EmailResult.success(ProviderType.RESEND, "msg-1"));
        service = new StuckCustomerAlertService(userRepository, emailProvider, emailProperties);
    }

    private static User admin(String email) {
        User user = new User();
        user.setEmail(email);
        return user;
    }

    private static StuckCustomerService.Opened opened(String layout, boolean newAccount) {
        return new StuckCustomerService.Opened(3, FIRST, FIRST.plusSeconds(47), "IMPORT_007", layout, newAccount,
                List.of("SA-20261203-0001", "SA-20261203-0002", "SA-20261203-0003"));
    }

    @Test
    void emailsEveryImportTriagerOnce_withCountsReferencesAndLinks() {
        when(userRepository.findByPermissionNameAndAccountScope("IMPORT_TRIAGE_MANAGE", User.SCOPE_ADMIN))
                .thenReturn(List.of(admin("a@example.com"), admin("b@example.com")));

        service.alertCustomerStuck(opened("FP-1-ABCDEF12", true));

        ArgumentCaptor<EmailMessage> sent = ArgumentCaptor.forClass(EmailMessage.class);
        verify(emailProvider, times(2)).send(sent.capture());
        EmailMessage message = sent.getAllValues().get(0);
        assertThat(message.subject()).isEqualTo("Customer stuck on an upload — 3 failed reads of one file in 47 s");
        assertThat(message.html())
                .contains("tried the same file 3 times in 47 s")
                .contains("IMPORT_007")
                .contains("https://admin.example.com/import-trace?ref=SA-20261203-0001")
                .contains("https://admin.example.com/import-trace?ref=SA-20261203-0003")
                .contains("https://admin.example.com/layout-intelligence?layout=FP-1-ABCDEF12")
                .contains("https://admin.example.com/needs-a-decision")
                .contains("New account");
    }

    @Test
    void noLayoutAndAnOlderAccount_saySo() {
        when(userRepository.findByPermissionNameAndAccountScope("IMPORT_TRIAGE_MANAGE", User.SCOPE_ADMIN))
                .thenReturn(List.of(admin("a@example.com")));

        service.alertCustomerStuck(opened(null, false));

        ArgumentCaptor<EmailMessage> sent = ArgumentCaptor.forClass(EmailMessage.class);
        verify(emailProvider).send(sent.capture());
        assertThat(sent.getValue().html()).contains("none located").doesNotContain("New account")
                .doesNotContain("layout-intelligence");
    }

    @Test
    void noRecipients_sendsNothing() {
        when(userRepository.findByPermissionNameAndAccountScope("IMPORT_TRIAGE_MANAGE", User.SCOPE_ADMIN))
                .thenReturn(List.of());
        service.alertCustomerStuck(opened("FP-1-ABCDEF12", false));
        verify(emailProvider, never()).send(any());
    }

    @Test
    void oneRecipientFailing_doesNotStopTheOthers() {
        when(userRepository.findByPermissionNameAndAccountScope("IMPORT_TRIAGE_MANAGE", User.SCOPE_ADMIN))
                .thenReturn(List.of(admin("a@example.com"), admin("b@example.com")));
        when(emailProvider.send(any())).thenThrow(new RuntimeException("provider down"))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg-2"));
        service.alertCustomerStuck(opened("FP-1-ABCDEF12", false));
        verify(emailProvider, times(2)).send(any());
    }

    @Test
    void spanWords_secondsThenMinutes() {
        assertThat(StuckCustomerAlertService.spanWords(Duration.ZERO)).isEqualTo("0 s");
        assertThat(StuckCustomerAlertService.spanWords(Duration.ofSeconds(89))).isEqualTo("89 s");
        assertThat(StuckCustomerAlertService.spanWords(Duration.ofSeconds(90))).isEqualTo("2 min");
        assertThat(StuckCustomerAlertService.spanWords(Duration.ofMinutes(10))).isEqualTo("10 min");
        assertThat(StuckCustomerAlertService.spanWords(Duration.ofSeconds(-5))).isEqualTo("0 s");
    }
}
