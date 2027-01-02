package com.finora.service;

import com.finora.dto.PhoneChangeDtos.*;
import com.finora.entity.PhoneChangeSession;
import com.finora.entity.User;
import com.finora.exception.ApiException;
import com.finora.exception.ErrorCode;
import com.finora.repository.PhoneChangeSessionRepository;
import com.finora.repository.UserRepository;
import com.finora.util.PhoneMasking;
import com.finora.util.PhoneNumbers;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * The authenticated, OTP-gated Change (or, for an account with none yet, Set) Phone Number flow:
 * enter a number -> Firebase OTP sent to and verified against THAT number -> commit. Reached from
 * VerifyPhone.tsx two ways: the OTP-failure screen's escape hatch, for a user whose account phone
 * number is wrong or no longer reachable; and automatically, on load, for an account with no
 * phone number on file at all -- a Google Sign-In account (see AuthService.createGoogleUserRecord)
 * has none until it goes through exactly this flow once. Either way there is no other self-service
 * path (the only other writer of User.phoneNumber is AdminUserService.updateProfile, an
 * admin-only path).
 *
 * Deliberately its own service mirroring {@link PasswordChangeService}'s session-based state
 * machine rather than folded into it or into {@link AuthService} -- same reasoning
 * PasswordChangeService's own doc comment gives: a focused, self-contained slice with its own
 * narrow dependency set.
 *
 * <p><b>Who may start a change (security review FYN-19).</b> The code sent to the new number proves
 * control of the number the account is moving TO. It says nothing about whether the person asking
 * owns the account. That used to be the whole check, and it was not enough: a phone number alone
 * signs an account in ({@code AuthService.loginWithPhoneOtp}), and completing a change ends every
 * other session, so anyone holding a signed-in session for a few minutes could move the account to
 * their own number, lock the owner out, and sign in afterwards without the password. So
 * {@link #start} now asks who is there:
 * <ul>
 *   <li>An account with a <b>verified</b> number: the account's own credential, checked at that
 *       moment by {@link GoogleReauthVerifier} -- the current password, or a fresh Google or Apple
 *       sign-in for an account that has no password. Exactly what {@link EmailChangeService#start}
 *       asks. A signed-in session is not enough, however recent.</li>
 *   <li>An account with <b>no verified number yet</b> (none at all, or one typed at sign-up that
 *       was never confirmed): the same credential, <i>or</i> a sign-in that happened within the
 *       last {@code app.security.phone-set-up-recent-sign-in-minutes}. This is first-time set-up,
 *       reached straight after signing in; the sign-in is the proof. An old session, such as one
 *       taken from an unlocked device days later, is refused and has to sign in again.</li>
 * </ul>
 * The answer is written on the session ({@code reauthMethod}) together with the sign-in session
 * that gave it ({@code loginSessionId}); the later steps refuse a session that has neither, or that
 * is continued from a different sign-in session. {@link #complete} checks again that nothing moved
 * underneath it: the number on the account is still the one this change set out to replace, the
 * password has not changed since, and a set-up session is not being used on an account whose number
 * has become verified in the meantime.
 */
@Service
public class PhoneChangeService {

    // Configurable rather than hardcoded, same reasoning as PasswordChangeService's identically-
    // shaped property -- see app.security.phone-change-session-expiry-minutes in application.yml's
    // own comment.
    @Value("${app.security.phone-change-session-expiry-minutes:15}")
    private long sessionTtlMinutes;

    // How recent a sign-in must be to stand in for a credential when an account with no verified
    // number sets one up. See this class's own doc comment; never applies to a verified number.
    @Value("${app.security.phone-set-up-recent-sign-in-minutes:30}")
    private long recentSignInMinutes;

    private final UserRepository userRepository;
    private final PhoneChangeSessionRepository sessionRepository;
    private final PhoneVerificationProvider phoneVerificationProvider;
    private final AuditService auditService;
    private final RefreshTokenService refreshTokenService;
    private final GoogleReauthVerifier googleReauthVerifier;
    private final AdminMfaService twoStep;
    private final AccountRequestThrottle accountRequestThrottle;
    private final ContactChangeNotifier contactChangeNotifier;
    private final WelcomeEmail welcomeEmail;

    public PhoneChangeService(UserRepository userRepository, PhoneChangeSessionRepository sessionRepository,
                               PhoneVerificationProvider phoneVerificationProvider, AuditService auditService,
                               RefreshTokenService refreshTokenService, GoogleReauthVerifier googleReauthVerifier,
                               AccountRequestThrottle accountRequestThrottle,
                               ContactChangeNotifier contactChangeNotifier,
                               AdminMfaService twoStep, WelcomeEmail welcomeEmail) {
        this.userRepository = userRepository;
        this.sessionRepository = sessionRepository;
        this.phoneVerificationProvider = phoneVerificationProvider;
        this.auditService = auditService;
        this.refreshTokenService = refreshTokenService;
        this.googleReauthVerifier = googleReauthVerifier;
        this.twoStep = twoStep;
        this.accountRequestThrottle = accountRequestThrottle;
        this.contactChangeNotifier = contactChangeNotifier;
        this.welcomeEmail = welcomeEmail;
    }

    /** Step 1: check who is asking (see this class's own doc comment), then validate the requested
     *  number and open a session. The identity check runs first, so a session that cannot prove
     *  itself also cannot use the "already registered" answer below to test which numbers have
     *  accounts. Rejects a number identical to the
     *  one already on file (nothing to change) and one already claimed by another account in this
     *  scope (existsByPhoneNumberAndAccountScope -- the same check AuthService.createUserRecord
     *  applies at registration). That check is necessarily check-then-act: the authoritative
     *  backstop against a genuine race (another account claiming this exact number between start()
     *  and complete()) is the DB's own uq_users_phone_scope index, enforced when complete() saves
     *  the user row, and GlobalExceptionHandler.handleDataIntegrityViolation already turns that
     *  into a clean 409 -- its own doc comment names "the V52 scoped email/phone indexes" as a
     *  case it covers. No bespoke re-check is needed at verifyOtp() or complete() for the same
     *  reason none exists at registration beyond the DB constraint itself. */
    @Transactional(noRollbackFor = ApiException.class)
    public StartResponse start(UUID userId, StartRequest request, UUID loginSessionId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "We couldn't find your account. Please sign in again."));
        requireActiveAccount(user);
        PhoneChangeSession.ReauthMethod reauthMethod = proveWhoIsAsking(user, request, loginSessionId);
        // Bug fix (review): this used to unconditionally reject a null/blank phoneNumber as
        // "shouldn't be reachable in practice" -- true for the original registration flow (phone
        // number is required there), false since AuthService.createGoogleUserRecord shipped: a
        // Google Sign-In account starts with NO phone number at all, by design, and VerifyPhone.tsx
        // routes exactly that account here to set one for the first time. This method now doubles
        // as "set" as well as "change" -- the two are the same operation from this service's own
        // point of view (open a session, prove control of the requested number, commit it).
        boolean hasNoNumberYet = user.getPhoneNumber() == null || user.getPhoneNumber().isBlank();

        String newPhoneNumber = PhoneNumbers.normalize(request.newPhoneNumber());
        // No separate hasNoNumberYet check needed here: PhoneNumbers.sameNumber() already returns
        // false whenever either side is null or blank (see its own doc comment), so a first-time
        // number is never mistaken for "the same as" a phone number that doesn't exist yet.
        if (PhoneNumbers.sameNumber(newPhoneNumber, user.getPhoneNumber())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "That's already the number on your account.");
        }
        if (userRepository.existsByPhoneNumberAndAccountScope(newPhoneNumber, user.getAccountScope())) {
            auditService.record(userId, "PHONE_CHANGE_REJECTED_DUPLICATE", "User", userId);
            throw new ApiException(ErrorCode.AUTH_PHONE_ALREADY_REGISTERED);
        }

        Instant now = Instant.now();
        PhoneChangeSession session = new PhoneChangeSession();
        session.setUserId(userId);
        session.setStatus(PhoneChangeSession.Status.STARTED);
        // "" not null: current_phone_number is NOT NULL at the DB level (see this table's own
        // migration), and there genuinely is no prior number to record for a first-time set --
        // an honest empty value for "there wasn't one," not a fabricated placeholder. Never read
        // back anywhere in this codebase beyond this entity's own getter, so an empty string here
        // carries no risk of ever being displayed or compared as if it were a real number.
        session.setCurrentPhoneNumber(hasNoNumberYet ? "" : user.getPhoneNumber());
        session.setRequestedPhoneNumber(newPhoneNumber);
        session.setExpiresAt(now.plusSeconds(sessionTtlMinutes * 60));
        session.setReauthMethod(reauthMethod);
        session.setLoginSessionId(loginSessionId);
        session = sessionRepository.save(session);
        // One change in progress per account: starting again ends whatever was left half-done, so
        // an abandoned session cannot be picked up later.
        sessionRepository.expireOtherInProgress(userId, session.getId());

        auditService.record(userId, "PHONE_CHANGE_STARTED", "User", userId,
                Map.of("reauthMethod", reauthMethod.name()));

        return new StartResponse(session.getId().toString(), PhoneMasking.mask(newPhoneNumber));
    }

    /**
     * Decides whether this request has shown who is asking, and how. Throws when it has not.
     *
     * <p>A verified number, or any request that sends a credential, goes through
     * {@link GoogleReauthVerifier}: a credential that was sent and is wrong is always a refusal,
     * never a reason to fall back to the recent-sign-in rule. Only an account with no verified
     * number, sending no credential, is judged on how long ago it signed in.
     */
    private PhoneChangeSession.ReauthMethod proveWhoIsAsking(User user, StartRequest request, UUID loginSessionId) {
        UUID userId = user.getId();
        if (loginSessionId == null) {
            // An access token with no session id predates session ids. There is nothing to bind
            // the change to, and nothing to measure a sign-in time from.
            auditService.record(userId, "PHONE_CHANGE_REAUTH_REQUIRED", "User", userId, Map.of("reason", "no_session"));
            throw new ApiException(ErrorCode.AUTH_REAUTH_REQUIRED, SIGN_IN_AGAIN_MESSAGE);
        }
        boolean hasVerifiedNumber = user.isPhoneVerified()
                && user.getPhoneNumber() != null && !user.getPhoneNumber().isBlank();
        boolean credentialSent = notBlank(request.currentPassword()) || notBlank(request.googleIdToken())
                || notBlank(request.appleIdToken());

        if (hasVerifiedNumber && !credentialSent) {
            auditService.record(userId, "PHONE_CHANGE_REAUTH_REQUIRED", "User", userId, Map.of("reason", "no_credential"));
            throw new ApiException(ErrorCode.AUTH_REAUTH_REQUIRED, user.isGoogleAccount()
                    ? "Confirm your Google account to change your phone number."
                    : user.isAppleAccount()
                            ? "Confirm your Apple account to change your phone number."
                            : "Enter your current password to change your phone number.");
        }
        if (credentialSent) {
            // Counted per account before the credential is looked at, right or wrong, so the
            // answer to a guess cannot be had once the allowance is spent. The route's own limit
            // is per network address and would not stop guesses spread over many.
            if (accountRequestThrottle.phoneChangeProofsExceeded(userId)) {
                auditService.record(userId, "PHONE_CHANGE_REAUTH_FAILED", "User", userId, Map.of("reason", "too_many_attempts"));
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,
                        "Too many attempts to change this phone number. Please wait a while and try again.");
            }
            if (!googleReauthVerifier.verify(user, request.currentPassword(), request.googleIdToken(), request.appleIdToken())) {
                auditService.record(userId, "PHONE_CHANGE_REAUTH_FAILED", "User", userId);
                throw new ApiException(HttpStatus.BAD_REQUEST, user.isGoogleAccount()
                        ? "We couldn't verify your Google account. Please try again."
                        : user.isAppleAccount()
                                ? "We couldn't verify your Apple account. Please try again."
                                : "That's not your current password. Please try again.");
            }
            // FYN-17: with two-step on, also a fresh first factor and a code.
            requireTwoStep(userId, request);
            return user.isGoogleAccount() ? PhoneChangeSession.ReauthMethod.GOOGLE
                    : user.isAppleAccount() ? PhoneChangeSession.ReauthMethod.APPLE
                    : PhoneChangeSession.ReauthMethod.PASSWORD;
        }
        Instant signedInAt = refreshTokenService.sessionStartedAt(userId, loginSessionId).orElse(null);
        Instant oldestAccepted = Instant.now().minusSeconds(recentSignInMinutes * 60);
        if (signedInAt == null || signedInAt.isBefore(oldestAccepted)) {
            auditService.record(userId, "PHONE_CHANGE_REAUTH_REQUIRED", "User", userId, Map.of("reason", "sign_in_not_recent"));
            throw new ApiException(ErrorCode.AUTH_REAUTH_REQUIRED, SIGN_IN_AGAIN_MESSAGE);
        }
        // FYN-17: a recent sign-in alone is not enough with two-step on. With no credential sent,
        // this refuses with AUTH_REAUTH_REQUIRED, which the apps already answer by asking for one.
        requireTwoStep(userId, request);
        return PhoneChangeSession.ReauthMethod.FRESH_SIGN_IN;
    }

    private void requireTwoStep(UUID userId, StartRequest request) {
        twoStep.requireTwoStepForAccountChange(userId, new AdminMfaService.StepUp(request.currentPassword(),
                request.googleIdToken(), request.appleIdToken()), request.twoStepCode(), "phone_change");
    }

    private static final String SIGN_IN_AGAIN_MESSAGE =
            "For your security, sign out and sign in again, then set your phone number.";

    private static boolean notBlank(String value) {
        return value != null && !value.isBlank();
    }

    /**
     * A session may only be continued if it recorded who started it, and only from the sign-in
     * session that started it. Refusing ends the session, so a second try cannot succeed either.
     * The first half is what stops a change begun before FYN-19 (no proof recorded) from finishing
     * after it.
     */
    private void requireProvenSession(PhoneChangeSession session, UUID loginSessionId) {
        boolean proven = session.getReauthMethod() != null && session.getLoginSessionId() != null;
        if (proven && session.getLoginSessionId().equals(loginSessionId)) {
            return;
        }
        endSession(session, proven ? "other_sign_in_session" : "no_proof_recorded");
        throw new ApiException(HttpStatus.BAD_REQUEST, START_AGAIN_MESSAGE);
    }

    private void endSession(PhoneChangeSession session, String reason) {
        session.setStatus(PhoneChangeSession.Status.EXPIRED);
        sessionRepository.save(session);
        auditService.record(session.getUserId(), "PHONE_CHANGE_REJECTED", "User", session.getUserId(),
                Map.of("reason", reason));
    }

    private static final String START_AGAIN_MESSAGE =
            "This phone number change can't be continued. Please start again.";

    /** Step 2: verify the Firebase ID token proves control of THIS session's requested number, not
     *  the account's existing one -- the one point this flow actually differs from
     *  PasswordChangeService.verifyOtp() in substance, not just naming. By the time a token exists
     *  at all, Firebase has already confirmed the code client-side; a wrong code never produces one
     *  to send here in the first place. */
    @Transactional(noRollbackFor = ApiException.class)
    public VerifyOtpResponse verifyOtp(UUID userId, VerifyOtpRequest request, UUID loginSessionId) {
        PhoneChangeSession session = loadActiveSession(userId, request.sessionId(), PhoneChangeSession.Status.STARTED,
                "This step is already done or has expired. Please start again.");
        requireProvenSession(session, loginSessionId);
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "We couldn't find your account. Please sign in again."));
        requireActiveAccount(user);

        PhoneVerificationProvider.VerifiedPhone proof = phoneVerificationProvider.verifyPhone(request.firebaseIdToken());
        String verifiedPhone = proof.phoneNumber();
        if (!PhoneNumbers.sameNumber(verifiedPhone, session.getRequestedPhoneNumber())) {
            auditService.record(userId, "INVALID_OTP", "User", userId);
            throw new ApiException(HttpStatus.BAD_REQUEST, "The verified phone number doesn't match the number you're trying to change to.");
        }
        phoneVerificationProvider.spend(proof); // FYN-09: once only

        session.setOtpVerifiedAt(Instant.now());
        session.setStatus(PhoneChangeSession.Status.OTP_VERIFIED);
        session.setVerificationProvider(ProviderType.FIREBASE);
        session.setVerifiedPhoneNumber(verifiedPhone);
        sessionRepository.save(session);

        auditService.record(userId, "PHONE_CHANGE_OTP_VERIFIED", "User", userId);
        return new VerifyOtpResponse("Verified.");
    }

    /** Step 3: commit the new number. Only reachable once the session itself shows OTP_VERIFIED --
     *  server-side state, not a client-supplied flag. Also marks the account phoneVerified -- the
     *  OTP that just ran proved control of this exact number, which is the same fact
     *  AuthService.verifyPhoneWithFirebase records that flag for.
     *
     *  Idempotency: a session that's already COMPLETED (the frontend retried after a timeout or
     *  network hiccup without ever seeing the first response) returns the same outcome again
     *  rather than re-running the side effects -- a second PHONE_NUMBER_CHANGED audit entry for one
     *  user action, or a second (redundant but harmless) write. Same pattern as
     *  PasswordChangeService.complete(). */
    @Transactional(noRollbackFor = ApiException.class)
    public CompleteResponse complete(UUID userId, CompleteRequest request, UUID currentSessionId) {
        // The account row is locked before anything is read, so two completions for one account
        // run one after the other and the second reads what the first left: its own session
        // already COMPLETED (a retry), or a number that is no longer the one it set out to replace.
        User user = userRepository.findByIdForUpdate(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "We couldn't find your account. Please sign in again."));
        PhoneChangeSession session = resolveSession(userId, request.sessionId());

        if (session.getStatus() == PhoneChangeSession.Status.COMPLETED) {
            return new CompleteResponse(COMPLETE_MESSAGE, session.getRequestedPhoneNumber());
        }
        if (session.getStatus() != PhoneChangeSession.Status.OTP_VERIFIED) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Verify the code sent to your new number before completing this change.");
        }

        requireProvenSession(session, currentSessionId);
        // Deliberately after the COMPLETED-session idempotency check above, not before -- a
        // session that already succeeded must keep returning its original outcome even if the
        // account's status changed afterward. Same ordering PasswordChangeService.complete() uses,
        // for the same reason.
        requireActiveAccount(user);
        requireNothingMovedSinceStart(user, session);

        Instant now = Instant.now();
        String replacedNumber = user.getPhoneNumber();
        boolean replacedNumberWasVerified = user.isPhoneVerified();
        user.setPhoneNumber(session.getRequestedPhoneNumber());
        user.setPhoneVerified(true);
        user.setUpdatedAt(now);
        userRepository.save(user);

        session.setStatus(PhoneChangeSession.Status.COMPLETED);
        session.setCompletedAt(now);
        sessionRepository.save(session);
        sessionRepository.expireOtherInProgress(userId, session.getId());

        // Phase 3.5 (session invalidation audit) -- unconditional: the number that signs this
        // account in has just changed, so every other session ends. Only here, once the new number
        // is written: ending them any earlier would sign the owner out of their other devices for
        // a change that might never finish. Current device spared, same as password change, which
        // has ended the others unconditionally too since audit F-04. requireProvenSession above
        // already refused a null currentSessionId, so "the others" is never "all of them".
        refreshTokenService.revokeAllOtherSessionsForUser(userId, currentSessionId);

        auditService.record(userId, "PHONE_NUMBER_CHANGED", "User", userId,
                Map.of("method", "firebase", "reauthMethod", session.getReauthMethod().name()));
        // FYN-20. The code that confirmed this change went to the new number, so the account's
        // email address and the number being replaced are told here. Sent once the change has
        // committed; a retry of a completed session returns above and sends nothing more.
        contactChangeNotifier.phoneChanged(userId, user.getEmail(), replacedNumber, replacedNumberWasVerified,
                session.getRequestedPhoneNumber(), now);
        // A Google or Apple sign-up adds its first number here. Later changes find it already sent.
        welcomeEmail.phoneVerified(user);

        return new CompleteResponse(COMPLETE_MESSAGE, session.getRequestedPhoneNumber());
    }

    private static final String COMPLETE_MESSAGE = "Your phone number has been updated.";

    /**
     * The proof given at {@link #start} was about the account as it stood then. If the account has
     * moved since, the proof no longer covers what this session would do, and the session ends:
     * <ul>
     *   <li>the number on the account is not the one this change set out to replace (another
     *       change finished first);</li>
     *   <li>the password changed after this session was started;</li>
     *   <li>the session was allowed on a recent sign-in alone, and the account's number has since
     *       become verified -- that rule is for set-up only.</li>
     * </ul>
     */
    private void requireNothingMovedSinceStart(User user, PhoneChangeSession session) {
        boolean accountHasNumber = user.getPhoneNumber() != null && !user.getPhoneNumber().isBlank();
        boolean sessionSawNumber = !session.getCurrentPhoneNumber().isBlank();
        boolean sameNumberAsAtStart = accountHasNumber == sessionSawNumber
                && (!accountHasNumber || PhoneNumbers.sameNumber(user.getPhoneNumber(), session.getCurrentPhoneNumber()));
        String moved = null;
        if (!sameNumberAsAtStart) {
            moved = "number_changed_since_start";
        } else if (user.getPasswordChangedAt() != null && user.getPasswordChangedAt().isAfter(session.getCreatedAt())) {
            moved = "password_changed_since_start";
        } else if (session.getReauthMethod() == PhoneChangeSession.ReauthMethod.FRESH_SIGN_IN
                && accountHasNumber && user.isPhoneVerified()) {
            moved = "number_verified_since_start";
        }
        if (moved != null) {
            endSession(session, moved);
            throw new ApiException(HttpStatus.BAD_REQUEST, START_AGAIN_MESSAGE);
        }
    }

    /** Same guard PasswordChangeService applies at every step, for the identical reason: a
     *  suspended/deactivated/pending-deletion account's own still-valid JWT (issued before the
     *  status change; JWTs aren't revoked, only the refresh token that would renew them) must not
     *  be usable to change the phone number out from under an account that is locked out or that
     *  its own owner just stepped away from -- and a hijacked phone number is a worse outcome here
     *  than most fields this guard already protects, since it can be used to intercept a future
     *  password reset. */
    private void requireActiveAccount(User user) {
        if (user.isSuspended()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Your account is suspended. Contact support for help.");
        }
        if (user.isDeactivated()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Your account is deactivated. Sign in to reactivate it.");
        }
        if (user.isPendingDeletion() || user.isDeleted()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Your account is being deleted, so this can't be done. Contact support if you need help.");
        }
    }

    /** Shared by verifyOtp() and complete() -- both need the same "does this session belong to
     *  this user, is it in the right state, and has it expired" checks. Mirrors
     *  PasswordChangeService's identically-named helper. */
    private PhoneChangeSession loadActiveSession(UUID userId, String rawSessionId,
                                                  PhoneChangeSession.Status requiredStatus, String wrongStateMessage) {
        PhoneChangeSession session = resolveSession(userId, rawSessionId);
        if (session.getStatus() != requiredStatus) {
            throw new ApiException(HttpStatus.BAD_REQUEST, wrongStateMessage);
        }
        return session;
    }

    /** Looks up the session and lazily transitions it to EXPIRED if its TTL has passed. Mirrors
     *  PasswordChangeService's identically-named helper, including the same reasoning for never
     *  re-deriving a COMPLETED session into EXPIRED. */
    private PhoneChangeSession resolveSession(UUID userId, String rawSessionId) {
        UUID sessionId;
        try {
            sessionId = UUID.fromString(rawSessionId);
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "This mobile number change can't continue. Please start again.");
        }
        PhoneChangeSession session = sessionRepository.findByIdAndUserId(sessionId, userId)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "This mobile number change can't continue. Please start again."));

        boolean stillInProgress = session.getStatus() == PhoneChangeSession.Status.STARTED
                || session.getStatus() == PhoneChangeSession.Status.OTP_VERIFIED;
        if (stillInProgress && session.isExpired()) {
            session.setStatus(PhoneChangeSession.Status.EXPIRED);
            sessionRepository.save(session);
        }
        if (session.getStatus() == PhoneChangeSession.Status.EXPIRED) {
            auditService.record(userId, "SESSION_EXPIRED", "User", userId);
            throw new ApiException(HttpStatus.BAD_REQUEST, "This mobile number change took too long and has expired. Please start again.");
        }
        return session;
    }
}
