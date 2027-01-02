package com.finora.service;

import com.finora.dto.PhoneChangeDtos.*;
import com.finora.entity.PhoneChangeSession;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.PhoneChangeSessionRepository;
import com.finora.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * The OTP-gated, session-based Change Phone Number flow (start -> verify-otp -> complete).
 * Mirrors PasswordChangeServiceTest's breadth and structure -- same session-state-machine
 * discipline, same account-status guard at every step -- with one substantive difference this
 * flow's own tests have to cover that PasswordChangeServiceTest does not: the Firebase token in
 * verifyOtp() must match the REQUESTED (new) number, not the account's existing one.
 */
class PhoneChangeServiceTest {

    private final AdminMfaService twoStep = org.mockito.Mockito.mock(AdminMfaService.class);

    private UserRepository userRepository;
    private PhoneChangeSessionRepository sessionRepository;
    private PhoneVerificationProvider phoneVerificationProvider;
    private AuditService auditService;
    private RefreshTokenService refreshTokenService;
    private GoogleReauthVerifier googleReauthVerifier;
    private AccountRequestThrottle accountRequestThrottle;
    private ContactChangeNotifier contactChangeNotifier;
    private final WelcomeEmail welcomeEmail = mock(WelcomeEmail.class);
    private PhoneChangeService service;
    private final UUID userId = UUID.randomUUID();
    private final UUID thisDevicesSession = UUID.randomUUID();

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        sessionRepository = mock(PhoneChangeSessionRepository.class);
        phoneVerificationProvider = mock(PhoneVerificationProvider.class);
        auditService = mock(AuditService.class);
        refreshTokenService = mock(RefreshTokenService.class);
        googleReauthVerifier = mock(GoogleReauthVerifier.class);
        accountRequestThrottle = mock(AccountRequestThrottle.class);
        contactChangeNotifier = mock(ContactChangeNotifier.class);
        // This device signed in a minute ago: recent enough for an account with no verified
        // number to set one. Tests of an old sign-in override this.
        when(refreshTokenService.sessionStartedAt(userId, thisDevicesSession))
                .thenReturn(Optional.of(Instant.now().minusSeconds(60)));

