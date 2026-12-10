package com.finora.service;

import com.finora.dto.AdminMfaDtos.ConfirmResponse;
import com.finora.dto.AdminMfaDtos.EnrollResponse;
import com.finora.entity.AdminMfaChallenge;
import com.finora.entity.AdminMfaRecoveryCode;
import com.finora.entity.AdminTotpCredential;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.AdminMfaChallengeRepository;
import com.finora.repository.AdminMfaRecoveryCodeRepository;
import com.finora.repository.AdminTotpCredentialRepository;
import com.finora.repository.UserRepository;
import com.finora.security.crypto.EncryptedValue;
import com.finora.security.crypto.EncryptionService;
import com.finora.security.mfa.TotpGenerator;
import com.finora.util.TokenHasher;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** SEC-03 (docs/quality/bug-reports/2026-08-19-security-review-findings.md). */
class AdminMfaServiceTest {

    private AdminTotpCredentialRepository credentialRepository;
    private AdminMfaRecoveryCodeRepository recoveryCodeRepository;
    private AdminMfaChallengeRepository challengeRepository;
    private UserRepository userRepository;
    private EncryptionService encryptionService;
    private GoogleReauthVerifier googleReauthVerifier;
    private AuditService auditService;
    private EmailProvider emailProvider;
    private com.finora.config.RequestMetadata requestMetadata;
    private AdminMfaService service;
    private final RefreshTokenService refreshTokenService = mock(RefreshTokenService.class);
    private final PhoneVerificationProvider phoneVerificationProvider = mock(PhoneVerificationProvider.class);
    private static final String PHONE = "+910000000001";
    private static final String PHONE_TOKEN = "phone-proof";
    private final UUID userId = UUID.randomUUID();
    private static final String SECRET = TotpGenerator.generateSecret();
    private static final EncryptedValue ENCRYPTED = new EncryptedValue("key-1", "ciphertext");

    @BeforeEach
    void setUp() {
        credentialRepository = mock(AdminTotpCredentialRepository.class);
        recoveryCodeRepository = mock(AdminMfaRecoveryCodeRepository.class);
        challengeRepository = mock(AdminMfaChallengeRepository.class);
        userRepository = mock(UserRepository.class);
        encryptionService = mock(EncryptionService.class);
        googleReauthVerifier = mock(GoogleReauthVerifier.class);
        auditService = mock(AuditService.class);
        emailProvider = mock(EmailProvider.class);
        requestMetadata = mock(com.finora.config.RequestMetadata.class);
        when(emailProvider.sendTwoStepPausedEmail(any(), any(), any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg-1"));
        service = new AdminMfaService(credentialRepository, recoveryCodeRepository, challengeRepository,
                userRepository, encryptionService, googleReauthVerifier, auditService,
                emailProvider, requestMetadata, Runnable::run, refreshTokenService, phoneVerificationProvider);
        // FYN-17: code checks read through the locked lookups. Routed to the plain stubs each test
        // already sets, so a test states its credential and challenge once.
        when(credentialRepository.findByUserIdForUpdate(any()))
                .thenAnswer(inv -> credentialRepository.findByUserId(inv.getArgument(0)));
        when(challengeRepository.findUserIdByTokenHash(any()))
                .thenAnswer(inv -> challengeRepository.findByTokenHashForUpdate(inv.getArgument(0))
                        .map(c -> c.getUserId()));
        when(challengeRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
        // @Value never runs outside a Spring context -- every test in this file exercises the
        // underlying MFA logic itself, so the feature flag is on here. See the "feature flag"
        // section below for flag-off behavior, which sets this back to false per test.
        ReflectionTestUtils.setField(service, "featureEnabled", true);

        when(encryptionService.encrypt(any())).thenReturn(ENCRYPTED);
        when(encryptionService.decrypt(any())).thenReturn(SECRET);
        when(credentialRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(recoveryCodeRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(challengeRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        // A bare mock answers 0, which claimStep reads as "someone else already took this step".
        // Tests that mean to lose the race say so explicitly.
        when(credentialRepository.claimStep(any(), anyLong())).thenReturn(1);

        User user = new User();
        ReflectionTestUtils.setField(user, "id", userId);
        user.setEmail("admin@example.com");
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
    }

    // --- isEnabled ---

    @Test
    void isEnabled_falseWhenNoCredentialRowExists() {
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.empty());
        assertThat(service.isEnabled(userId)).isFalse();
    }

    @Test
    void isEnabled_falseForAPendingUnconfirmedEnrollment() {
        AdminTotpCredential credential = new AdminTotpCredential();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(credential));
        assertThat(service.isEnabled(userId)).isFalse(); // enabled defaults to false
    }

    // --- beginEnrollment ---

    @Test
    void beginEnrollment_storesAnEncryptedSecret_andReturnsTheProvisioningUri() {
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.empty());

        EnrollResponse response = service.beginEnrollment(userId);

        assertThat(response.provisioningUri()).startsWith("otpauth://totp/Fynora%20Admin:admin%40example.com");
        assertThat(response.provisioningUri()).contains("secret=" + response.secret());
        ArgumentCaptor<AdminTotpCredential> captor = ArgumentCaptor.forClass(AdminTotpCredential.class);
        verify(credentialRepository).save(captor.capture());
        assertThat(captor.getValue().isEnabled()).isFalse();
    }

    @Test
    void beginEnrollment_refusesToRestartWhileAlreadyEnabled() {
        AdminTotpCredential existing = new AdminTotpCredential();
        existing.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.beginEnrollment(userId))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("already enabled");
        verify(credentialRepository, never()).delete(any());
    }

    @Test
    void beginEnrollment_replacesAnAbandonedUnconfirmedAttempt() {
        AdminTotpCredential existing = new AdminTotpCredential(); // enabled defaults false
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(existing));

        service.beginEnrollment(userId);

        verify(credentialRepository).delete(existing);
        verify(credentialRepository).save(any());
    }

    // --- confirm ---

    @Test
    void confirm_withACorrectCode_enablesAndReturnsTenRecoveryCodes() {
        AdminTotpCredential pending = new AdminTotpCredential();
        pending.storeSecret(ENCRYPTED);
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(pending));

        String code = TotpGenerator.currentCode(SECRET);
        ConfirmResponse response = service.confirm(userId, code, userId);

        assertThat(pending.isEnabled()).isTrue();
        assertThat(response.recoveryCodes()).hasSize(10);
        assertThat(response.recoveryCodes()).allMatch(c -> c.matches("[0-9A-F]{5}-[0-9A-F]{5}"));
        assertThat(response.recoveryCodes()).doesNotHaveDuplicates();
        verify(recoveryCodeRepository, times(10)).save(any());
        verify(auditService).record(eq(userId), eq("ADMIN_MFA_ENABLED"), eq("User"), eq(userId), any());
    }

