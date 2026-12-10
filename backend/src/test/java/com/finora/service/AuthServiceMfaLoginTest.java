package com.finora.service;

import com.finora.config.EmailProperties;
import com.finora.dto.AuthDtos.AuthResponse;
import com.finora.dto.AuthDtos.LoginRequest;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.CategoryRepository;
import com.finora.repository.PasswordResetTokenRepository;
import com.finora.repository.UserRepository;
import com.finora.security.JwtService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/**
 * SEC-03 (docs/quality/bug-reports/2026-08-19-security-review-findings.md). login()'s MFA gate
 * and its completion via {@code completeMfaLogin} -- see {@code AdminMfaServiceTest} for the
 * challenge/TOTP verification logic itself, which is mocked here so this file stays about the
 * gate's own placement and behavior (which scope it applies to, when it fires relative to the
 * password check, and that a real session only begins once it's satisfied).
 */
class AuthServiceMfaLoginTest {

    private UserRepository userRepository;
    private AuthenticationManager authenticationManager;
    private RefreshTokenService refreshTokenService;
    private PlatformSettingsService platformSettingsService;
    private AuditService auditService;
    private com.finora.config.RequestMetadata requestMetadata;
    private AdminMfaService adminMfaService;
    private final JwtService jwtService = mock(JwtService.class);
    private AuthService authService;
    private final UUID userId = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        authenticationManager = mock(AuthenticationManager.class);
        when(authenticationManager.authenticate(any())).thenReturn(mock(Authentication.class));
        refreshTokenService = mock(RefreshTokenService.class);
        when(refreshTokenService.issue(any())).thenReturn(
                new RefreshTokenService.IssuedToken("test-refresh-token", Instant.now().plusSeconds(3600), UUID.randomUUID()));
        when(refreshTokenService.issue(any(), any())).thenReturn(
                new RefreshTokenService.IssuedToken("test-refresh-token", Instant.now().plusSeconds(3600), UUID.randomUUID()));
        platformSettingsService = mock(PlatformSettingsService.class);
        when(platformSettingsService.getEntity()).thenReturn(new com.finora.entity.PlatformSettings());
        auditService = mock(AuditService.class);
        adminMfaService = mock(AdminMfaService.class);
        requestMetadata = mock(com.finora.config.RequestMetadata.class);
        when(requestMetadata.addTo(any())).thenAnswer(inv -> inv.getArgument(0));
        // app.admin-mfa.enabled -- on here so every test below exercises the gate's own placement
        // and behavior exactly as it worked before that flag existed. See the "feature flag"
        // section for flag-off behavior, which overrides this to false per test.
        when(adminMfaService.isFeatureEnabled()).thenReturn(true);
        // FYN-17: the rule for who needs the code lives in AdminMfaService.secondStepFor (tested in
        // AdminMfaServiceTest); this file is about what sign-in does with its answer. A mock's null
        // would read as "no second step" by accident, so the default is said out loud.
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.NONE);
        when(jwtService.generateToken(any(), any(), any(), any())).thenReturn("test-access-token");

        authService = new AuthService(
                userRepository, mock(CategoryRepository.class), mock(PasswordResetTokenRepository.class),
                mock(com.finora.repository.AccountReactivationTokenRepository.class),
                mock(com.finora.repository.EmailVerificationTokenRepository.class),
                mock(PasswordEncoder.class), jwtService, authenticationManager,
                auditService, refreshTokenService, mock(EmailProvider.class),
                new EmailProperties(), mock(PhoneVerificationProvider.class), platformSettingsService,
                mock(PasswordHistoryService.class), new IdentityLookup(userRepository),
                requestMetadata,
                mock(com.finora.service.SubscriptionService.class),
                mock(com.finora.service.ReferralService.class),
                mock(com.finora.service.MerchantSeedService.class),
                Runnable::run,
                adminMfaService,
                mock(com.finora.repository.EmailLoginOtpRepository.class),
                mock(com.finora.service.SignupAttributionService.class),
                mock(com.finora.service.AccountRequestThrottle.class),
                mock(com.finora.service.TermsConsentService.class)
        );
    }

    private User adminUser() {
        User u = new User();
        ReflectionTestUtils.setField(u, "id", userId);
        u.setEmail("admin@example.com");
        u.setAccountScope(User.SCOPE_ADMIN);
        return u;
    }

    private User consumerUser() {
        User u = new User();
        ReflectionTestUtils.setField(u, "id", userId);
        u.setEmail("jane@example.com");
        return u; // accountScope defaults to SCOPE_USER
    }

    @Test
    void login_forAnAdminWithMfaEnabled_throwsMfaRequired_withAChallengeTokenInDetails_insteadOfIssuingTokens() {
        User admin = adminUser();
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("admin@example.com", "ADMIN")).thenReturn(Optional.of(admin));
        lenient().when(userRepository.findById(admin.getId())).thenReturn(Optional.of(admin));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.REQUIRED);
        when(adminMfaService.issueChallenge(userId)).thenReturn("raw-challenge-token");

        assertThatThrownBy(() -> authService.login(new LoginRequest("admin@example.com", "the-right-password", "ADMIN")))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_REQUIRED);
                    assertThat(e.getDetails()).containsEntry("mfaChallengeToken", "raw-challenge-token");
                    // The admin portal's message, unchanged.
                    assertThat(e.getMessage()).isEqualTo(ErrorCode.AUTH_MFA_REQUIRED.defaultMessage());
                });

        // No session actually began -- this is only the first factor.
        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    @Test
    void login_forAnAdminWithMfaNotEnabled_signsInNormally() {
        User admin = adminUser();
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("admin@example.com", "ADMIN")).thenReturn(Optional.of(admin));
        lenient().when(userRepository.findById(admin.getId())).thenReturn(Optional.of(admin));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.NONE);

        AuthResponse response = authService.login(new LoginRequest("admin@example.com", "the-right-password", "ADMIN"));

        assertThat(response.refreshToken()).isEqualTo("test-refresh-token");
        verify(adminMfaService, never()).issueChallenge(any());
        verify(auditService).record(eq(userId), eq("USER_LOGIN"), eq("User"), eq(userId), any());
    }

    @Test
    void login_forACustomerWithTwoStepOn_isAskedForTheCode_withTheUpdateTheAppMessage() {
        User consumer = consumerUser();
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("jane@example.com", "USER")).thenReturn(Optional.of(consumer));
        lenient().when(userRepository.findById(consumer.getId())).thenReturn(Optional.of(consumer));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.REQUIRED);
        when(adminMfaService.issueChallenge(userId)).thenReturn("raw-challenge-token");

        assertThatThrownBy(() -> authService.login(new LoginRequest("jane@example.com", "the-right-password", "USER")))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_REQUIRED);
                    assertThat(e.getDetails()).containsEntry("mfaChallengeToken", "raw-challenge-token");
                    // Apps released before FYN-17 show an unknown refusal's message as it is.
                    assertThat(e.getMessage()).isEqualTo(AuthService.CUSTOMER_SECOND_STEP_MESSAGE);
                });
        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    /** The password was right, so the wrong-password count is cleared before the challenge, and
     *  the attempt is not also taken back (that would push the count below zero). */
    @Test
    void login_withTwoStepOn_clearsTheWrongPasswordCountBeforeTheChallenge() {
        User consumer = consumerUser();
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("jane@example.com", "USER")).thenReturn(Optional.of(consumer));
        lenient().when(userRepository.findById(consumer.getId())).thenReturn(Optional.of(consumer));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.REQUIRED);
        when(adminMfaService.issueChallenge(userId)).thenReturn("raw-challenge-token");

        assertThatThrownBy(() -> authService.login(new LoginRequest("jane@example.com", "the-right-password", "USER")))
                .isInstanceOf(ApiException.class);

        org.mockito.InOrder order = inOrder(userRepository, adminMfaService);
        order.verify(userRepository).clearWrongPasswordLock(userId);
        order.verify(adminMfaService).issueChallenge(userId);
        verify(userRepository, never()).undoWrongPasswordAttempt(any());
        verify(userRepository, never()).undoWrongPasswordAttemptAndItsLock(any(), any());
    }

    /** A suspended account with two-step on is asked for the code first: the password alone does
     *  not earn the suspended screen's session, or the news that the account is suspended. */
    @Test
    void login_forASuspendedCustomerWithTwoStepOn_asksForTheCodeBeforeAnyStatusAnswer() {
        User consumer = consumerUser();
        consumer.setStatus(User.STATUS_SUSPENDED);
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("jane@example.com", "USER")).thenReturn(Optional.of(consumer));
        lenient().when(userRepository.findById(consumer.getId())).thenReturn(Optional.of(consumer));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.REQUIRED);
        when(adminMfaService.issueChallenge(userId)).thenReturn("raw-challenge-token");

        assertThatThrownBy(() -> authService.login(new LoginRequest("jane@example.com", "the-right-password", "USER")))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_REQUIRED));
        verify(refreshTokenService, never()).issue(any());
        verify(auditService, never()).record(any(), eq("SUSPENDED_ACCOUNT_SIGN_IN"), any(), any(), any());
    }

    /** With two-step off a suspended account's refusal takes this attempt's count back and leaves
     *  the rest: unchanged from before FYN-17. */
    @Test
    void login_forASuspendedAdminWithTwoStepOff_isRefused_andKeepsItsWrongPasswordCount() {
        User admin = adminUser();
        admin.setStatus(User.STATUS_SUSPENDED);
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("admin@example.com", "ADMIN")).thenReturn(Optional.of(admin));
        lenient().when(userRepository.findById(admin.getId())).thenReturn(Optional.of(admin));

        assertThatThrownBy(() -> authService.login(new LoginRequest("admin@example.com", "the-right-password", "ADMIN")))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_ACCOUNT_SUSPENDED));
        verify(userRepository, never()).clearWrongPasswordLock(any());
        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
    }

    @Test
    void login_whenTheEmergencySwitchSkipsTheCode_signsInAndRecordsTheSkip() {
        User consumer = consumerUser();
        when(userRepository.findByEmailIgnoreCaseAndAccountScope("jane@example.com", "USER")).thenReturn(Optional.of(consumer));
        lenient().when(userRepository.findById(consumer.getId())).thenReturn(Optional.of(consumer));
        when(adminMfaService.secondStepFor(any())).thenReturn(AdminMfaService.SecondStep.SKIPPED_BY_SWITCH);

        AuthResponse response = authService.login(new LoginRequest("jane@example.com", "the-right-password", "USER"));

        assertThat(response.refreshToken()).isEqualTo("test-refresh-token");
        verify(adminMfaService).recordSecondStepSkipped(any(User.class), eq("password"));
        verify(adminMfaService, never()).issueChallenge(any());
    }

    @Test
    void completeMfaLogin_onASuccessfulChallenge_issuesRealTokensAndRecordsUserLoginWithMfaFlag() {
        User admin = adminUser();
        when(adminMfaService.verifyChallenge("raw-challenge-token", "123456")).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(admin));

        AuthResponse response = authService.completeMfaLogin("raw-challenge-token", "123456");

        assertThat(response.refreshToken()).isEqualTo("test-refresh-token");
        assertThat(response.email()).isEqualTo("admin@example.com");
        verify(refreshTokenService).issue(userId, admin.getAccountScope());
        verify(auditService).record(eq(userId), eq("USER_LOGIN"), eq("User"), eq(userId),
                argThat(metadata -> Boolean.TRUE.equals(metadata.get("mfa"))));
    }

    /**
     * Bug fix: login() runs enforceAccountIsSignable() before ever minting an MFA challenge, but
     * that check happened on a DIFFERENT, earlier request -- an admin can take real wall-clock
     * time between receiving a TOTP challenge and entering the code, and
     * adminMfaService.verifyChallenge() only proves the code, never touches account status at all.
     * Without a re-check here, an admin suspended by someone else in that window still completed a
     * real sign-in on this call. Same "re-check at completion, not just at the start" property
     * reactivate() already has for its own two-step flow.
     */
    @Test
    void completeMfaLogin_onAnAccountSuspendedAfterTheChallengeWasIssued_isRejectedWithoutIssuingTokens() {
        User admin = adminUser();
        admin.setStatus(User.STATUS_SUSPENDED);
        when(adminMfaService.verifyChallenge("raw-challenge-token", "123456")).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(admin));

        assertThatThrownBy(() -> authService.completeMfaLogin("raw-challenge-token", "123456"))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("suspended");

        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    @Test
    void completeMfaLogin_forASuspendedCustomer_givesTheSuspendedScreensSessionOnlyAfterTheCode() {
        User consumer = consumerUser();
        consumer.setStatus(User.STATUS_SUSPENDED);
        when(adminMfaService.verifyChallenge("raw-challenge-token", "123456")).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(consumer));

        assertThatThrownBy(() -> authService.completeMfaLogin("raw-challenge-token", "123456"))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_ACCOUNT_SUSPENDED);
                    assertThat(e.getDetails()).containsEntry("suspendedAccessToken", "test-access-token");
                });
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    @Test
    void completeMfaLogin_propagatesAdminMfaServicesRejection_withoutIssuingAnyTokens() {
        when(adminMfaService.verifyChallenge("raw-challenge-token", "000000"))
                .thenThrow(new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE));

        assertThatThrownBy(() -> authService.completeMfaLogin("raw-challenge-token", "000000"))
                .isInstanceOf(ApiException.class);
        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    // --- feature flag (app.admin-mfa.enabled) ---
    //
    // Whether an admin is asked for the code with the flag off is AdminMfaService.secondStepFor's
    // rule (AdminMfaServiceTest). What is left here: a challenge an admin got before the flag was
    // turned off is refused, and customers' two-step does not depend on the admin flag at all.

    @Test
    void completeMfaLogin_forAnAdminsChallenge_whenTheAdminFlagIsOff_isRefusedAsNotAvailable() {
        when(adminMfaService.isFeatureEnabled()).thenReturn(false);
        when(adminMfaService.verifyChallenge("raw-challenge-token", "123456")).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(adminUser()));

        assertThatThrownBy(() -> authService.completeMfaLogin("raw-challenge-token", "123456"))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));

        verify(refreshTokenService, never()).issue(any());
        verify(refreshTokenService, never()).issue(any(), any());
        verify(auditService, never()).record(any(), eq("USER_LOGIN"), any(), any(), any());
    }

    @Test
    void completeMfaLogin_forACustomersChallenge_doesNotDependOnTheAdminFlag() {
        when(adminMfaService.isFeatureEnabled()).thenReturn(false);
        when(adminMfaService.verifyChallenge("raw-challenge-token", "123456")).thenReturn(userId);
        when(userRepository.findById(userId)).thenReturn(Optional.of(consumerUser()));

        AuthResponse response = authService.completeMfaLogin("raw-challenge-token", "123456");

        assertThat(response.refreshToken()).isEqualTo("test-refresh-token");
        verify(auditService).record(eq(userId), eq("USER_LOGIN"), eq("User"), eq(userId),
                argThat(metadata -> Boolean.TRUE.equals(metadata.get("mfa"))));
    }
}