        // Mirrors real JPA behavior: a save() assigns the generated id the first time a
        // never-persisted (id == null) entity is saved.
        when(sessionRepository.save(any(PhoneChangeSession.class))).thenAnswer(inv -> {
            PhoneChangeSession s = inv.getArgument(0);
            if (s.getId() == null) {
                ReflectionTestUtils.setField(s, "id", UUID.randomUUID());
            }
            return s;
        });
        when(userRepository.save(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        // complete() locks the account row before it reads anything else, so every complete() test
        // needs one to find. Tests that care which account it is stub their own.
        when(userRepository.findByIdForUpdate(userId)).thenAnswer(inv -> Optional.of(existingUser()));

        service = new PhoneChangeService(userRepository, sessionRepository, phoneVerificationProvider,
                auditService, refreshTokenService, googleReauthVerifier, accountRequestThrottle,
                contactChangeNotifier, twoStep, welcomeEmail);
        ReflectionTestUtils.setField(service, "sessionTtlMinutes", 15L);
        ReflectionTestUtils.setField(service, "recentSignInMinutes", 30L);
    }

    private User existingUser() {
        User u = new User();
        ReflectionTestUtils.setField(u, "id", userId);
        u.setEmail("jane@example.com");
        u.setPhoneNumber("+919888888888");
        u.setPhoneVerified(false);
        return u;
    }

    private PhoneChangeSession sessionWith(PhoneChangeSession.Status status, Instant expiresAt) {
        PhoneChangeSession session = new PhoneChangeSession();
        ReflectionTestUtils.setField(session, "id", UUID.randomUUID());
        session.setUserId(userId);
        session.setStatus(status);
        session.setCurrentPhoneNumber("+919888888888");
        session.setRequestedPhoneNumber("+919999999999");
        session.setExpiresAt(expiresAt);
        session.setReauthMethod(PhoneChangeSession.ReauthMethod.FRESH_SIGN_IN);
        session.setLoginSessionId(thisDevicesSession);
        if (status == PhoneChangeSession.Status.OTP_VERIFIED || status == PhoneChangeSession.Status.COMPLETED) {
            session.setOtpVerifiedAt(Instant.now());
        }
        return session;
    }

    // --- start() ---

    @Test
    void start_withANewUnclaimedNumber_createsASessionAndReturnsAMaskedPhone() {
        when(userRepository.findById(userId)).thenReturn(Optional.of(existingUser()));
        when(userRepository.existsByPhoneNumberAndAccountScope(eq("+919999999999"), any())).thenReturn(false);

        var response = service.start(userId, new StartRequest("+919999999999"), thisDevicesSession);

        assertThat(response.sessionId()).isNotBlank();
        assertThat(response.maskedPhone()).isNotBlank().doesNotContain("9999999999");
        verify(auditService).record(userId, "PHONE_CHANGE_STARTED", "User", userId,
                java.util.Map.of("reauthMethod", "FRESH_SIGN_IN"));
    }

    @Test
    void start_normalizesABareTenDigitNumberBeforeCheckingUniquenessAndSavingTheSession() {
        when(userRepository.findById(userId)).thenReturn(Optional.of(existingUser()));
        when(userRepository.existsByPhoneNumberAndAccountScope(eq("+919999999999"), any())).thenReturn(false);

        service.start(userId, new StartRequest("9999999999"), thisDevicesSession);

        verify(userRepository).existsByPhoneNumberAndAccountScope(eq("+919999999999"), any());
        verify(sessionRepository).save(argThat(s -> "+919999999999".equals(s.getRequestedPhoneNumber())));
    }

    @Test
    void start_withTheSameNumberAlreadyOnTheAccount_isRejectedAsANoOp() {
        when(userRepository.findById(userId)).thenReturn(Optional.of(existingUser()));

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919888888888"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("already the number on your account");

        verify(userRepository, never()).existsByPhoneNumberAndAccountScope(any(), any());
        verify(sessionRepository, never()).save(any());
    }

    @Test
    void start_withANumberAlreadyClaimedByAnotherAccountInScope_rejectsWithConflictAndAudits() {
        User user = existingUser();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(userRepository.existsByPhoneNumberAndAccountScope("+919999999999", user.getAccountScope())).thenReturn(true);

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919999999999"), thisDevicesSession))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_PHONE_ALREADY_REGISTERED))
                .hasMessageContaining("already exists");

        verify(auditService).record(userId, "PHONE_CHANGE_REJECTED_DUPLICATE", "User", userId);
        verify(sessionRepository, never()).save(any());
    }

    @Test
    void start_onASuspendedAccount_isRejectedBeforeCheckingUniqueness() {
        User user = existingUser();
        user.setStatus(User.STATUS_SUSPENDED);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919999999999"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("suspended");

        verify(userRepository, never()).existsByPhoneNumberAndAccountScope(any(), any());
        verify(sessionRepository, never()).save(any());
    }

    @Test
    void start_onADeactivatedAccount_isRejected() {
        User user = existingUser();
        user.setStatus(User.STATUS_DEACTIVATED);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919999999999"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("deactivated");

        verify(sessionRepository, never()).save(any());
    }

    @Test
    void start_onAPendingDeletionAccount_isRejected() {
        User user = existingUser();
        user.setStatus(User.STATUS_PENDING_DELETION);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919999999999"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("being deleted");
    }

    /** Bug fix (review): this used to unconditionally reject a null phoneNumber -- correct when
     *  the only way to reach this method was already having a number to change FROM, wrong since
     *  AuthService.createGoogleUserRecord shipped, which leaves phoneNumber null by design and
     *  routes exactly that account through this same start() to set one for the first time (see
     *  VerifyPhone.tsx's own startVerification, which used to crash Firebase's SDK trying to send
     *  a code to null before this fix). Regression test for that: must now succeed, not reject. */
    @Test
    void start_onAnAccountWithNoPhoneNumberOnFile_succeedsAndRecordsAnEmptyCurrentNumber() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(userRepository.existsByPhoneNumberAndAccountScope(eq("+919999999999"), any())).thenReturn(false);

        var response = service.start(userId, new StartRequest("+919999999999"), thisDevicesSession);

        assertThat(response.sessionId()).isNotBlank();
        assertThat(response.maskedPhone()).isNotBlank().doesNotContain("9999999999");
        // "" not null: current_phone_number is NOT NULL at the DB level, and there genuinely was
        // no prior number to record -- see PhoneChangeService.start's own comment on this.
        verify(sessionRepository).save(argThat(s -> "".equals(s.getCurrentPhoneNumber())
                && "+919999999999".equals(s.getRequestedPhoneNumber())));
        verify(auditService).record(userId, "PHONE_CHANGE_STARTED", "User", userId,
                java.util.Map.of("reauthMethod", "FRESH_SIGN_IN"));
    }