    @Test
    void confirm_withAWrongCode_throwsAndLeavesTheCredentialUnconfirmed() {
        AdminTotpCredential pending = new AdminTotpCredential();
        pending.storeSecret(ENCRYPTED);
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(pending));

        assertThatThrownBy(() -> service.confirm(userId, "000000", userId))
                .isInstanceOf(ApiException.class);
        assertThat(pending.isEnabled()).isFalse();
        verify(recoveryCodeRepository, never()).save(any());
    }

    @Test
    void confirm_withNoPendingEnrollment_throws() {
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.confirm(userId, "123456", userId))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Start enrollment");
    }

    @Test
    void confirm_whenAlreadyEnabled_treatsItAsNoPendingEnrollment() {
        AdminTotpCredential already = new AdminTotpCredential();
        already.storeSecret(ENCRYPTED);
        already.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(already));

        assertThatThrownBy(() -> service.confirm(userId, "123456", userId))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Start enrollment");
    }

    // --- disable ---

    @Test
    void disable_withAVerifiedCredential_andNoEnabledMfa_deletesEverything() {
        // No AdminTotpCredential row is stubbed at all (findByUserId returns Optional.empty()
        // by Mockito's default), so there's nothing for a second-factor code to guard -- disable
        // should not demand one.
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);

        service.disable(userId, "correct-password", null, null, null, userId);

        verify(credentialRepository).deleteByUserId(userId);
        verify(recoveryCodeRepository).deleteByUserId(userId);
        verify(challengeRepository).deleteByUserId(userId);
        verify(auditService).record(eq(userId), eq("ADMIN_MFA_DISABLED"), eq("User"), eq(userId), any());
    }

    @Test
    void disable_withAnUnverifiedCredential_throwsAndDeletesNothing() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(false);

        assertThatThrownBy(() -> service.disable(userId, "wrong-password", null, null, null, userId))
                .isInstanceOf(ApiException.class);
        verify(credentialRepository, never()).deleteByUserId(any());
        verify(recoveryCodeRepository, never()).deleteByUserId(any());
    }

    @Test
    void disable_withMfaEnabled_andACorrectTotpCode_deletesEverything() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));

        service.disable(userId, "correct-password", null, null, TotpGenerator.currentCode(SECRET), userId);

        verify(credentialRepository).deleteByUserId(userId);
        verify(recoveryCodeRepository).deleteByUserId(userId);
    }

    @Test
    void disable_withMfaEnabled_andAValidUnusedRecoveryCode_deletesEverything() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));
        when(recoveryCodeRepository.consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any()))
                .thenReturn(1);

        service.disable(userId, "correct-password", null, null, "ABCDE-12345", userId);

        verify(credentialRepository).deleteByUserId(userId);
        verify(recoveryCodeRepository).consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any());
    }

    @Test
    void disable_withMfaEnabled_andAWrongCode_throwsAndDeletesNothing() {
        // Password/Google re-auth alone must not be enough once MFA is enabled -- a stolen live
        // session plus the account password should not be sufficient to strip the second factor.
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));
        when(recoveryCodeRepository.consumeUnused(any(), any(), any())).thenReturn(0);

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null, "000000", userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(credentialRepository, never()).deleteByUserId(any());
        verify(recoveryCodeRepository, never()).deleteByUserId(any());
    }

    // --- issueChallenge / verifyChallenge ---

    @Test
    void issueChallenge_storesOnlyTheHash_andReturnsTheRawToken() {
        String raw = service.issueChallenge(userId);

        ArgumentCaptor<AdminMfaChallenge> captor = ArgumentCaptor.forClass(AdminMfaChallenge.class);
        verify(challengeRepository).save(captor.capture());
        assertThat(captor.getValue().getTokenHash()).isEqualTo(TokenHasher.sha256(raw));
        assertThat(captor.getValue().getTokenHash()).isNotEqualTo(raw);
        assertThat(captor.getValue().getExpiresAt()).isAfter(Instant.now());
    }

    private AdminMfaChallenge liveChallenge(String rawToken) {
        AdminMfaChallenge challenge = new AdminMfaChallenge();
        challenge.setUserId(userId);
        challenge.setTokenHash(TokenHasher.sha256(rawToken));
        challenge.setExpiresAt(Instant.now().plusSeconds(300));
        return challenge;
    }

    @Test
    void verifyChallenge_withACorrectTotpCode_succeedsAndConsumesTheChallenge() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));

        String code = TotpGenerator.currentCode(SECRET);
        UUID resolved = service.verifyChallenge("raw-challenge-token", code);

        assertThat(resolved).isEqualTo(userId);
        assertThat(challenge.getUsedAt()).isNotNull();
    }

    @Test
    void verifyChallenge_withAValidUnusedRecoveryCode_succeeds() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));

        when(recoveryCodeRepository.consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any()))
                .thenReturn(1);

        // Wrong TOTP guess first (proves the fallback actually runs, not just the happy path).
        UUID resolved = service.verifyChallenge("raw-challenge-token", "abcde-12345"); // lowercase, as a user might type it

        assertThat(resolved).isEqualTo(userId);
        verify(recoveryCodeRepository).consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any());
        verify(auditService).record(eq(userId), eq("ADMIN_MFA_RECOVERY_CODE_USED"), eq("User"), eq(userId), any());
    }

    @Test
    void verifyChallenge_withAnExpiredChallenge_throws() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        challenge.setExpiresAt(Instant.now().minusSeconds(1));
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "123456"))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void verifyChallenge_withAnAlreadyUsedChallenge_throws() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        challenge.markUsed();
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "123456"))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void verifyChallenge_withAnUnknownToken_throws() {
        when(challengeRepository.findByTokenHashForUpdate(any())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.verifyChallenge("never-issued", "123456"))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void verifyChallenge_withAWrongCodeAndNoMatchingRecoveryCode_throwsWithoutConsumingTheChallenge() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));
        when(recoveryCodeRepository.consumeUnused(any(), any(), any())).thenReturn(0);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .isInstanceOf(ApiException.class);
        assertThat(challenge.getUsedAt()).isNull();
    }

    // --- single-use TOTP codes (RFC 6238 section 5.2) ---

    private AdminTotpCredential enabledCredentialThatLastAccepted(Long step) {
        AdminTotpCredential credential = new AdminTotpCredential();
        credential.storeSecret(ENCRYPTED);
        credential.markEnabled();
        ReflectionTestUtils.setField(credential, "lastUsedStep", step);
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(credential));
        return credential;
    }

    private AdminMfaChallenge stubLiveChallenge() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));
        return challenge;
    }

    @Test
    void verifyChallenge_recordsTheStepTheCodeWasAcceptedFor() {
        stubLiveChallenge();
        enabledCredentialThatLastAccepted(null);
        Instant at = Instant.now();

        service.verifyChallenge("raw-challenge-token", TotpGenerator.codeAt(SECRET, at));

        verify(credentialRepository).claimStep(userId, TotpGenerator.stepAt(at));
    }

    @Test
    void verifyChallenge_rejectsACorrectCodeForAStepThatWasAlreadyAccepted() {
        AdminMfaChallenge challenge = stubLiveChallenge();
        Instant at = Instant.now();
        enabledCredentialThatLastAccepted(TotpGenerator.stepAt(at)); // this step's code was already used

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", TotpGenerator.codeAt(SECRET, at)))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        assertThat(challenge.getUsedAt()).isNull();
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void verifyChallenge_rejectsAnEarlierStepOnceALaterOneWasAccepted() {
        // The window allows one step of drift either side, so a code from BEFORE the last accepted
        // one is still "valid" to the clock. It must not be accepted: only a strictly later step is.
        stubLiveChallenge();
        Instant at = Instant.now();
        enabledCredentialThatLastAccepted(TotpGenerator.stepAt(at) + 1);
        String earlier = TotpGenerator.codeAt(SECRET, at);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", earlier))
                .isInstanceOf(ApiException.class);
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void verifyChallenge_acceptsTheNextStepAfterOneWasUsed() {
        stubLiveChallenge();
        Instant at = Instant.now();
        enabledCredentialThatLastAccepted(TotpGenerator.stepAt(at));
        Instant next = at.plusSeconds(30);

        UUID resolved = service.verifyChallenge("raw-challenge-token", TotpGenerator.codeAt(SECRET, next));

        assertThat(resolved).isEqualTo(userId);
        verify(credentialRepository).claimStep(userId, TotpGenerator.stepAt(next));
    }

    @Test
    void verifyChallenge_rejectsACorrectCodeThatLostTheRaceToAnIdenticalOne() {
        // Both requests read lastUsedStep = null and both matched; the conditional UPDATE lets only
        // one through. The loser sees 0 rows and must be refused even though its own read looked fine.
        AdminMfaChallenge challenge = stubLiveChallenge();
        enabledCredentialThatLastAccepted(null);
        when(credentialRepository.claimStep(any(), anyLong())).thenReturn(0);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", TotpGenerator.currentCode(SECRET)))
                .isInstanceOf(ApiException.class);
        assertThat(challenge.getUsedAt()).isNull();
    }

    @Test
    void verifyChallenge_aWrongCodeDoesNotUseUpAStep() {
        stubLiveChallenge();
        enabledCredentialThatLastAccepted(null);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .isInstanceOf(ApiException.class);
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void verifyChallenge_aRecoveryCodeDoesNotUseUpATotpStep() {
        stubLiveChallenge();
        enabledCredentialThatLastAccepted(null);
        when(recoveryCodeRepository.consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any()))
                .thenReturn(1);

        service.verifyChallenge("raw-challenge-token", "ABCDE-12345");

        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void confirm_countsTheEnrolmentCodeAsUsed_soItCannotOpenTheNextLogin() {
        AdminTotpCredential pending = new AdminTotpCredential();
        pending.storeSecret(ENCRYPTED);
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(pending));
        Instant at = Instant.now();

        service.confirm(userId, TotpGenerator.codeAt(SECRET, at), userId);

        verify(credentialRepository).claimStep(userId, TotpGenerator.stepAt(at));
    }

    @Test
    void confirm_whenTheCodeLostTheRace_doesNotEnableOrMintRecoveryCodes() {
        AdminTotpCredential pending = new AdminTotpCredential();
        pending.storeSecret(ENCRYPTED);
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(pending));
        when(credentialRepository.claimStep(any(), anyLong())).thenReturn(0);

        assertThatThrownBy(() -> service.confirm(userId, TotpGenerator.currentCode(SECRET), userId))
                .isInstanceOf(ApiException.class);
        assertThat(pending.isEnabled()).isFalse();
        verify(recoveryCodeRepository, never()).save(any());
    }

    @Test
    void disable_rejectsAReplayedCode_andLeavesMfaInPlace() {
        // Stripping MFA is the highest-value thing to do with a captured code, so it is held to the
        // same single-use rule as signing in.
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        Instant at = Instant.now();
        enabledCredentialThatLastAccepted(TotpGenerator.stepAt(at));

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null,
                TotpGenerator.codeAt(SECRET, at), userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    // --- feature flag (app.admin-mfa.enabled) ---
    //
    // Sid's decision: keep this off until the admin portal has an MFA UI (enrollment,
    // verification, recovery) -- calling enroll/confirm directly today would require MFA on the
    // next login with no way to complete it through the web app. Every entry point below must
    // refuse outright, not just decline to change state, so a direct caller gets an unambiguous
    // "not available" rather than a status page that quietly looks usable.

    @Test
    void isFeatureEnabled_reflectsTheFlag() {
        assertThat(service.isFeatureEnabled()).isTrue(); // set true in setUp() for this file's other tests

        ReflectionTestUtils.setField(service, "featureEnabled", false);
        assertThat(service.isFeatureEnabled()).isFalse();
    }

    @Test
    void isEnabled_whenFeatureDisabled_throwsNotAvailable_insteadOfCheckingTheCredentialTable() {
        ReflectionTestUtils.setField(service, "featureEnabled", false);

        assertThatThrownBy(() -> service.isEnabled(userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));
        verifyNoInteractions(credentialRepository);
    }

    @Test
    void beginEnrollment_whenFeatureDisabled_throwsNotAvailable_andStartsNothing() {
        ReflectionTestUtils.setField(service, "featureEnabled", false);

        assertThatThrownBy(() -> service.beginEnrollment(userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));
        verify(credentialRepository, never()).save(any());
    }

    @Test
    void confirm_whenFeatureDisabled_throwsNotAvailable_andEnablesNothing() {
        ReflectionTestUtils.setField(service, "featureEnabled", false);

        assertThatThrownBy(() -> service.confirm(userId, "123456", userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));
        verifyNoInteractions(credentialRepository);
    }

    @Test
    void disable_whenFeatureDisabled_throwsNotAvailable_andDeletesNothing() {
        ReflectionTestUtils.setField(service, "featureEnabled", false);

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null, null, userId))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));
        verify(credentialRepository, never()).deleteByUserId(any());
        verify(recoveryCodeRepository, never()).deleteByUserId(any());
        verifyNoInteractions(googleReauthVerifier);
    }

    // --- enforcement (CASA 3.3.1) ---

    @Test
    void isEnforced_falseByDefault() {
        assertThat(service.isEnforced()).isFalse();
    }

    @Test
    void isEnforced_trueOnlyWhenTheFeatureAndTheEnforcementFlagAreBothOn() {
        ReflectionTestUtils.setField(service, "enforced", true);
        assertThat(service.isEnforced()).isTrue();

        // Enforcing a feature whose endpoints answer "not available" would lock every admin out
        // with no way to comply, so the feature flag has to win.
        ReflectionTestUtils.setField(service, "featureEnabled", false);
        assertThat(service.isEnforced()).isFalse();
    }

    @Test
    void isEnrolled_asksOnlyForAFinishedEnrolment() {
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);

        assertThat(service.isEnrolled(userId)).isTrue();
        assertThat(service.isEnrolled(UUID.randomUUID())).isFalse();
    }

    @Test
    void isEnrolled_doesNotThrowWhenTheFeatureIsOff() {
        // The enforcement filter must never throw from inside the filter chain; isEnabled() does
        // throw when the feature is off, which is why the filter uses this method instead.
        ReflectionTestUtils.setField(service, "featureEnabled", false);

        assertThat(service.isEnrolled(userId)).isFalse();
    }

    // --- challenge attempt cap (V225) ---

    private AdminMfaChallenge liveChallengeWithEnabledCredential() {
        AdminMfaChallenge challenge = liveChallenge("raw-challenge-token");
        when(challengeRepository.findByTokenHashForUpdate(TokenHasher.sha256("raw-challenge-token")))
                .thenReturn(Optional.of(challenge));
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));
        return challenge;
    }

    @Test
    void verifyChallenge_withAWrongCode_countsTheAttemptAgainstTheChallenge_andKeepsItLive() {
        AdminMfaChallenge challenge = liveChallengeWithEnabledCredential();

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .isInstanceOf(ApiException.class);

        assertThat(challenge.getAttemptCount()).isEqualTo(1);
        assertThat(challenge.getUsedAt()).as("one miss must not burn the challenge").isNull();
        verify(challengeRepository).saveAndFlush(challenge);
    }

    @Test
    void verifyChallenge_consumesTheChallengeAtTheAttemptCap_soACorrectCodeAfterwardsIsRefused() {
        AdminMfaChallenge challenge = liveChallengeWithEnabledCredential();

        for (int i = 0; i < AdminMfaService.CHALLENGE_MAX_ATTEMPTS; i++) {
            assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                    .isInstanceOf(ApiException.class);
        }

        assertThat(challenge.getAttemptCount()).isEqualTo(AdminMfaService.CHALLENGE_MAX_ATTEMPTS);
        assertThat(challenge.getUsedAt()).as("the cap must consume the challenge").isNotNull();
        verify(auditService).record(eq(userId), eq("ADMIN_MFA_CHALLENGE_EXHAUSTED"), eq("User"), eq(userId), any());

        // The right code no longer helps: the guesser needs a fresh challenge, which means the
        // password again.
        String code = TotpGenerator.currentCode(SECRET);
        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", code))
                .isInstanceOf(ApiException.class);
    }

    @Test
    void verifyChallenge_aCorrectCodeBeforeTheCap_stillSucceeds() {
        AdminMfaChallenge challenge = liveChallengeWithEnabledCredential();

        for (int i = 0; i < AdminMfaService.CHALLENGE_MAX_ATTEMPTS - 1; i++) {
            assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                    .isInstanceOf(ApiException.class);
        }

        UUID resolved = service.verifyChallenge("raw-challenge-token", TotpGenerator.currentCode(SECRET));

        assertThat(resolved).isEqualTo(userId);
        assertThat(challenge.getUsedAt()).isNotNull();
    }

    // --- per-account pause (FYN-17) ---

    private AdminTotpCredential enabledCredentialForChallenge() {
        AdminTotpCredential enabled = new AdminTotpCredential();
        enabled.storeSecret(ENCRYPTED);
        enabled.markEnabled();
        when(credentialRepository.findByUserId(userId)).thenReturn(Optional.of(enabled));
        return enabled;
    }

    private static ErrorCode codeOf(Throwable t) {
        return ((ApiException) t).getCode();
    }

    @Test
    void verifyChallenge_theTenthWrongCodeOnTheAccount_pausesTwoStep_andEmailsTheOwnerOnce() {
        AdminMfaChallenge challenge = stubLiveChallenge();
        userRepository.findById(userId).orElseThrow().setEmailVerified(true);
        AdminTotpCredential credential = enabledCredentialForChallenge();
        // Nine earlier misses on this account's other challenges, plus the one this call records.
        when(challengeRepository.countFailedAttemptsSince(eq(userId), any()))
                .thenReturn((long) AdminMfaService.ACCOUNT_MAX_FAILURES);
        when(requestMetadata.device()).thenReturn("Chrome on Mac");
        when(requestMetadata.ip()).thenReturn("203.0.113.9");
        Instant before = Instant.now();

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));

        assertThat(credential.getPausedUntil())
                .isAfterOrEqualTo(before.plus(AdminMfaService.PAUSE_FOR))
                .isBeforeOrEqualTo(Instant.now().plus(AdminMfaService.PAUSE_FOR));
        assertThat(challenge.getUsedAt()).as("the challenge that tipped it is spent").isNotNull();
        verify(credentialRepository).save(credential);
        verify(auditService).record(eq(userId), eq("MFA_PAUSED"), eq("User"), eq(userId), any());
        verify(emailProvider, times(1)).sendTwoStepPausedEmail(eq("admin@example.com"), any(),
                eq(credential.getPausedUntil()), eq("Chrome on Mac"), eq("203.0.113.9"));
    }

    @Test
    void verifyChallenge_ninthWrongCode_isAnOrdinaryMiss() {
        stubLiveChallenge();
        AdminTotpCredential credential = enabledCredentialForChallenge();
        when(challengeRepository.countFailedAttemptsSince(eq(userId), any()))
                .thenReturn((long) AdminMfaService.ACCOUNT_MAX_FAILURES - 1);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));

        assertThat(credential.getPausedUntil()).isNull();
        verify(emailProvider, never()).sendTwoStepPausedEmail(any(), any(), any(), any(), any());
    }

    @Test
    void verifyChallenge_whilePaused_refusesEvenTheRightCode_withoutCountingIt() {
        AdminMfaChallenge challenge = stubLiveChallenge();
        AdminTotpCredential credential = enabledCredentialForChallenge();
        credential.pauseUntil(Instant.now().plusSeconds(600));
        ReflectionTestUtils.setField(challenge, "createdAt", Instant.now());

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", TotpGenerator.currentCode(SECRET)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));

        assertThat(challenge.getAttemptCount()).isZero();
        assertThat(challenge.getUsedAt()).isNull();
        verify(credentialRepository, never()).claimStep(any(), anyLong());
        verify(recoveryCodeRepository, never()).consumeUnused(any(), any(), any());
        verify(emailProvider, never()).sendTwoStepPausedEmail(any(), any(), any(), any(), any());
    }

    @Test
    void verifyChallenge_aChallengeIssuedBeforeThePauseEnded_staysDeadAfterIt() {
        AdminMfaChallenge challenge = stubLiveChallenge();
        AdminTotpCredential credential = enabledCredentialForChallenge();
        credential.pauseUntil(Instant.now().minusSeconds(5));
        ReflectionTestUtils.setField(challenge, "createdAt", Instant.now().minusSeconds(60));

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", TotpGenerator.currentCode(SECRET)))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void verifyChallenge_afterThePause_countsOnlyFailuresSinceItEnded_andAcceptsTheRightCode() {
        AdminMfaChallenge challenge = stubLiveChallenge();
        AdminTotpCredential credential = enabledCredentialForChallenge();
        Instant pauseEnded = Instant.now().minusSeconds(120);
        credential.pauseUntil(pauseEnded);
        ReflectionTestUtils.setField(challenge, "createdAt", Instant.now().minusSeconds(30));

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(challengeRepository).countFailedAttemptsSince(userId, pauseEnded);

        assertThat(service.verifyChallenge("raw-challenge-token", TotpGenerator.currentCode(SECRET))).isEqualTo(userId);
    }

    @Test
    void verifyChallenge_withNoPauseEver_countsTheLastHour() {
        stubLiveChallenge();
        enabledCredentialForChallenge();
        Instant before = Instant.now();

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .isInstanceOf(ApiException.class);

        org.mockito.ArgumentCaptor<Instant> from = org.mockito.ArgumentCaptor.forClass(Instant.class);
        verify(challengeRepository).countFailedAttemptsSince(eq(userId), from.capture());
        assertThat(from.getValue())
                .isAfterOrEqualTo(before.minus(AdminMfaService.ACCOUNT_FAILURE_WINDOW))
                .isBeforeOrEqualTo(Instant.now().minus(AdminMfaService.ACCOUNT_FAILURE_WINDOW));
    }

    @Test
    void verifyChallenge_pause_sendsNoEmailToAnUnverifiedAddress_butStillPauses() {
        stubLiveChallenge();
        AdminTotpCredential credential = enabledCredentialForChallenge();
        when(challengeRepository.countFailedAttemptsSince(eq(userId), any()))
                .thenReturn((long) AdminMfaService.ACCOUNT_MAX_FAILURES);

        assertThatThrownBy(() -> service.verifyChallenge("raw-challenge-token", "000000"))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));

        assertThat(credential.getPausedUntil()).isNotNull();
        verify(emailProvider, never()).sendTwoStepPausedEmail(any(), any(), any(), any(), any());
    }

    // --- disable shares the per-account count (FYN-17) ---

    @Test
    void disable_withAWrongCode_recordsASpentChallengeCarryingOneAttempt() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential credential = enabledCredentialForChallenge();
        when(challengeRepository.countFailedAttemptsSince(eq(userId), any())).thenReturn(1L);

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null, "000000", userId))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));

        ArgumentCaptor<AdminMfaChallenge> saved = ArgumentCaptor.forClass(AdminMfaChallenge.class);
        verify(challengeRepository).saveAndFlush(saved.capture());
        assertThat(saved.getValue().getUserId()).isEqualTo(userId);
        assertThat(saved.getValue().getAttemptCount()).isEqualTo(1);
        assertThat(saved.getValue().getUsedAt()).as("can never complete a sign-in").isNotNull();
        assertThat(credential.getPausedUntil()).isNull();
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    @Test
    void disable_theTenthWrongCodeOnTheAccount_pauses() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential credential = enabledCredentialForChallenge();
        when(challengeRepository.countFailedAttemptsSince(eq(userId), any()))
                .thenReturn((long) AdminMfaService.ACCOUNT_MAX_FAILURES);

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null, "000000", userId))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));

        assertThat(credential.getPausedUntil()).isNotNull();
        verify(auditService).record(eq(userId), eq("MFA_PAUSED"), eq("User"), eq(userId), any());
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    @Test
    void disable_whilePaused_refusesEvenTheRightCode_andKeepsTwoStepOn() {
        when(googleReauthVerifier.verify(any(), any(), any(), any())).thenReturn(true);
        AdminTotpCredential credential = enabledCredentialForChallenge();
        credential.pauseUntil(Instant.now().plusSeconds(600));

        assertThatThrownBy(() -> service.disable(userId, "correct-password", null, null,
                TotpGenerator.currentCode(SECRET), userId))
                .satisfies(t -> assertThat(codeOf(t)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));

        verify(credentialRepository, never()).claimStep(any(), anyLong());
        verify(credentialRepository, never()).deleteByUserId(any());
        verify(challengeRepository, never()).saveAndFlush(any());
    }
    // --- FYN-17: who needs the second step at sign-in ---

    private User account(String scope) {
        User user = new User();
        ReflectionTestUtils.setField(user, "id", userId);
        user.setEmail("someone@example.com");
        user.setAccountScope(scope);
        user.setEmailVerified(true);
        return user;
    }

    @Test
    void secondStepFor_anyoneWithoutAFinishedEnrolment_isNone() {
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(false);
        assertThat(service.secondStepFor(account(User.SCOPE_USER))).isEqualTo(AdminMfaService.SecondStep.NONE);
        assertThat(service.secondStepFor(account(User.SCOPE_ADMIN))).isEqualTo(AdminMfaService.SecondStep.NONE);
    }

    @Test
    void secondStepFor_anEnrolledCustomer_isRequired_byDefault() {
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);
        assertThat(service.secondStepFor(account(User.SCOPE_USER))).isEqualTo(AdminMfaService.SecondStep.REQUIRED);
    }

    @Test
    void secondStepFor_anEnrolledCustomer_doesNotDependOnTheAdminFlag() {
        ReflectionTestUtils.setField(service, "featureEnabled", false);
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);
        assertThat(service.secondStepFor(account(User.SCOPE_USER))).isEqualTo(AdminMfaService.SecondStep.REQUIRED);
    }

    @Test
    void secondStepFor_anEnrolledCustomer_whileTheEmergencySwitchIsOff_isSkipped() {
        ReflectionTestUtils.setField(service, "customerEnforced", false);
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);
        assertThat(service.secondStepFor(account(User.SCOPE_USER)))
                .isEqualTo(AdminMfaService.SecondStep.SKIPPED_BY_SWITCH);
    }

    @Test
    void secondStepFor_anEnrolledAdmin_followsTheAdminFlag_andNeverTheEmergencySwitch() {
        ReflectionTestUtils.setField(service, "customerEnforced", false);
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);
        assertThat(service.secondStepFor(account(User.SCOPE_ADMIN))).isEqualTo(AdminMfaService.SecondStep.REQUIRED);

        ReflectionTestUtils.setField(service, "featureEnabled", false);
        assertThat(service.secondStepFor(account(User.SCOPE_ADMIN))).isEqualTo(AdminMfaService.SecondStep.NONE);
    }

    @Test
    void recordSecondStepSkipped_auditsAndEmailsAVerifiedAddress() {
        when(emailProvider.sendTwoStepSkippedEmail(any(), any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg-2"));
        when(requestMetadata.addTo(any())).thenAnswer(inv -> inv.getArgument(0));

        service.recordSecondStepSkipped(account(User.SCOPE_USER), "google");

        verify(auditService).record(eq(userId), eq("MFA_SKIPPED_BY_SWITCH"), eq("User"), eq(userId),
                argThat(metadata -> "google".equals(metadata.get("method"))));
        verify(emailProvider).sendTwoStepSkippedEmail(eq("someone@example.com"), any(), any(), any());
    }

    @Test
    void recordSecondStepSkipped_sendsNothingToAnUnverifiedAddress() {
        when(requestMetadata.addTo(any())).thenAnswer(inv -> inv.getArgument(0));
        User user = account(User.SCOPE_USER);
        user.setEmailVerified(false);

        service.recordSecondStepSkipped(user, "password");

        verify(auditService).record(eq(userId), eq("MFA_SKIPPED_BY_SWITCH"), eq("User"), eq(userId), any());
        verify(emailProvider, never()).sendTwoStepSkippedEmail(any(), any(), any(), any());
    }

    // --- FYN-17: a customer's own two-step settings ---

    private static final AdminMfaService.StepUp GOOD = new AdminMfaService.StepUp("right-password", null, null);
    private static final AdminMfaService.StepUp BAD = new AdminMfaService.StepUp("wrong-password", null, null);
    private final UUID sessionId = UUID.randomUUID();

    private User customer() {
        User user = new User();
        ReflectionTestUtils.setField(user, "id", userId);
        user.setEmail("jane@example.com");
        user.setEmailVerified(true);
        user.setPhoneNumber(PHONE);
        user.setPhoneVerified(true);
        when(phoneVerificationProvider.verifyPhone(PHONE_TOKEN))
                .thenReturn(new PhoneVerificationProvider.VerifiedPhone(PHONE, "proof-1"));
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));
        when(requestMetadata.addTo(any())).thenAnswer(inv -> inv.getArgument(0));
        when(googleReauthVerifier.verifyFresh(any(), eq("right-password"), any(), any(), any())).thenReturn(true);
        when(emailProvider.sendTwoStepChangedEmail(any(), any(), any(), any(), any()))
                .thenReturn(EmailResult.success(ProviderType.RESEND, "msg-3"));
        return user;
    }

    private void enrolmentOpen() {
        ReflectionTestUtils.setField(service, "customerEnrollmentEnabled", true);
    }

    @Test
    void customerEnrolment_whileTheRolloutFlagIsOff_isNotAvailable_andChecksNothing() {
        customer();

        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_NOT_AVAILABLE));
        verify(googleReauthVerifier, never()).verifyFresh(any(), any(), any(), any(), any());
        verify(credentialRepository, never()).save(any());
    }

    @Test
    void customerEnrolment_needsAFreshSignIn_andRecordsAFailedOne() {
        customer();
        enrolmentOpen();

        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, BAD, PHONE_TOKEN))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        verify(auditService).recordEvenOnRollback(eq(userId), eq("MFA_STEP_UP_FAILED"), eq("User"), eq(userId), any());
        verify(credentialRepository, never()).save(any());
        // A Google or Apple token counts only if issued within five minutes.
        verify(googleReauthVerifier).verifyFresh(any(), eq("wrong-password"), any(), any(),
                eq(AdminMfaService.STEP_UP_MAX_AGE));
    }

    @Test
    void customerEnrolment_whenAlreadyOn_isRefused() {
        customer();
        enrolmentOpen();
        AdminTotpCredential on = new AdminTotpCredential();
        on.markEnabled();
        when(credentialRepository.findByUserIdForUpdate(userId)).thenReturn(Optional.of(on));

        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.CONFLICT));
        verify(credentialRepository, never()).delete(any());
    }

    @Test
    void customerEnrolment_startsWithAFreshSecret_underTheCustomerName() {
        customer();
        enrolmentOpen();

        var response = service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN);

        assertThat(response.provisioningUri()).contains("issuer=Fynora").doesNotContain("Fynora%20Admin");
        assertThat(response.secret()).isNotBlank();
        verify(credentialRepository).save(argThat(c -> !c.isEnabled() && userId.equals(c.getUserId())));
        verify(auditService).record(eq(userId), eq("MFA_ENROLMENT_STARTED"), eq("User"), eq(userId), any());
    }

    @Test
    void customerEnrolment_refusesAnAdminAccount() {
        User admin = customer();
        admin.setAccountScope(User.SCOPE_ADMIN);
        enrolmentOpen();

        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> service.customerStatus(userId)).isInstanceOf(ApiException.class);
    }

    private AdminTotpCredential pendingCredentialStartedAgo(java.time.Duration ago) {
        AdminTotpCredential pending = new AdminTotpCredential();
        pending.setUserId(userId);
        pending.storeSecret(ENCRYPTED);
        ReflectionTestUtils.setField(pending, "createdAt", Instant.now().minus(ago));
        when(credentialRepository.findByUserIdForUpdate(userId)).thenReturn(Optional.of(pending));
        return pending;
    }

    @Test
    void customerConfirm_afterFifteenMinutes_isRefused() {
        customer();
        enrolmentOpen();
        pendingCredentialStartedAgo(java.time.Duration.ofMinutes(16));

        assertThatThrownBy(() -> service.confirmCustomerEnrollment(userId, TotpGenerator.currentCode(SECRET), sessionId))
                .hasMessageContaining("expired");
        verify(recoveryCodeRepository, never()).save(any());
    }

    @Test
    void customerConfirm_turnsItOn_givesTenCodes_signsOutOtherSessions_andEmails() {
        customer();
        enrolmentOpen();
        AdminTotpCredential pending = pendingCredentialStartedAgo(java.time.Duration.ofMinutes(2));

        var response = service.confirmCustomerEnrollment(userId, TotpGenerator.currentCode(SECRET), sessionId);

        assertThat(pending.isEnabled()).isTrue();
        assertThat(response.recoveryCodes()).hasSize(10).doesNotHaveDuplicates();
        verify(recoveryCodeRepository, times(10)).save(any());
        verify(refreshTokenService).revokeAllOtherSessionsForUser(userId, sessionId);
        verify(auditService).record(eq(userId), eq("MFA_ENABLED"), eq("User"), eq(userId), any());
        verify(emailProvider).sendTwoStepChangedEmail(eq("jane@example.com"),
                eq(EmailProvider.TwoStepChange.TURNED_ON), any(), any(), any());
    }

    @Test
    void customerConfirm_withAWrongCode_turnsNothingOn() {
        customer();
        enrolmentOpen();
        AdminTotpCredential pending = pendingCredentialStartedAgo(java.time.Duration.ofMinutes(2));

        assertThatThrownBy(() -> service.confirmCustomerEnrollment(userId, "000000", sessionId))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        assertThat(pending.isEnabled()).isFalse();
        verify(refreshTokenService, never()).revokeAllOtherSessionsForUser(any(), any());
    }

    private AdminTotpCredential customerCredentialOn() {
        AdminTotpCredential on = new AdminTotpCredential();
        on.setUserId(userId);
        on.storeSecret(ENCRYPTED);
        on.markEnabled();
        when(credentialRepository.findByUserIdForUpdate(userId)).thenReturn(Optional.of(on));
        return on;
    }

    @Test
    void customerDisable_withoutAFreshSignIn_changesNothing() {
        customer();
        customerCredentialOn();

        assertThatThrownBy(() -> service.disableForCustomer(userId, BAD, TotpGenerator.currentCode(SECRET), sessionId))
                .isInstanceOf(ApiException.class);
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    @Test
    void customerDisable_withAWrongCode_countsItTowardThePause_andChangesNothing() {
        customer();
        customerCredentialOn();

        // 400, not 401: the apps replay a 401 on a signed-in route, which would count it twice.
        assertThatThrownBy(() -> service.disableForCustomer(userId, GOOD, "000000", sessionId))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        verify(challengeRepository).saveAndFlush(argThat(c -> c.getAttemptCount() == 1 && c.getUsedAt() != null));
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    @Test
    void customerDisable_whilePaused_isRefused_withoutLookingAtTheCode() {
        customer();
        customerCredentialOn().pauseUntil(Instant.now().plusSeconds(600));

        assertThatThrownBy(() -> service.disableForCustomer(userId, GOOD, TotpGenerator.currentCode(SECRET), sessionId))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));
        verify(credentialRepository, never()).claimStep(any(), anyLong());
        verify(credentialRepository, never()).deleteByUserId(any());
    }

    @Test
    void customerDisable_turnsItOff_signsOutOtherSessions_andEmails() {
        customer();
        customerCredentialOn();

        service.disableForCustomer(userId, GOOD, TotpGenerator.currentCode(SECRET), sessionId);

        verify(credentialRepository).deleteByUserId(userId);
        verify(recoveryCodeRepository).deleteByUserId(userId);
        verify(challengeRepository).deleteByUserId(userId);
        verify(refreshTokenService).revokeAllOtherSessionsForUser(userId, sessionId);
        verify(auditService).record(eq(userId), eq("MFA_DISABLED"), eq("User"), eq(userId), any());
        verify(emailProvider).sendTwoStepChangedEmail(eq("jane@example.com"),
                eq(EmailProvider.TwoStepChange.TURNED_OFF), any(), any(), any());
    }

    @Test
    void customerDisable_acceptsARecoveryCode() {
        customer();
        customerCredentialOn();
        when(recoveryCodeRepository.consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any())).thenReturn(1);

        service.disableForCustomer(userId, GOOD, "ABCDE-12345", sessionId);

        verify(credentialRepository).deleteByUserId(userId);
    }

    @Test
    void customerRecoveryCodes_refuseARecoveryCode_andCountIt() {
        customer();
        customerCredentialOn();
        when(recoveryCodeRepository.consumeUnused(any(), any(), any())).thenReturn(1);

        assertThatThrownBy(() -> service.replaceCustomerRecoveryCodes(userId, GOOD, "ABCDE-12345"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(recoveryCodeRepository, never()).consumeUnused(any(), any(), any());
        verify(challengeRepository).saveAndFlush(any());
        verify(recoveryCodeRepository, never()).deleteByUserId(any());
    }

    @Test
    void customerRecoveryCodes_withACurrentCode_replaceTheOldOnes_andEmail() {
        customer();
        customerCredentialOn();

        var response = service.replaceCustomerRecoveryCodes(userId, GOOD, TotpGenerator.currentCode(SECRET));

        assertThat(response.recoveryCodes()).hasSize(10);
        org.mockito.InOrder order = inOrder(recoveryCodeRepository);
        order.verify(recoveryCodeRepository).deleteByUserId(userId);
        order.verify(recoveryCodeRepository, times(10)).save(any());
        verify(auditService).record(eq(userId), eq("MFA_RECOVERY_CODES_REPLACED"), eq("User"), eq(userId), any());
        verify(emailProvider).sendTwoStepChangedEmail(eq("jane@example.com"),
                eq(EmailProvider.TwoStepChange.NEW_RECOVERY_CODES), any(), any(), any());
        verify(refreshTokenService, never()).revokeAllOtherSessionsForUser(any(), any());
    }

    @Test
    void customerStatus_countsOnlyUnusedRecoveryCodes_andShowsTheRolloutFlag() {
        customer();
        when(credentialRepository.existsByUserIdAndEnabledTrue(userId)).thenReturn(true);
        AdminMfaRecoveryCode used = new AdminMfaRecoveryCode();
        ReflectionTestUtils.setField(used, "usedAt", Instant.now());
        when(recoveryCodeRepository.findByUserId(userId))
                .thenReturn(List.of(new AdminMfaRecoveryCode(), new AdminMfaRecoveryCode(), used));

        var status = service.customerStatus(userId);

        assertThat(status.enrolled()).isTrue();
        assertThat(status.recoveryCodesLeft()).isEqualTo(2);
        assertThat(status.enrollmentAvailable()).isFalse();
    }

    // --- FYN-17: two-step for account changes (password, email, phone, deactivate, delete, export) ---

    @Test
    void accountChange_withoutTwoStep_checksNothing() {
        customer();
        service.requireTwoStepForAccountChange(userId, null, null, "email_change");
        verify(googleReauthVerifier, never()).verifyFresh(any(), any(), any(), any(), any());
    }

    @Test
    void accountChange_forAnAdmin_isLeftAsItWas() {
        User admin = customer();
        admin.setAccountScope(User.SCOPE_ADMIN);
        customerCredentialOn();
        service.requireTwoStepForAccountChange(userId, null, null, "email_change");
        verify(googleReauthVerifier, never()).verifyFresh(any(), any(), any(), any(), any());
    }

    @Test
    void accountChange_withTwoStepOn_andNoCredential_asksToConfirmWhoItIs() {
        customer();
        customerCredentialOn();
        assertThatThrownBy(() -> service.requireTwoStepForAccountChange(userId, null, "123456", "phone_change"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED));
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void accountChange_withTwoStepOn_andAStaleOrWrongFirstFactor_isRefused() {
        customer();
        customerCredentialOn();
        assertThatThrownBy(() -> service.requireTwoStepForAccountChange(userId, BAD, TotpGenerator.currentCode(SECRET), "data_export"))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        verify(credentialRepository, never()).claimStep(any(), anyLong());
    }

    @Test
    void accountChange_withTwoStepOn_andNoCode_asksForOne_withoutCountingIt() {
        customer();
        customerCredentialOn();
        assertThatThrownBy(() -> service.requireTwoStepForAccountChange(userId, GOOD, " ", "password_change"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_CODE_NEEDED));
        verify(challengeRepository, never()).saveAndFlush(any());
    }

    @Test
    void accountChange_withTwoStepOn_andAWrongCode_countsIt() {
        customer();
        customerCredentialOn();
        assertThatThrownBy(() -> service.requireTwoStepForAccountChange(userId, GOOD, "000000", "deactivate"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_INVALID_CODE));
        verify(challengeRepository).saveAndFlush(argThat(c -> c.getAttemptCount() == 1));
    }

    @Test
    void accountChange_withTwoStepOn_whilePaused_isRefused() {
        customer();
        customerCredentialOn().pauseUntil(Instant.now().plusSeconds(600));
        assertThatThrownBy(() -> service.requireTwoStepForAccountChange(userId, GOOD, TotpGenerator.currentCode(SECRET), "deactivate"))
                .satisfies(e -> assertThat(codeOf(e)).isEqualTo(ErrorCode.AUTH_MFA_PAUSED));
    }

    @Test
    void accountChange_withTwoStepOn_passesWithAFreshFirstFactorAndACode_orARecoveryCode() {
        customer();
        customerCredentialOn();
        service.requireTwoStepForAccountChange(userId, GOOD, TotpGenerator.currentCode(SECRET), "email_change");
        when(recoveryCodeRepository.consumeUnused(eq(userId), eq(TokenHasher.sha256("ABCDE-12345")), any())).thenReturn(1);
        service.requireTwoStepForAccountChange(userId, GOOD, "ABCDE-12345", "email_change");
        verify(auditService, times(2)).record(eq(userId), eq("MFA_STEP_UP_PASSED"), eq("User"), eq(userId), any());
    }

    // --- FYN-17: turning two-step on also needs a code sent to the account's phone (Sid, 2026-12-10) ---

    @Test
    void customerEnrolment_withoutAPhoneCode_isRefused_andStartsNothing() {
        customer();
        enrolmentOpen();
        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, null))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        verify(credentialRepository, never()).save(any());
    }

    @Test
    void customerEnrolment_withABadPhoneCode_isA400_notA401() {
        customer();
        enrolmentOpen();
        when(phoneVerificationProvider.verifyPhone("bad"))
                .thenThrow(new ApiException(org.springframework.http.HttpStatus.UNAUTHORIZED, "invalid"));
        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, "bad"))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST));
        verify(credentialRepository, never()).save(any());
    }

    @Test
    void customerEnrolment_withACodeForAnotherPhone_isRefused() {
        customer();
        enrolmentOpen();
        when(phoneVerificationProvider.verifyPhone("other"))
                .thenReturn(new PhoneVerificationProvider.VerifiedPhone("+910000000002", "proof-2"));
        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, "other"))
                .hasMessageContaining("doesn't match");
        verify(phoneVerificationProvider, never()).spend(any());
        verify(credentialRepository, never()).save(any());
    }

    @Test
    void customerEnrolment_spendsThePhoneCode_soItWorksOnce() {
        customer();
        enrolmentOpen();
        service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN);
        verify(phoneVerificationProvider).spend(new PhoneVerificationProvider.VerifiedPhone(PHONE, "proof-1"));
    }

    @Test
    void customerEnrolment_checksThePasswordBeforeThePhoneCode() {
        customer();
        enrolmentOpen();
        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, BAD, PHONE_TOKEN)).isInstanceOf(ApiException.class);
        verify(phoneVerificationProvider, never()).verifyPhone(any());
    }

    @Test
    void customerEnrolment_withAnUnverifiedEmail_isRefusedBeforeAnyProofIsChecked() {
        User user = customer();
        user.setEmailVerified(false);
        enrolmentOpen();
        assertThatThrownBy(() -> service.beginCustomerEnrollment(userId, GOOD, PHONE_TOKEN))
                .isInstanceOfSatisfying(ApiException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_MFA_EMAIL_NOT_VERIFIED);
                    assertThat(e.getStatus()).isEqualTo(org.springframework.http.HttpStatus.BAD_REQUEST);
                });
        verify(googleReauthVerifier, never()).verifyFresh(any(), any(), any(), any(), any());
        verify(phoneVerificationProvider, never()).verifyPhone(any());
        verify(credentialRepository, never()).save(any());
    }
}
