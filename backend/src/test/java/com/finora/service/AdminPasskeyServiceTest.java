package com.finora.service;

import com.finora.repository.AdminPasskeyRepository;
import com.finora.repository.UserRepository;
import com.yubico.webauthn.RelyingParty;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** The relying party the admin portal's address gives, and the user handle's round trip.
 *  The ceremonies themselves are proved end to end in {@code AdminPasskeyIT}. */
class AdminPasskeyServiceTest {

    private final AdminPasskeyCredentials credentials =
            new AdminPasskeyCredentials(mock(AdminPasskeyRepository.class), mock(UserRepository.class));

    @Test
    @DisplayName("The production address gives its host as the relying party and its origin as the only origin")
    void productionAddress() {
        RelyingParty rp = AdminPasskeyService.relyingPartyFor("https://Admin.Example.test/", credentials).orElseThrow();
        assertThat(rp.getIdentity().getId()).isEqualTo("admin.example.test");
        assertThat(rp.getOrigins()).isEqualTo(Set.of("https://admin.example.test"));
    }

    @Test
    @DisplayName("Local development on http://localhost keeps its port in the origin")
    void localhost() {
        RelyingParty rp = AdminPasskeyService.relyingPartyFor("http://localhost:5174", credentials).orElseThrow();
        assertThat(rp.getIdentity().getId()).isEqualTo("localhost");
        assertThat(rp.getOrigins()).isEqualTo(Set.of("http://localhost:5174"));
    }

    @Test
    @DisplayName("No address, a plain-http host other than localhost, or a non-URL turns passkeys off")
    void unusableAddresses() {
        assertThat(AdminPasskeyService.relyingPartyFor(null, credentials)).isEmpty();
        assertThat(AdminPasskeyService.relyingPartyFor("  ", credentials)).isEmpty();
        assertThat(AdminPasskeyService.relyingPartyFor("http://admin.example.test", credentials)).isEmpty();
        assertThat(AdminPasskeyService.relyingPartyFor("not a url", credentials)).isEmpty();
        assertThat(AdminPasskeyService.relyingPartyFor("admin.example.test", credentials)).isEmpty();
    }

    @Test
    @DisplayName("The user handle is the account id's 16 bytes and reads back to the same id")
    void userHandleRoundTrip() {
        UUID id = UUID.randomUUID();
        assertThat(AdminPasskeyCredentials.userHandleOf(id).size()).isEqualTo(16);
        assertThat(AdminPasskeyCredentials.userIdOf(AdminPasskeyCredentials.userHandleOf(id))).contains(id);
        assertThat(AdminPasskeyCredentials.userIdOf(new com.yubico.webauthn.data.ByteArray(new byte[8]))).isEqualTo(Optional.empty());
        assertThat(AdminPasskeyCredentials.userIdOf(null)).isEmpty();
    }

    @Test
    @DisplayName("An account at the passkey limit is refused before the password is even checked")
    void limitRefusedBeforeStepUp() {
        AdminPasskeyRepository passkeys = mock(AdminPasskeyRepository.class);
        UserRepository users = mock(UserRepository.class);
        AdminMfaService mfa = mock(AdminMfaService.class);
        com.finora.config.EmailProperties emailProperties = new com.finora.config.EmailProperties();
        emailProperties.setAdminAppBaseUrl("https://admin.example.test");
        AdminPasskeyService service = new AdminPasskeyService(passkeys,
                mock(com.finora.repository.PasskeyCeremonyRepository.class), users,
                new AdminPasskeyCredentials(passkeys, users), mfa, mock(AuditService.class),
                mock(EmailProvider.class), mock(com.finora.config.RequestMetadata.class), Runnable::run,
                new com.fasterxml.jackson.databind.ObjectMapper(), emailProperties);
        UUID id = UUID.randomUUID();
        com.finora.entity.User admin = new com.finora.entity.User();
        admin.setAccountScope(com.finora.entity.User.SCOPE_ADMIN);
        admin.setEmail("admin@example.test");
        org.mockito.Mockito.when(users.findById(id)).thenReturn(Optional.of(admin));
        org.mockito.Mockito.when(passkeys.countByUserId(id)).thenReturn((long) AdminPasskeyService.MAX_PASSKEYS_PER_ACCOUNT);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.startRegistration(id, "pw", "123456", id))
                .isInstanceOf(com.finora.exception.ApiException.class)
                .hasMessageContaining("already has 10 passkeys");
        org.mockito.Mockito.verifyNoInteractions(mfa);
    }

    @Test
    @DisplayName("A customer account cannot start adding a passkey")
    void customerRefused() {
        AdminPasskeyRepository passkeys = mock(AdminPasskeyRepository.class);
        UserRepository users = mock(UserRepository.class);
        AdminMfaService mfa = mock(AdminMfaService.class);
        com.finora.config.EmailProperties emailProperties = new com.finora.config.EmailProperties();
        emailProperties.setAdminAppBaseUrl("https://admin.example.test");
        AdminPasskeyService service = new AdminPasskeyService(passkeys,
                mock(com.finora.repository.PasskeyCeremonyRepository.class), users,
                new AdminPasskeyCredentials(passkeys, users), mfa, mock(AuditService.class),
                mock(EmailProvider.class), mock(com.finora.config.RequestMetadata.class), Runnable::run,
                new com.fasterxml.jackson.databind.ObjectMapper(), emailProperties);
        UUID id = UUID.randomUUID();
        com.finora.entity.User customer = new com.finora.entity.User();
        customer.setAccountScope(com.finora.entity.User.SCOPE_USER);
        org.mockito.Mockito.when(users.findById(id)).thenReturn(Optional.of(customer));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.startRegistration(id, "pw", null, id))
                .isInstanceOf(com.finora.exception.ApiException.class)
                .hasMessageContaining("admin accounts only");
        org.mockito.Mockito.verifyNoInteractions(mfa);
    }

    @Test
    @DisplayName("With no usable admin portal address, adding and signing in answer 503")
    void unavailableWithoutAddress() {
        AdminPasskeyRepository passkeys = mock(AdminPasskeyRepository.class);
        UserRepository users = mock(UserRepository.class);
        com.finora.config.EmailProperties emailProperties = new com.finora.config.EmailProperties();
        emailProperties.setAdminAppBaseUrl("http://admin.example.test");
        AdminPasskeyService service = new AdminPasskeyService(passkeys,
                mock(com.finora.repository.PasskeyCeremonyRepository.class), users,
                new AdminPasskeyCredentials(passkeys, users), mock(AdminMfaService.class), mock(AuditService.class),
                mock(EmailProvider.class), mock(com.finora.config.RequestMetadata.class), Runnable::run,
                new com.fasterxml.jackson.databind.ObjectMapper(), emailProperties);

        assertThat(service.isAvailable()).isFalse();
        org.assertj.core.api.Assertions.assertThatThrownBy(service::startSignIn)
                .isInstanceOfSatisfying(com.finora.exception.ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE));
    }
}