    /** The "already the number on your account" no-op guard only makes sense when there IS a
     *  number on the account -- must not misfire for a first-time set just because null/blank
     *  happens to be falsy in the same way "no real number" is. */
    @Test
    void start_onAnAccountWithNoPhoneNumberOnFile_stillRejectsANumberAlreadyClaimedByAnotherAccount() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(userRepository.existsByPhoneNumberAndAccountScope("+919999999999", user.getAccountScope())).thenReturn(true);

        assertThatThrownBy(() -> service.start(userId, new StartRequest("+919999999999"), thisDevicesSession))
                .isInstanceOfSatisfying(ApiException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ErrorCode.AUTH_PHONE_ALREADY_REGISTERED))
                .hasMessageContaining("already exists");

        verify(sessionRepository, never()).save(any());
    }

    // --- verifyOtp() ---

    @Test
    void verifyOtp_withATokenForTheRequestedNumber_advancesTheSessionToOtpVerified() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        when(userRepository.findById(userId)).thenReturn(Optional.of(existingUser()));
        when(phoneVerificationProvider.verifyPhone("valid-firebase-token")).thenReturn(new PhoneVerificationProvider.VerifiedPhone("+919999999999", "test-proof"));

        var response = service.verifyOtp(userId, new VerifyOtpRequest(session.getId().toString(), "valid-firebase-token"), thisDevicesSession);

        assertThat(response.message()).isNotBlank();
        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.OTP_VERIFIED);
        assertThat(session.getOtpVerifiedAt()).isNotNull();
        assertThat(session.getVerificationProvider()).isEqualTo(ProviderType.FIREBASE);
        assertThat(session.getVerifiedPhoneNumber()).isEqualTo("+919999999999");
        verify(auditService).record(userId, "PHONE_CHANGE_OTP_VERIFIED", "User", userId);
    }

    /** The one substantive difference from PasswordChangeService.verifyOtp(): a token proving the
     *  account's EXISTING number (not the requested one) must still be rejected here -- proving you
     *  still control the old number says nothing about whether you control the new one. */
    @Test
    void verifyOtp_withATokenForTheOldNumberInsteadOfTheRequestedOne_isRejected() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        when(userRepository.findById(userId)).thenReturn(Optional.of(existingUser()));
        when(phoneVerificationProvider.verifyPhone("old-number-token")).thenReturn(new PhoneVerificationProvider.VerifiedPhone("+919888888888", "test-proof"));

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(session.getId().toString(), "old-number-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("doesn't match");

        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.STARTED);
        verify(auditService).record(userId, "INVALID_OTP", "User", userId);
    }

    @Test
    void verifyOtp_onASessionThatAlreadyCompletedThisStep_rejectsWithoutCallingFirebaseAgain() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(session.getId().toString(), "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("already done or has expired");
        verify(phoneVerificationProvider, never()).verifyPhone(any());
    }

    @Test
    void verifyOtp_onAnExpiredSession_rejectsAndMarksTheSessionExpired() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().minusSeconds(60));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(session.getId().toString(), "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("expired");

        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        verify(auditService).record(userId, "SESSION_EXPIRED", "User", userId);
    }

    @Test
    void verifyOtp_onAnUnknownOrForeignSessionId_rejectsCleanly() {
        when(sessionRepository.findByIdAndUserId(any(), eq(userId))).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(UUID.randomUUID().toString(), "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("This mobile number change can't continue");
    }

    @Test
    void verifyOtp_withAMalformedSessionId_rejectsCleanlyInsteadOfThrowingAnUnhandledException() {
        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest("not-a-uuid", "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("This mobile number change can't continue");
    }

    @Test
    void verifyOtp_onASuspendedAccount_isRejectedBeforeCallingFirebase() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        User user = existingUser();
        user.setStatus(User.STATUS_SUSPENDED);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(session.getId().toString(), "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("suspended");

        verify(phoneVerificationProvider, never()).verifyPhone(any());
        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.STARTED);
    }

    // --- complete() ---

    @Test
    void complete_afterOtpVerified_writesTheNewPhoneNumberAndMarksPhoneVerified() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        User user = existingUser();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        var response = service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        assertThat(user.getPhoneNumber()).isEqualTo("+919999999999");
        assertThat(user.isPhoneVerified()).isTrue();
        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.COMPLETED);
        assertThat(session.getCompletedAt()).isNotNull();
        assertThat(response.phoneNumber()).isEqualTo("+919999999999");
        verify(auditService).record(eq(userId), eq("PHONE_NUMBER_CHANGED"), eq("User"), eq(userId), any());
        // FYN-20. The number being replaced here was never confirmed, and the notifier is told so:
        // it is what decides that an unconfirmed number gets no text.
        verify(contactChangeNotifier).phoneChanged(eq(userId), eq("jane@example.com"), eq("+919888888888"),
                eq(false), eq("+919999999999"), any(Instant.class));
        verifyNoMoreInteractions(contactChangeNotifier);
        // How a Google or Apple sign-up's first number becomes verified: the welcome goes then.
        verify(welcomeEmail).phoneVerified(user);
    }

    /** FYN-20. An account with no number yet (a new Google or Apple account) adds its first one. */
    @Test
    void complete_addingAFirstNumber_tellsTheAccountsEmailThereWasNoneBefore() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        session.setCurrentPhoneNumber("");  // what start() stores when the account has no number yet
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        verify(contactChangeNotifier).phoneChanged(eq(userId), eq("jane@example.com"), isNull(),
                eq(false), eq("+919999999999"), any(Instant.class));
    }

    /**
     * Phase 3.5 (session invalidation audit, docs/proposals/authentication-account-security-
     * review.md §2.7a) -- self-review finding: when this was written the flow proved control of
     * the number the account is MOVING TO, with no "re-verify current credential" step the way
     * PasswordChangeService.start() has one. (It has one now, since FYN-19; the tests further down
     * cover it. Ending the other sessions stays right either way: the number that signs the
     * account in has changed.) That was a lower bar than a password
     * change to begin with, which made it worse, not better, that it left every existing session
     * -- including one an attacker already holds -- untouched. Unconditional, not opt-in, and the
     * current device is spared the same way password-change spares it.
     */
    @Test
    void complete_afterOtpVerified_revokesEveryOtherSession_sparingOnlyThisDevice() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(existingUser()));

        service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        verify(refreshTokenService).revokeAllOtherSessionsForUser(userId, thisDevicesSession);
    }

    /** Mirrors complete_onASessionAlreadyCompleted_returnsTheOriginalOutcomeInsteadOfRepeatingTheSideEffects
     *  -- a retried idempotent completion must not revoke sessions a second time either. */
    @Test
    void complete_onASessionAlreadyCompleted_doesNotRevokeSessionsAgain() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.COMPLETED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        verify(refreshTokenService, never()).revokeAllOtherSessionsForUser(any(), any());
    }

    @Test
    void complete_beforeOtpHasBeenVerified_rejectsRegardlessOfWhatTheRequestClaims() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("Verify the code");

        verify(userRepository, never()).save(any());
    }

    /** Idempotency, not replay rejection: a session already COMPLETED (the frontend retried after a
     *  timeout/network hiccup without ever seeing the first response) must return the same outcome
     *  again -- not throw, and not re-run the phone-number write or audit entry a second time. */
    @Test
    void complete_onASessionAlreadyCompleted_returnsTheOriginalOutcomeInsteadOfRepeatingTheSideEffects() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.COMPLETED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        var response = service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        assertThat(response.phoneNumber()).isEqualTo("+919999999999");
        verify(userRepository, never()).findById(any());
        verify(userRepository, never()).save(any());
        verify(auditService, never()).record(any(), eq("PHONE_NUMBER_CHANGED"), any(), any(), any());
        // A retry must not tell the old number or the email address a second time.
        verifyNoInteractions(contactChangeNotifier);
    }

    @Test
    void complete_onASuspendedAccount_isRejectedWithoutWritingTheNewNumber() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        User user = existingUser();
        user.setStatus(User.STATUS_SUSPENDED);
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("suspended");

        assertThat(user.getPhoneNumber()).isEqualTo("+919888888888");
        verify(userRepository, never()).save(any());
        verifyNoInteractions(contactChangeNotifier);
    }

    @Test
    void complete_onAnExpiredSession_rejectsAndMarksItExpired() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().minusSeconds(60));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("expired");

        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
    }

    @Test
    void verifyOtp_onAnotherUsersSessionId_isNotFound_sinceTheLookupIsScopedToTheCallingUser() {
        UUID otherUsersSessionId = UUID.randomUUID();
        when(sessionRepository.findByIdAndUserId(otherUsersSessionId, userId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.verifyOtp(userId, new VerifyOtpRequest(otherUsersSessionId.toString(), "some-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class)
                .hasMessageContaining("This mobile number change can't continue");
    }

    // --- Who may start a change (security review FYN-19) ---
    //
    // The attack these guard against: someone holding a signed-in session (an unlocked device, a
    // stolen token) moves the account to their own number, which signs every other device out and
    // lets them sign in by phone code from then on. Proving control of the NEW number is not proof
    // of owning the account.

    private static final String VERIFIED_NUMBER = "+919888888888";
    private static final String NEW_NUMBER = "+919999999999";

    private User userWithVerifiedNumber() {
        User u = existingUser();
        u.setPhoneVerified(true);
        return u;
    }

    private void signedInAt(Instant when) {
        when(refreshTokenService.sessionStartedAt(userId, thisDevicesSession)).thenReturn(Optional.ofNullable(when));
    }

    private ApiException startRejected(StartRequest request, UUID loginSession) {
        return org.assertj.core.api.Assertions.catchThrowableOfType(ApiException.class,
                () -> service.start(userId, request, loginSession));
    }

    private void assertNoSessionWasOpened() {
        verify(sessionRepository, never()).save(any(PhoneChangeSession.class));
        verify(auditService, never()).record(eq(userId), eq("PHONE_CHANGE_STARTED"), any(), any(), any());
    }

    private PhoneChangeSession savedSession() {
        var captor = org.mockito.ArgumentCaptor.forClass(PhoneChangeSession.class);
        verify(sessionRepository).save(captor.capture());
        return captor.getValue();
    }

    @Test
    void start_onAVerifiedNumber_withNoCredential_isRefused_evenStraightAfterSigningIn() {
        when(userRepository.findById(userId)).thenReturn(Optional.of(userWithVerifiedNumber()));
        signedInAt(Instant.now());

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertThat(rejected.getMessage()).contains("current password");
        verifyNoInteractions(googleReauthVerifier);
        assertNoSessionWasOpened();
        verify(auditService).record(eq(userId), eq("PHONE_CHANGE_REAUTH_REQUIRED"), eq("User"), eq(userId), any());
    }

    @Test
    void start_onAVerifiedNumber_withAWrongPassword_isRefusedAndAudited() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "WrongPassword", null, null)).thenReturn(false);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER, "WrongPassword", null, null), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getMessage()).isEqualTo("That's not your current password. Please try again.");
        assertNoSessionWasOpened();
        verify(auditService).record(userId, "PHONE_CHANGE_REAUTH_FAILED", "User", userId);
    }

    @Test
    void start_onAVerifiedNumber_withTheCorrectPassword_opensASessionTiedToThisSignIn() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "CorrectPassword", null, null)).thenReturn(true);
        // Signed in long ago: with the password given, that does not matter.
        signedInAt(Instant.now().minusSeconds(30L * 24 * 3600));

        var response = service.start(userId, new StartRequest(NEW_NUMBER, "CorrectPassword", null, null), thisDevicesSession);

        PhoneChangeSession session = savedSession();
        assertThat(response.sessionId()).isEqualTo(session.getId().toString());
        assertThat(session.getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.PASSWORD);
        assertThat(session.getLoginSessionId()).isEqualTo(thisDevicesSession);
        assertThat(session.getCurrentPhoneNumber()).isEqualTo(VERIFIED_NUMBER);
        verify(sessionRepository).expireOtherInProgress(userId, session.getId());
    }

    @Test
    void start_onAGoogleAccountWithAVerifiedNumber_needsAFreshGoogleSignIn() {
        User user = userWithVerifiedNumber();
        user.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, null, "fresh-google-token", null)).thenReturn(true);

        ApiException withoutToken = startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);
        assertThat(withoutToken).isNotNull();
        assertThat(withoutToken.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertThat(withoutToken.getMessage()).contains("Google");
        assertNoSessionWasOpened();

        service.start(userId, new StartRequest(NEW_NUMBER, null, "fresh-google-token", null), thisDevicesSession);
        assertThat(savedSession().getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.GOOGLE);
    }

    @Test
    void start_onAGoogleAccount_aTokenThatDoesNotVerify_isRefused() {
        User user = userWithVerifiedNumber();
        user.setSignInMethod(User.SIGN_IN_METHOD_GOOGLE);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, null, "someone-elses-token", null)).thenReturn(false);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER, null, "someone-elses-token", null), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getMessage()).contains("couldn't verify your Google account");
        assertNoSessionWasOpened();
    }

    @Test
    void start_onAnAppleAccountWithAVerifiedNumber_needsAFreshAppleSignIn() {
        User user = userWithVerifiedNumber();
        user.setSignInMethod(User.SIGN_IN_METHOD_APPLE);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, null, null, "fresh-apple-token")).thenReturn(true);

        ApiException withoutToken = startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);
        assertThat(withoutToken).isNotNull();
        assertThat(withoutToken.getMessage()).contains("Apple");
        assertNoSessionWasOpened();

        service.start(userId, new StartRequest(NEW_NUMBER, null, null, "fresh-apple-token"), thisDevicesSession);
        assertThat(savedSession().getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.APPLE);
    }

    @Test
    void start_firstTimeSetUp_straightAfterSigningIn_needsNoCredential() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now().minusSeconds(5 * 60));

        service.start(userId, new StartRequest(NEW_NUMBER), thisDevicesSession);

        PhoneChangeSession session = savedSession();
        assertThat(session.getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.FRESH_SIGN_IN);
        assertThat(session.getLoginSessionId()).isEqualTo(thisDevicesSession);
        verifyNoInteractions(googleReauthVerifier);
    }

    @Test
    void start_firstTimeSetUp_fromAnOldSignIn_isRefused() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now().minusSeconds(31 * 60));

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertThat(rejected.getMessage()).contains("sign in again");
        assertNoSessionWasOpened();
    }

    @Test
    void start_onAnUnconfirmedNumber_fromAnOldSignIn_isRefused_butThePasswordIsEnough() {
        User user = existingUser(); // a number typed at sign-up, never confirmed
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now().minusSeconds(3 * 3600));
        when(googleReauthVerifier.verify(user, "CorrectPassword", null, null)).thenReturn(true);

        assertThat(startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession)).isNotNull();
        assertNoSessionWasOpened();

        service.start(userId, new StartRequest(NEW_NUMBER, "CorrectPassword", null, null), thisDevicesSession);
        assertThat(savedSession().getReauthMethod()).isEqualTo(PhoneChangeSession.ReauthMethod.PASSWORD);
    }

    @Test
    void start_aSignInExactlyAtTheLimit_isAccepted_andOneSecondOlderIsNot() {
        User user = existingUser();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        signedInAt(Instant.now().minusSeconds(30 * 60 - 5));
        service.start(userId, new StartRequest(NEW_NUMBER), thisDevicesSession);
        verify(sessionRepository).save(any(PhoneChangeSession.class));

        signedInAt(Instant.now().minusSeconds(30 * 60 + 1));
        assertThat(startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession)).isNotNull();
        verify(sessionRepository, times(1)).save(any(PhoneChangeSession.class));
    }

    @Test
    void start_aWrongPasswordIsNeverExcusedByARecentSignIn() {
        User user = existingUser();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now());
        when(googleReauthVerifier.verify(user, "WrongPassword", null, null)).thenReturn(false);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER, "WrongPassword", null, null), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getMessage()).isEqualTo("That's not your current password. Please try again.");
        assertNoSessionWasOpened();
    }

    @Test
    void start_withNoSignInSessionId_isRefused_evenWithTheCorrectPassword() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "CorrectPassword", null, null)).thenReturn(true);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER, "CorrectPassword", null, null), null);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        assertNoSessionWasOpened();
    }

    @Test
    void start_whenTheSignInSessionIsNotThisUsers_isRefused() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(null); // RefreshTokenService finds no such session for this user

        assertThat(startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession)).isNotNull();
        assertNoSessionWasOpened();
    }

    @Test
    void start_withTheRecentSignInRuleSwitchedOff_alwaysNeedsACredential() {
        ReflectionTestUtils.setField(service, "recentSignInMinutes", 0L);
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now().minusSeconds(1));

        assertThat(startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession)).isNotNull();
        assertNoSessionWasOpened();
    }

    /** A session that cannot prove itself must not be able to use "already registered" to find
     *  out which numbers have accounts. */
    @Test
    void start_refusesAnUnprovenRequestBeforeSayingWhetherTheNumberIsTaken() {
        when(userRepository.findById(userId)).thenReturn(Optional.of(userWithVerifiedNumber()));
        when(userRepository.existsByPhoneNumberAndAccountScope(any(), any())).thenReturn(true);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getCode()).isEqualTo(ErrorCode.AUTH_REAUTH_REQUIRED);
        verify(userRepository, never()).existsByPhoneNumberAndAccountScope(any(), any());
    }

    @Test
    void start_neverWritesTheCredentialToTheAuditTrail_orIntoTheRequestsText() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "S3cret-Passw0rd", null, null)).thenReturn(true);
        StartRequest request = new StartRequest(NEW_NUMBER, "S3cret-Passw0rd", null, null);

        service.start(userId, request, thisDevicesSession);

        assertThat(request.toString()).doesNotContain("S3cret-Passw0rd").doesNotContain(NEW_NUMBER);
        assertThat(mockingDetails(auditService).getInvocations())
                .allSatisfy(call -> assertThat(java.util.Arrays.deepToString(call.getArguments()))
                        .doesNotContain("S3cret-Passw0rd"));
    }

    /** The route's own limit is per network address. This one follows the account, so guesses
     *  from many addresses run out too -- and once it is spent, even the right password is not
     *  looked at, so nothing is learned from the answer. */
    @Test
    void start_afterTooManyProofAttemptsOnThisAccount_isRefusedWithoutLookingAtTheCredential() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(accountRequestThrottle.phoneChangeProofsExceeded(userId)).thenReturn(true);

        ApiException rejected = startRejected(new StartRequest(NEW_NUMBER, "CorrectPassword", null, null), thisDevicesSession);

        assertThat(rejected).isNotNull();
        assertThat(rejected.getStatus()).isEqualTo(org.springframework.http.HttpStatus.TOO_MANY_REQUESTS);
        verifyNoInteractions(googleReauthVerifier);
        assertNoSessionWasOpened();
    }

    /** First-time set-up with no credential is not a guess at anything, so it spends nothing. */
    @Test
    void start_withNoCredential_doesNotSpendTheAccountsProofAllowance() {
        User user = existingUser();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        service.start(userId, new StartRequest(NEW_NUMBER), thisDevicesSession);

        verifyNoInteractions(accountRequestThrottle);
    }

    // --- A session is continued only by the sign-in that started it, and only if it was proven ---

    @Test
    void verifyOtp_fromADifferentSignInSession_isRefusedAndEndsTheSession() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.verifyOtp(userId,
                new VerifyOtpRequest(session.getId().toString(), "valid-firebase-token"), UUID.randomUUID()))
                .isInstanceOf(ApiException.class).hasMessageContaining("start again");

        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        verifyNoInteractions(phoneVerificationProvider);
    }

    /** A change begun before FYN-19 recorded no proof. It must not be finishable after it. */
    @Test
    void verifyOtp_onASessionStartedBeforeProofWasRecorded_isRefused() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.STARTED, Instant.now().plusSeconds(600));
        session.setReauthMethod(null);
        session.setLoginSessionId(null);
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));

        assertThatThrownBy(() -> service.verifyOtp(userId,
                new VerifyOtpRequest(session.getId().toString(), "valid-firebase-token"), thisDevicesSession))
                .isInstanceOf(ApiException.class).hasMessageContaining("start again");

        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        verifyNoInteractions(phoneVerificationProvider);
    }

    private PhoneChangeSession otpVerifiedSession() {
        PhoneChangeSession session = sessionWith(PhoneChangeSession.Status.OTP_VERIFIED, Instant.now().plusSeconds(600));
        when(sessionRepository.findByIdAndUserId(session.getId(), userId)).thenReturn(Optional.of(session));
        return session;
    }

    private void assertCompleteRefused(PhoneChangeSession session, User user, UUID loginSession) {
        assertThatThrownBy(() -> service.complete(userId, new CompleteRequest(session.getId().toString()), loginSession))
                .isInstanceOf(ApiException.class).hasMessageContaining("start again");
        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        assertThat(user.getPhoneNumber()).isEqualTo(VERIFIED_NUMBER);
        verify(userRepository, never()).save(any(User.class));
        verify(refreshTokenService, never()).revokeAllOtherSessionsForUser(any(), any());
        verify(refreshTokenService, never()).revokeAllForUser(any());
        verifyNoInteractions(contactChangeNotifier);
    }

    @Test
    void complete_fromADifferentSignInSession_isRefused() {
        PhoneChangeSession session = otpVerifiedSession();
        User user = existingUser();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, UUID.randomUUID());
    }

    /** Without a session id "end the other sessions" would mean "end all of them". Refused first. */
    @Test
    void complete_withNoSignInSessionId_isRefused_andSignsNobodyOut() {
        PhoneChangeSession session = otpVerifiedSession();
        User user = existingUser();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, null);
    }

    @Test
    void complete_onASessionStartedBeforeProofWasRecorded_isRefused() {
        PhoneChangeSession session = otpVerifiedSession();
        session.setReauthMethod(null);
        session.setLoginSessionId(null);
        User user = existingUser();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, thisDevicesSession);
    }

    /** Two changes were open; the other one finished first. This one set out to replace a number
     *  that is no longer on the account. */
    @Test
    void complete_whenTheNumberOnTheAccountChangedSinceStart_isRefused() {
        PhoneChangeSession session = otpVerifiedSession();
        User user = existingUser();
        user.setPhoneNumber("+919777777777");
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertThatThrownBy(() -> service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession))
                .isInstanceOf(ApiException.class).hasMessageContaining("start again");
        assertThat(session.getStatus()).isEqualTo(PhoneChangeSession.Status.EXPIRED);
        assertThat(user.getPhoneNumber()).isEqualTo("+919777777777");
        verify(userRepository, never()).save(any(User.class));
    }

    @Test
    void complete_whenANumberAppearedOnAnAccountThatHadNoneAtStart_isRefused() {
        PhoneChangeSession session = otpVerifiedSession();
        session.setCurrentPhoneNumber("");
        User user = existingUser(); // has a number now
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, thisDevicesSession);
    }

    @Test
    void complete_whenThePasswordChangedAfterTheSessionStarted_isRefused() {
        PhoneChangeSession session = otpVerifiedSession();
        session.setReauthMethod(PhoneChangeSession.ReauthMethod.PASSWORD);
        User user = existingUser();
        user.setPasswordChangedAt(Instant.now().plusSeconds(5));
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, thisDevicesSession);
    }

    /** The recent-sign-in rule is for set-up only. If the number on the account was confirmed
     *  after this session began, the session can no longer be used to replace it. */
    @Test
    void complete_aSetUpSession_isRefusedOnceTheAccountsNumberHasBeenConfirmed() {
        PhoneChangeSession session = otpVerifiedSession(); // FRESH_SIGN_IN
        User user = userWithVerifiedNumber();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        assertCompleteRefused(session, user, thisDevicesSession);
    }

    @Test
    void complete_aPasswordProvenSession_replacesAVerifiedNumber_endsOtherChangesAndRecordsHow() {
        PhoneChangeSession session = otpVerifiedSession();
        session.setReauthMethod(PhoneChangeSession.ReauthMethod.PASSWORD);
        User user = userWithVerifiedNumber();
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(user));

        service.complete(userId, new CompleteRequest(session.getId().toString()), thisDevicesSession);

        assertThat(user.getPhoneNumber()).isEqualTo(NEW_NUMBER);
        verify(sessionRepository).expireOtherInProgress(userId, session.getId());
        verify(refreshTokenService).revokeAllOtherSessionsForUser(userId, thisDevicesSession);
        verify(auditService).record(eq(userId), eq("PHONE_NUMBER_CHANGED"), eq("User"), eq(userId),
                eq(java.util.Map.of("method", "firebase", "reauthMethod", "PASSWORD")));
        // FYN-20. A confirmed number is being replaced, so it is passed on as confirmed.
        verify(contactChangeNotifier).phoneChanged(eq(userId), any(), eq(VERIFIED_NUMBER), eq(true),
                eq(NEW_NUMBER), any(Instant.class));
    }

    // --- FYN-17: two-step for an account change, on both the password and recent-sign-in paths ---

    @Test
    void start_withAWrongPassword_neverReachesTheTwoStepCheck() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "WrongPassword", null, null)).thenReturn(false);

        startRejected(new StartRequest(NEW_NUMBER, "WrongPassword", null, null, "123456"), thisDevicesSession);
        org.mockito.Mockito.verifyNoInteractions(twoStep);
    }

    @Test
    void start_withTheCorrectPassword_passesTheCodeToTheTwoStepCheck_andStopsWhenItRefuses() {
        User user = userWithVerifiedNumber();
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(googleReauthVerifier.verify(user, "CorrectPassword", null, null)).thenReturn(true);
        org.mockito.Mockito.doThrow(new ApiException(com.finora.exception.ErrorCode.AUTH_MFA_CODE_NEEDED))
                .when(twoStep).requireTwoStepForAccountChange(any(), any(), any(), any());

        startRejected(new StartRequest(NEW_NUMBER, "CorrectPassword", null, null, null), thisDevicesSession);
        verify(twoStep).requireTwoStepForAccountChange(eq(userId),
                eq(new AdminMfaService.StepUp("CorrectPassword", null, null)), eq(null), eq("phone_change"));
        assertNoSessionWasOpened();
    }

    @Test
    void start_firstTimeSetUp_straightAfterSigningIn_stillGoesThroughTheTwoStepCheck() {
        User user = existingUser();
        user.setPhoneNumber(null);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        signedInAt(Instant.now().minusSeconds(5 * 60));
        org.mockito.Mockito.doThrow(new ApiException(com.finora.exception.ErrorCode.AUTH_REAUTH_REQUIRED))
                .when(twoStep).requireTwoStepForAccountChange(any(), any(), any(), any());

        startRejected(new StartRequest(NEW_NUMBER), thisDevicesSession);
        assertNoSessionWasOpened();
    }
}
