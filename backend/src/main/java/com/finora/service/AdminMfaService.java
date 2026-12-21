package com.finora.service;

import com.finora.config.RequestMetadata;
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
import com.finora.security.crypto.EncryptionService;
import com.finora.security.mfa.TotpGenerator;
import com.finora.util.AfterCommit;
import com.finora.util.PhoneNumbers;
import com.finora.util.TokenHasher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.UUID;
import java.util.concurrent.Executor;

/**
 * SEC-03 (docs/quality/bug-reports/2026-08-19-security-review-findings.md). Opt-in TOTP MFA for
 * {@code SCOPE_ADMIN} accounts -- see V98's migration comment for the schema and the three-table
 * split, and {@link TotpGenerator} for the algorithm itself.
 *
 * <h2>Opt-in by default; mandatory when {@code app.admin-mfa.enforced} is on</h2>
 *
 * The finding this closes is real (a phished or reused admin password is otherwise a full,
 * single-factor account takeover). Enrolment was first shipped opt-in, because forcing it on the
 * moment it deployed would have risked locking the only admin an installation has out of the
 * portal. That risk is now handled by an explicit rollout order rather than by leaving it optional:
 * with {@code app.admin-mfa.enforced} off (the default) an admin who never enrolls is exactly where
 * they were; with it on, {@code AdminMfaEnrollmentFilter} refuses every request from an admin-scope
 * account that has not enrolled except the enrolment screens themselves, so the admin is walked
 * through enrolment rather than locked out. Recovery for an admin who has lost both their
 * authenticator and their recovery codes is a documented operator procedure, not a code path:
 * docs/security/admin-mfa-recovery.md.
 *
 * <h2>Why a challenge-token second step, not a second field on {@code login()}'s own response</h2>
 *
 * The password half of login is unconditionally weaker than intended if the response to a
 * correct-password-wrong-or-missing-code request looks any different (in shape, timing, or
 * detail) from a genuinely wrong password -- so a correct password against an MFA-enabled account
 * gets exactly the same treatment {@code AUTH_ACCOUNT_DEACTIVATED} already established for
 * "password was right, one more step remains": a distinguishable error code carrying a short-lived
 * opaque token in {@code ApiException}'s details map, consumed by a separate endpoint. See
 * {@code AuthService.login()}'s own MFA branch and {@code ErrorCode.AUTH_MFA_REQUIRED}.
 */
@Service
public class AdminMfaService {

    private static final Logger log = LoggerFactory.getLogger(AdminMfaService.class);

    private static final String ISSUER = "Fynora Admin";
    /** FYN-17. What a customer's authenticator app shows the account as. */
    private static final String CUSTOMER_ISSUER = "Fynora";
    /** FYN-17. How recently a Google or Apple token must have been issued to count as a fresh
     *  sign-in for a two-step change. A password is fresh by being typed. */
    public static final java.time.Duration STEP_UP_MAX_AGE = java.time.Duration.ofMinutes(5);
    /** FYN-17. A customer's started-but-unconfirmed enrolment stops being confirmable after this. */
    static final java.time.Duration PENDING_ENROLMENT_TTL = java.time.Duration.ofMinutes(15);
    private static final int RECOVERY_CODE_COUNT = 10;
    private static final int CHALLENGE_TTL_MINUTES = 5;

    /** Wrong codes one challenge tolerates before it is consumed. A TOTP is six digits with about
     *  three codes valid at any moment, so an uncapped challenge was worth ~3-in-a-million per
     *  guess for its whole five-minute life -- fine against one IP behind the rate limit, not
     *  against many. Five matches the email-OTP cap; the admin re-enters the password for a
     *  fresh challenge. */
    static final int CHALLENGE_MAX_ATTEMPTS = 5;

    /** FYN-17. Wrong codes one account tolerates within {@link #ACCOUNT_FAILURE_WINDOW}, across
     *  all of its challenges, before two-step sign-in is paused for {@link #PAUSE_FOR}. The
     *  per-challenge cap alone did not bound guessing, because every fresh challenge (one correct
     *  first step away) brought five more. */
    static final int ACCOUNT_MAX_FAILURES = 10;
    static final java.time.Duration ACCOUNT_FAILURE_WINDOW = java.time.Duration.ofHours(1);
    static final java.time.Duration PAUSE_FOR = java.time.Duration.ofHours(1);

    /**
     * Off by default so a bare boot (tests, local dev) is unaffected; production sets
     * ADMIN_MFA_ENABLED=true. The admin portal has the enrolment, verification and recovery
     * screens. See {@link #requireFeatureEnabled()} for how every entry point below defers to
     * this, and {@code AuthService.login()}/{@code completeMfaLogin()} for the same gate on the
     * login side.
     */
    @Value("${app.admin-mfa.enabled:false}")
    private boolean featureEnabled;

    /**
     * Whether enrolment is mandatory for every admin-scope account (CASA 3.3.1). Only takes effect
     * together with {@link #featureEnabled}. See {@code AdminMfaEnrollmentFilter} for the
     * enforcement and application.yml for the rollout order.
     */
    @Value("${app.admin-mfa.enforced:false}")
    private boolean enforced;

    /**
     * FYN-17. Whether customers may turn two-step sign-in on. Off until the website and phone app
     * can both show the code step: a customer who enrolled on the website and then opened an older
     * phone app would otherwise be asked for a code that app cannot take.
     */
    @Value("${app.customer-mfa.enrollment-enabled:false}")
    private boolean customerEnrollmentEnabled;

    /**
     * FYN-17. The emergency switch, for a production outage of the code step only. On (the
     * default) a customer who turned two-step on is asked for the code at every sign-in. Off,
     * their sign-ins go through without it, and every one is logged, audited and emailed to the
     * customer ({@link SecondStep#SKIPPED_BY_SWITCH}). Never affects admins.
     */
    @Value("${app.customer-mfa.enforced:true}")
    private boolean customerEnforced = true; // safe side even where @Value never runs

    /** What a sign-in must do about the second step for one account (FYN-17). */
    public enum SecondStep {
        /** Two-step is off for this account (or, for an admin, the admin feature is off). */
        NONE,
        /** Ask for the code before any session or account-status answer. */
        REQUIRED,
        /** A customer with two-step on, while the emergency switch is off: sign in, and tell them. */
        SKIPPED_BY_SWITCH
    }

    private final AdminTotpCredentialRepository credentialRepository;
    private final AdminMfaRecoveryCodeRepository recoveryCodeRepository;
    private final AdminMfaChallengeRepository challengeRepository;
    private final UserRepository userRepository;
    private final EncryptionService encryptionService;
    private final GoogleReauthVerifier googleReauthVerifier;
    private final AuditService auditService;
    private final EmailProvider emailProvider;
    private final RequestMetadata requestMetadata;
    private final Executor authEmailExecutor;
    private final RefreshTokenService refreshTokenService;
    private final PhoneVerificationProvider phoneVerificationProvider;
    private final SecureRandom secureRandom = new SecureRandom();

    public AdminMfaService(AdminTotpCredentialRepository credentialRepository,
                            AdminMfaRecoveryCodeRepository recoveryCodeRepository,
                            AdminMfaChallengeRepository challengeRepository,
                            UserRepository userRepository,
                            EncryptionService encryptionService,
                            GoogleReauthVerifier googleReauthVerifier,
                            AuditService auditService,
                            EmailProvider emailProvider,
                            RequestMetadata requestMetadata,
                            @Qualifier("authEmailExecutor") Executor authEmailExecutor,
                            RefreshTokenService refreshTokenService,
                            PhoneVerificationProvider phoneVerificationProvider) {
        this.credentialRepository = credentialRepository;
        this.recoveryCodeRepository = recoveryCodeRepository;
        this.challengeRepository = challengeRepository;
        this.userRepository = userRepository;
        this.encryptionService = encryptionService;
        this.googleReauthVerifier = googleReauthVerifier;
        this.auditService = auditService;
        this.emailProvider = emailProvider;
        this.requestMetadata = requestMetadata;
        this.authEmailExecutor = authEmailExecutor;
        this.refreshTokenService = refreshTokenService;
        this.phoneVerificationProvider = phoneVerificationProvider;
    }

    /** Single source of truth for whether the feature is reachable at all -- {@code
     *  AuthService.login()}/{@code completeMfaLogin()} defer to this rather than keeping their
     *  own copy of the same {@code app.admin-mfa.enabled} property, so the two can never
     *  disagree about it. */
    public boolean isFeatureEnabled() {
        return featureEnabled;
    }

    /** True when an admin-scope account must have finished MFA enrolment before it may use anything
     *  but the enrolment screens. Requires the feature itself to be on: enforcing a feature whose
     *  endpoints answer "not available" would lock every admin out with no way to comply. */
    public boolean isEnforced() {
        return featureEnabled && enforced;
    }

    /** FYN-17. Whether customers may start enrolment; see {@link #customerEnrollmentEnabled}. */
    public boolean isCustomerEnrollmentEnabled() {
        return customerEnrollmentEnabled;
    }

    /**
     * FYN-17. The one rule every sign-in method follows, through {@code AuthService.completeSignIn}.
     * An admin needs the code when the admin feature is on and they finished enrolment (the rule
     * sign-in already had). A customer needs it when they finished enrolment, unless the emergency
     * switch is off. Only a finished enrolment counts: a scanned but unconfirmed secret protects
     * nothing.
     *
     * <p>Deliberately not {@code @Transactional(readOnly = true)}: callers are sign-in methods with
     * writes of their own in flight, and a read-only method joining their transaction can switch
     * its flush mode off. The repository call carries its own transaction when there is none.
     */
    public SecondStep secondStepFor(User user) {
        if (!credentialRepository.existsByUserIdAndEnabledTrue(user.getId())) {
            return SecondStep.NONE;
        }
        if (User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope())) {
            return featureEnabled ? SecondStep.REQUIRED : SecondStep.NONE;
        }
        return customerEnforced ? SecondStep.REQUIRED : SecondStep.SKIPPED_BY_SWITCH;
    }

    /** Whether this account has a FINISHED enrolment. Unlike {@link #isEnabled} this does not go
     *  through {@link #requireFeatureEnabled}: the enforcement filter asks it only after
     *  {@link #isEnforced} has already said the feature is on, and a filter must not throw. */
    @Transactional(readOnly = true)
    public boolean isEnrolled(UUID userId) {
        return credentialRepository.existsByUserIdAndEnabledTrue(userId);
    }

    /** Every public entry point below calls this first, including {@link #isEnabled} -- the
     *  point is not just to stop new enrollment while the flag is off, it's that NOTHING about
     *  this feature responds normally, {@code /admin-mfa/status} included, so a direct caller
     *  gets an unambiguous "not available" rather than a status page that quietly looks usable. */
    private void requireFeatureEnabled() {
        if (!featureEnabled) {
            throw new ApiException(ErrorCode.AUTH_MFA_NOT_AVAILABLE);
        }
    }

    @Transactional(readOnly = true)
    public boolean isEnabled(UUID userId) {
        requireFeatureEnabled();
        return credentialRepository.findByUserId(userId).map(AdminTotpCredential::isEnabled).orElse(false);
    }

    /**
     * Starts (or restarts) enrollment. A fresh secret every call, deliberately: re-enrolling
     * (e.g. after losing the authenticator app before ever confirming) must not resume with a
     * secret whose QR code the user already failed to use. Overwrites any existing NOT-YET-enabled
     * row for this user; refuses outright if MFA is already {@link AdminTotpCredential#isEnabled}
     * -- disable() first, so there is never a moment where a fresh, unconfirmed secret has quietly
     * replaced a working one still protecting real logins.
     */
    @Transactional
    public EnrollResponse beginEnrollment(UUID userId) {
        requireFeatureEnabled();
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));

        credentialRepository.findByUserId(userId).ifPresent(existing -> {
            if (existing.isEnabled()) {
                throw new ApiException(HttpStatus.CONFLICT,
                        "MFA is already enabled on this account. Disable it before re-enrolling.");
            }
            credentialRepository.delete(existing);
        });

        String secret = TotpGenerator.generateSecret();
        AdminTotpCredential credential = new AdminTotpCredential();
        credential.setUserId(userId);
        credential.storeSecret(encryptionService.encrypt(secret));
        credentialRepository.save(credential);

        return new EnrollResponse(secret, TotpGenerator.provisioningUri(secret, ISSUER, user.getEmail()));
    }

    /**
     * Proves the enrollment actually works before it starts protecting logins. On success, mints
     * and returns {@link #RECOVERY_CODE_COUNT} single-use backup codes -- this is the only moment
     * they are ever available in the clear (only hashes are persisted, see
     * {@link AdminMfaRecoveryCode}), so losing them means generating a fresh set replaces the old.
     *
     * @param actingAdminId who actually performed the action, written into the audit metadata as
     *        {@code "actorId"} -- same convention {@code AccountService.create()} uses. Always
     *        equal to {@code userId} here: {@code AdminMfaController} is this method's only
     *        caller and is self-service-only (see its own doc comment), with no admin-proxy path
     *        onto another account's MFA. Threaded as a real parameter rather than read from
     *        {@code userId} a second time inside this method, so the caller's identity is visible
     *        at the call site and this stays correct by construction if an admin-proxy path is
     *        ever added later.
     */
    @Transactional
    public ConfirmResponse confirm(UUID userId, String code, UUID actingAdminId) {
        requireFeatureEnabled();
        AdminTotpCredential credential = credentialRepository.findByUserId(userId)
                .filter(c -> !c.isEnabled())
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST,
                        "No pending MFA enrollment for this account. Start enrollment first."));

        String secret = encryptionService.decrypt(credential.secret());
        // Counts as a use: the code typed here must not also open the very next login.
        if (!acceptTotp(userId, credential, secret, code)) {
            throw new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE);
        }

        credential.markEnabled();
        credentialRepository.save(credential);

        List<String> rawCodes = generateRecoveryCodes();
        recoveryCodeRepository.deleteByUserId(userId); // clears any leftover set from a prior enrollment
        for (String raw : rawCodes) {
            AdminMfaRecoveryCode entity = new AdminMfaRecoveryCode();
            entity.setUserId(userId);
            entity.setCodeHash(TokenHasher.sha256(raw));
            recoveryCodeRepository.save(entity);
        }

        auditService.record(userId, "ADMIN_MFA_ENABLED", "User", userId,
                Map.of("actorId", actingAdminId.toString()));
        return new ConfirmResponse(rawCodes);
    }

    /** Requires fresh proof of the account's own sign-in credential -- the same bar
     *  {@code UserAccountLifecycleService.deactivate} and password change already hold a
     *  security-downgrading action to, via the same {@link GoogleReauthVerifier} -- AND, when MFA
     *  is currently enabled, a live TOTP code or an unused recovery code. Removing MFA is exactly
     *  the downgrade enrolling it protected against: whoever can do this can turn a two-factor
     *  account back into a one-factor one, so it needs the same proof-of-possession of the second
     *  factor that {@link #confirm} required to turn it on, not password/re-auth alone -- password
     *  re-auth alone would mean a stolen live session plus the account password is enough to strip
     *  MFA with no TOTP secret or recovery code ever proven, undoing the protection MFA is meant to
     *  add against exactly that kind of session compromise. Skipped only when there is no enabled
     *  credential to protect (nothing for a second factor to guard).
     *
     *  @param actingAdminId see {@link #confirm}'s own doc comment -- same convention, same
     *         always-equal-to-userId guarantee, same reason. */
    @Transactional(noRollbackFor = ApiException.class)
    public void disable(UUID userId, String currentPassword, String googleIdToken, String appleIdToken, String code, UUID actingAdminId) {
        requireFeatureEnabled();
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        if (!googleReauthVerifier.verify(user, currentPassword, googleIdToken, appleIdToken)) {
            // 400, not 401: see wrongCodeOnASignedInRoute.
            throw new ApiException(HttpStatus.BAD_REQUEST, "Current credential could not be verified.");
        }

        // FYN-17. This is a code check too, so it shares sign-in's per-account count and pause:
        // otherwise someone holding a session and the password could guess codes here without
        // limit (no rate limit covers this endpoint), and a right code would lift a pause. Locked
        // like verifyChallenge, so the count stays exact.
        Optional<AdminTotpCredential> enabledCredential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled);
        if (enabledCredential.isPresent()) {
            requireSecondFactor(userId, enabledCredential.get(), code, actingAdminId, true);
        }

        credentialRepository.deleteByUserId(userId);
        recoveryCodeRepository.deleteByUserId(userId);
        challengeRepository.deleteByUserId(userId);
        auditService.record(userId, "ADMIN_MFA_DISABLED", "User", userId,
                Map.of("actorId", actingAdminId.toString()));
    }

    /**
     * Called by {@code AuthService.login()} once the password has already checked out for an
     * MFA-enabled account. The raw token travels to the client in {@code ApiException}'s details
     * map (never logged, never persisted) -- only its hash is stored, same convention as every
     * other opaque server-side token in this codebase (password reset, reactivation).
     */
    @Transactional
    public String issueChallenge(UUID userId) {
        String rawToken = generateOpaqueToken();
        AdminMfaChallenge challenge = new AdminMfaChallenge();
        challenge.setUserId(userId);
        challenge.setTokenHash(TokenHasher.sha256(rawToken));
        challenge.setExpiresAt(Instant.now().plusSeconds(CHALLENGE_TTL_MINUTES * 60L));
        challengeRepository.save(challenge);
        return rawToken;
    }

    /**
     * Resolves a challenge token to the user it belongs to, accepting either a live TOTP code or
     * an unused recovery code -- checked in that order, since a TOTP code is the expected path and
     * a recovery code is the fallback for "I don't have my authenticator." Consumes the challenge
     * (and, if that branch matched, the recovery code) on success so neither can be replayed.
     *
     * @return the authenticated user's id
     * @throws ApiException {@code AUTH_MFA_INVALID_CODE} for every failure mode alike (expired,
     *         already-used, or unknown challenge token; wrong TOTP code; wrong or already-used
     *         recovery code) -- distinguishing them would tell a guesser which part of their guess
     *         was closer, the same reasoning {@code AUTH_INVALID_CREDENTIALS} already applies.
     */
    @Transactional(noRollbackFor = ApiException.class)
    public UUID verifyChallenge(String rawChallengeToken, String code) {
        String tokenHash = TokenHasher.sha256(rawChallengeToken);
        // FYN-17. Locks in a fixed order, both held until this transaction ends: the account's
        // credential, then the challenge. The credential lock makes every code check for one
        // account run one at a time, which is what keeps the per-account count of wrong codes
        // exact; the challenge lock makes a challenge give at most one session. Owner first, by a
        // scalar query, because the credential has to be locked before the challenge is read.
        UUID userId = challengeRepository.findUserIdByTokenHash(tokenHash)
                .orElseThrow(() -> new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE));
        AdminTotpCredential credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled)
                .orElseThrow(() -> new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE));
        Instant now = Instant.now();
        Instant pausedUntil = credential.getPausedUntil();
        if (pausedUntil != null && now.isBefore(pausedUntil)) {
            // Refused before the challenge or the code is even looked at, and not counted: a
            // pause that every guess extended would let a guesser keep the owner out for as long
            // as they liked. Every request during a pause gets this same answer.
            throw new ApiException(ErrorCode.AUTH_MFA_PAUSED);
        }

        AdminMfaChallenge challenge = challengeRepository.findByTokenHashForUpdate(tokenHash)
                .filter(c -> c.getUsedAt() == null)
                .filter(c -> c.getExpiresAt().isAfter(now))
                .orElseThrow(() -> new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE));
        if (pausedUntil != null && challenge.getCreatedAt().isBefore(pausedUntil)) {
            // A challenge from before (or during) the last pause is dead once it ends. Without
            // this, challenges collected in the pause's last minutes would each bring five guesses
            // that the count below, which starts at the pause's end, never sees.
            throw new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE);
        }

        if (!verifyMfaCode(userId, credential, code, userId)) {
            // Count the miss against the challenge and consume it at the cap: the challenge token
            // is what a guesser holds, so it runs out first. The write has to survive the
            // ApiException, hence noRollbackFor on this method and on
            // AuthService.completeMfaLogin, the same shape AuthService.login uses for
            // failed_login_attempts.
            challenge.recordFailedAttempt();
            if (challenge.getAttemptCount() >= CHALLENGE_MAX_ATTEMPTS) {
                challenge.markUsed();
                auditService.record(userId, "ADMIN_MFA_CHALLENGE_EXHAUSTED", "User", userId,
                        java.util.Map.of("attempts", challenge.getAttemptCount()));
            }
            challengeRepository.saveAndFlush(challenge);

            // Then against the account, across every challenge it has had in the window (FYN-17).
            throw refusalAfterWrongCode(userId, credential, challenge, now, userId);
        }

        challenge.markUsed();
        challengeRepository.save(challenge);
        return userId;
    }

    /**
     * Counts a wrong code against the account (FYN-17) and returns the exception to throw: the
     * pause, if this was the {@link #ACCOUNT_MAX_FAILURES}th within the window, otherwise an
     * ordinary wrong-code refusal. The window starts at the end of the last pause, if that is
     * later, so the failures that caused one pause never count toward the next. The caller holds
     * the credential's row lock and has already flushed this failure, so the count is exact.
     */
    private ApiException refusalAfterWrongCode(UUID userId, AdminTotpCredential credential,
                                                AdminMfaChallenge challenge, Instant now, UUID actingAdminId) {
        Instant countFrom = now.minus(ACCOUNT_FAILURE_WINDOW);
        Instant pausedUntil = credential.getPausedUntil();
        if (pausedUntil != null && pausedUntil.isAfter(countFrom)) countFrom = pausedUntil;
        long failures = challengeRepository.countFailedAttemptsSince(userId, countFrom);
        if (failures >= ACCOUNT_MAX_FAILURES) {
            pause(userId, credential, challenge, now, failures, actingAdminId);
            return new ApiException(ErrorCode.AUTH_MFA_PAUSED);
        }
        return new ApiException(ErrorCode.AUTH_MFA_INVALID_CODE);
    }

    /**
     * Pauses two-step sign-in for the account (FYN-17): every code is refused until
     * {@link #PAUSE_FOR} from now, right or wrong, and every challenge issued before the pause ends
     * stays dead after it. Records it and tells the owner, once per pause: no further failure is
     * counted while paused, so this runs at most once per pause period.
     */
    /**  @param actingAdminId whose wrong code tipped the count: {@code userId} itself from a
     *         sign-in, {@link #disable}'s own actor otherwise, same convention as {@link #confirm}. */
    private void pause(UUID userId, AdminTotpCredential credential, AdminMfaChallenge challenge, Instant now,
                       long failures, UUID actingAdminId) {
        Instant resumesAt = now.plus(PAUSE_FOR);
        credential.pauseUntil(resumesAt);
        credentialRepository.save(credential);
        if (challenge.getUsedAt() == null) {
            challenge.markUsed();
            challengeRepository.save(challenge);
        }
        log.warn("Two-step sign-in paused after {} wrong codes within the window (userId={})", failures, userId);
        auditService.record(userId, "MFA_PAUSED", "User", userId,
                Map.of("failures", failures, "resumesAt", resumesAt.toString(), "actorId", actingAdminId.toString()));
        notifyOwnerOfPause(userId, now, resumesAt);
    }

    /**
     * Emails the account owner that two-step sign-in was paused. Same rules as
     * {@code AuthService.notifyOwnerOfLockout}: a verified address only, the device and IP read on
     * the request thread, sent after commit on the auth email executor, the send itself audited.
     */
    private void notifyOwnerOfPause(UUID userId, Instant pausedAt, Instant resumesAt) {
        User user = userRepository.findById(userId).orElse(null);
        if (user == null || !user.isEmailVerified()) return;
        String email = user.getEmail();
        String device = requestMetadata.device();
        String ip = requestMetadata.ip();
        AfterCommit.run("two-step paused email", () -> authEmailExecutor.execute(() -> {
            EmailResult result = emailProvider.sendTwoStepPausedEmail(email, pausedAt, resumesAt, device, ip);
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", "two_step_paused", "provider", result.provider().name(), "success", result.success()));
        }));
    }

    /**
     * FYN-17. A customer with two-step on has just signed in without the code because the emergency
     * switch ({@code app.customer-mfa.enforced=false}) is off. Every such sign-in is logged at WARN,
     * audited, and emailed to the customer (verified address only, after commit), so a switch left
     * off by mistake cannot go unnoticed and the customer learns their account was opened without
     * the second step.
     */
    public void recordSecondStepSkipped(User user, String method) {
        log.warn("Two-step sign-in skipped for account {} by the emergency switch (method {})", user.getId(), method);
        auditService.record(user.getId(), "MFA_SKIPPED_BY_SWITCH", "User", user.getId(),
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("method", method))));
        if (!user.isEmailVerified()) return;
        UUID userId = user.getId();
        String email = user.getEmail();
        Instant signedInAt = Instant.now();
        String device = requestMetadata.device();
        String ip = requestMetadata.ip();
        AfterCommit.run("two-step skipped email", () -> authEmailExecutor.execute(() -> {
            EmailResult result = emailProvider.sendTwoStepSkippedEmail(email, signedInAt, device, ip);
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", "two_step_skipped", "provider", result.provider().name(), "success", result.success()));
        }));
    }

    // ---------------------------------------------------------------------------------------
    // FYN-17: customers. Admins keep /api/v1/admin-mfa and the methods above; these serve
    // /api/v1/mfa. Every change needs a fresh sign-in (STEP_UP_MAX_AGE), and turning two-step off
    // or replacing the recovery codes also needs the second factor. Each change is audited without
    // the secret or a code, emailed to the account, and turning two-step on or off signs out every
    // other session.
    // ---------------------------------------------------------------------------------------

    /** The first sign-in step, proved again for a two-step change. Which field counts depends on
     *  how the account signs in; see {@link GoogleReauthVerifier}. */
    public record StepUp(String currentPassword, String googleIdToken, String appleIdToken) {}

    /** What Settings shows. {@code enrollmentAvailable} is the rollout flag, so the screen can
     *  hide "Turn on" until the phone app in the stores can take the code. {@code emailVerified}
     *  lets it offer "send the verification email again" before "Turn on", which needs it. */
    public record CustomerStatus(boolean enrolled, int recoveryCodesLeft, boolean enrollmentAvailable,
                                 boolean emailVerified) {}

    @Transactional(readOnly = true)
    public CustomerStatus customerStatus(UUID userId) {
        User user = requireCustomer(userId);
        boolean enrolled = credentialRepository.existsByUserIdAndEnabledTrue(userId);
        int left = enrolled
                ? (int) recoveryCodeRepository.findByUserId(userId).stream().filter(c -> c.getUsedAt() == null).count()
                : 0;
        return new CustomerStatus(enrolled, left, customerEnrollmentEnabled, user.isEmailVerified());
    }

    /**
     * Starts enrolment: a fresh secret, shown as a QR code and as a key to type. Needs a fresh
     * sign-in and a code sent to the account's phone (Sid, 2026-12-10): turning two-step on must be
     * at least as hard as changing the password, which asks for both. Otherwise a stolen session
     * plus the password could put an attacker's authenticator on the account and lock the owner out.
     *
     * @param firebaseIdToken Firebase's proof that the account's phone just received a code, the
     *                        same proof the password change takes; used once
     */
    @Transactional(noRollbackFor = ApiException.class)
    public EnrollResponse beginCustomerEnrollment(UUID userId, StepUp proof, String firebaseIdToken) {
        // The account row is locked first, so two starts at once (a double tap) take turns: the
        // second finds the first one's pending key and replaces it, rather than both inserting
        // one and the second failing on the one-key-per-account rule.
        User user = requireCustomer(userRepository.findByIdForUpdate(userId));
        if (!customerEnrollmentEnabled) {
            throw new ApiException(ErrorCode.AUTH_MFA_NOT_AVAILABLE);
        }
        // Checked before any proof, so a customer is told to verify their email before spending a
        // phone code on a request that would be refused anyway. The emails that say two-step was
        // turned on or off go only to a verified address (Sid, 2026-12-10).
        if (!user.isEmailVerified()) {
            throw new ApiException(ErrorCode.AUTH_MFA_EMAIL_NOT_VERIFIED);
        }
        requireFreshSignIn(user, proof, "enrol");
        requirePhoneCode(user, firebaseIdToken);
        credentialRepository.findByUserIdForUpdate(userId).ifPresent(existing -> {
            if (existing.isEnabled()) {
                throw new ApiException(HttpStatus.CONFLICT,
                        "Two-step sign-in is already on. Turn it off before setting it up again.");
            }
            credentialRepository.delete(existing);
            credentialRepository.flush();
        });

        String secret = TotpGenerator.generateSecret();
        AdminTotpCredential credential = new AdminTotpCredential();
        credential.setUserId(userId);
        credential.storeSecret(encryptionService.encrypt(secret));
        credentialRepository.save(credential);
        auditService.record(userId, "MFA_ENROLMENT_STARTED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("actorId", userId.toString()))));
        return new EnrollResponse(secret, TotpGenerator.provisioningUri(secret, CUSTOMER_ISSUER, user.getEmail()));
    }

    /** Finishes enrolment with a code from the new authenticator, within
     *  {@link #PENDING_ENROLMENT_TTL} of starting it. Returns the recovery codes, shown once. */
    @Transactional
    public ConfirmResponse confirmCustomerEnrollment(UUID userId, String code, UUID currentSessionId) {
        User user = requireCustomer(userId);
        if (!customerEnrollmentEnabled) {
            throw new ApiException(ErrorCode.AUTH_MFA_NOT_AVAILABLE);
        }
        AdminTotpCredential credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(c -> !c.isEnabled())
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST,
                        "There is no two-step setup in progress. Start again."));
        if (credential.getCreatedAt().plus(PENDING_ENROLMENT_TTL).isBefore(Instant.now())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "This two-step setup has expired. Start again.");
        }
        String secret = encryptionService.decrypt(credential.secret());
        if (!acceptTotp(userId, credential, secret, code)) {
            throw wrongCodeOnASignedInRoute();
        }
        credential.markEnabled();
        credentialRepository.save(credential);
        List<String> rawCodes = replaceRecoveryCodes(userId);
        auditService.record(userId, "MFA_ENABLED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("actorId", userId.toString()))));
        signOutOtherSessions(userId, currentSessionId);
        notifyOwnerOfChange(user, EmailProvider.TwoStepChange.TURNED_ON);
        return new ConfirmResponse(rawCodes);
    }

    /** Turns two-step off: a fresh sign-in, then a current code or a recovery code. Always
     *  possible, whatever the rollout flag says. */
    @Transactional(noRollbackFor = ApiException.class)
    public void disableForCustomer(UUID userId, StepUp proof, String code, UUID currentSessionId) {
        User user = requireCustomer(userId);
        requireFreshSignIn(user, proof, "disable");
        AdminTotpCredential credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "Two-step sign-in is not on."));
        requireSecondFactor(userId, credential, code, userId, true);

        credentialRepository.deleteByUserId(userId);
        recoveryCodeRepository.deleteByUserId(userId);
        challengeRepository.deleteByUserId(userId);
        auditService.record(userId, "MFA_DISABLED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("actorId", userId.toString()))));
        signOutOtherSessions(userId, currentSessionId);
        notifyOwnerOfChange(user, EmailProvider.TwoStepChange.TURNED_OFF);
    }

    /** New recovery codes, voiding the old ones: a fresh sign-in, then a current code from the
     *  authenticator. Not a recovery code: whoever holds only the old codes must not be able to
     *  mint a set that outlives them. */
    @Transactional(noRollbackFor = ApiException.class)
    public ConfirmResponse replaceCustomerRecoveryCodes(UUID userId, StepUp proof, String code) {
        User user = requireCustomer(userId);
        requireFreshSignIn(user, proof, "recovery_codes");
        AdminTotpCredential credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "Two-step sign-in is not on."));
        requireSecondFactor(userId, credential, code, userId, false);

        List<String> rawCodes = replaceRecoveryCodes(userId);
        auditService.record(userId, "MFA_RECOVERY_CODES_REPLACED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("actorId", userId.toString()))));
        notifyOwnerOfChange(user, EmailProvider.TwoStepChange.NEW_RECOVERY_CODES);
        return new ConfirmResponse(rawCodes);
    }

    /**
     * FYN-17. For a customer with two-step sign-in on, an account change (password, email, phone,
     * deactivate, delete, data export) also needs a fresh first factor and a code: otherwise a
     * stolen session plus the password, or an old Google token, could take the account over
     * without the authenticator. Does nothing for an account without two-step, or for an admin
     * (whose settings and flows are unchanged), so today's behaviour holds for everyone else.
     *
     * <p>Its own transaction, kept even when it refuses: a wrong code must count toward the pause
     * whatever the caller's transaction does next, and data export calls this from a read-only one.
     *
     * @param code a current code from the authenticator, or a recovery code
     * @param action what is being changed, for the audit record only
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW, noRollbackFor = ApiException.class)
    public void requireTwoStepForAccountChange(UUID userId, StepUp proof, String code, String action) {
        User user = userRepository.findById(userId).orElse(null);
        if (user == null || !User.SCOPE_USER.equalsIgnoreCase(user.getAccountScope())) return;
        Optional<AdminTotpCredential> credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled);
        if (credential.isEmpty()) return;

        StepUp given = proof == null ? new StepUp(null, null, null) : proof;
        if (isBlank(given.currentPassword()) && isBlank(given.googleIdToken()) && isBlank(given.appleIdToken())) {
            throw new ApiException(ErrorCode.AUTH_REAUTH_REQUIRED, user.isGoogleAccount()
                    ? "Two-step sign-in is on. Confirm your Google account and enter your code to make this change."
                    : user.isAppleAccount()
                            ? "Two-step sign-in is on. Confirm your Apple account and enter your code to make this change."
                            : "Two-step sign-in is on. Enter your current password and your code to make this change.");
        }
        requireFreshSignIn(user, given, action);
        if (isBlank(code)) {
            throw new ApiException(ErrorCode.AUTH_MFA_CODE_NEEDED);
        }
        requireSecondFactor(userId, credential.get(), code, userId, true);
        auditService.record(userId, "MFA_STEP_UP_PASSED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", action))));
    }

    /**
     * Admin passkeys (V383). Both sign-in steps, proved again before an admin account gets a new
     * passkey. A passkey signs in on its own, with no password and no code, so adding one is worth
     * as much as both: without this, a stolen admin session could add the thief's own passkey and
     * keep coming back after the password is changed. The password is always asked for; the code
     * too once two-step is on. A wrong code counts towards the account's sign-in pause, exactly
     * as on {@link #disable}. Its own transaction, so a wrong code is counted even though this
     * throws.
     *
     * @param action what is being changed, for the audit record only
     * @param actingAdminId who made the request, written as "actorId"; today always the account
     *        itself, because the route takes the id from the session
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW, noRollbackFor = ApiException.class)
    public void requireBothStepsForAdminChange(UUID userId, String currentPassword, String code, String action,
                                               UUID actingAdminId) {
        User user = userRepository.findById(userId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        if (!User.SCOPE_ADMIN.equalsIgnoreCase(user.getAccountScope())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Passkeys are for admin accounts only.");
        }
        if (isBlank(currentPassword)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Enter your current password.");
        }
        if (!googleReauthVerifier.verify(user, currentPassword, null, null)) {
            auditService.recordEvenOnRollback(userId, "MFA_STEP_UP_FAILED", "User", userId,
                    requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", action, "reason", "password", "actorId", actingAdminId.toString()))));
            // 400, not 401: see wrongCodeOnASignedInRoute.
            throw new ApiException(HttpStatus.BAD_REQUEST, "That password isn't right.");
        }
        Optional<AdminTotpCredential> credential = credentialRepository.findByUserIdForUpdate(userId)
                .filter(AdminTotpCredential::isEnabled);
        if (credential.isPresent()) {
            if (isBlank(code)) {
                throw new ApiException(ErrorCode.AUTH_MFA_CODE_NEEDED);
            }
            requireSecondFactor(userId, credential.get(), code, actingAdminId, true);
        }
        auditService.record(userId, "MFA_STEP_UP_PASSED", "User", userId,
                requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", action, "actorId", actingAdminId.toString()))));
    }

    /**
     * FYN-17. Removes two-step sign-in from an account handed to the proven owner of its email
     * ({@code AuthService.handAccountToProvenOwner}). Whoever created the account may have turned
     * two-step on with their own authenticator; left in place, it would ask the real owner for a
     * code only the creator has. Joins the caller's transaction. Returns whether two-step was on.
     */
    public boolean removeForAccountHandover(UUID userId) {
        boolean wasOn = credentialRepository.existsByUserIdAndEnabledTrue(userId);
        credentialRepository.deleteByUserId(userId);
        recoveryCodeRepository.deleteByUserId(userId);
        challengeRepository.deleteByUserId(userId);
        return wasOn;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    /** The account, refused unless it is a customer's: admins use /api/v1/admin-mfa. */
    private User requireCustomer(UUID userId) {
        return requireCustomer(userRepository.findById(userId));
    }

    private User requireCustomer(Optional<User> found) {
        User user = found.orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "User not found"));
        if (!User.SCOPE_USER.equalsIgnoreCase(user.getAccountScope())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "Use the admin portal's two-step settings.");
        }
        return user;
    }

    /** A code sent to the account's own phone, proved through Firebase and spent so it works once
     *  (FYN-09). Every refusal is a 400: see {@link #wrongCodeOnASignedInRoute}. */
    private void requirePhoneCode(User user, String firebaseIdToken) {
        if (isBlank(firebaseIdToken)) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "Enter the code we sent to your phone to turn on two-step sign-in.");
        }
        PhoneVerificationProvider.VerifiedPhone phone;
        try {
            phone = phoneVerificationProvider.verifyPhone(firebaseIdToken);
        } catch (ApiException e) {
            auditService.recordEvenOnRollback(user.getId(), "MFA_STEP_UP_FAILED", "User", user.getId(),
                    requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", "enrol", "reason", "phone_code"))));
            throw new ApiException(HttpStatus.BAD_REQUEST, "That phone code didn't work. Ask for a new one and try again.");
        }
        if (!user.isPhoneVerified() || !PhoneNumbers.sameNumber(phone.phoneNumber(), user.getPhoneNumber())) {
            auditService.recordEvenOnRollback(user.getId(), "MFA_STEP_UP_FAILED", "User", user.getId(),
                    requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", "enrol", "reason", "phone_mismatch"))));
            throw new ApiException(HttpStatus.BAD_REQUEST, "The verified phone number doesn't match the one on this account.");
        }
        try {
            phoneVerificationProvider.spend(phone);
        } catch (ApiException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "That phone code was already used. Ask for a new one and try again.");
        }
    }

    private void requireFreshSignIn(User user, StepUp proof, String action) {
        StepUp given = proof == null ? new StepUp(null, null, null) : proof;
        if (!googleReauthVerifier.verifyFresh(user, given.currentPassword(), given.googleIdToken(),
                given.appleIdToken(), STEP_UP_MAX_AGE)) {
            // Kept although this throws: a run of these is someone with a session trying passwords.
            auditService.recordEvenOnRollback(user.getId(), "MFA_STEP_UP_FAILED", "User", user.getId(),
                    requestMetadata.addTo(new java.util.HashMap<>(Map.of("action", action))));
            // 400, not 401: see wrongCodeOnASignedInRoute.
            throw new ApiException(HttpStatus.BAD_REQUEST,
                    "We couldn't confirm it's you. Sign in again on this screen and try once more.");
        }
    }

    /**
     * A code check outside sign-in (turning two-step off, new recovery codes), sharing sign-in's
     * per-account count and pause: otherwise someone holding a session and the first factor could
     * guess codes here without limit, and a right code would lift a pause. The caller holds the
     * credential's row lock, so the count stays exact.
     *
     * @param allowRecoveryCode whether a recovery code stands in for a code from the authenticator
     */
    private void requireSecondFactor(UUID userId, AdminTotpCredential credential, String code,
                                     UUID actingAdminId, boolean allowRecoveryCode) {
        Instant now = Instant.now();
        if (credential.getPausedUntil() != null && now.isBefore(credential.getPausedUntil())) {
            throw new ApiException(ErrorCode.AUTH_MFA_PAUSED);
        }
        boolean proved = allowRecoveryCode
                ? verifyMfaCode(userId, credential, code, actingAdminId)
                : acceptTotp(userId, credential, encryptionService.decrypt(credential.secret()), code);
        if (proved) return;
        // Recorded as a spent challenge carrying one wrong attempt: the account's count is the sum
        // of attempts over its challenges, so this joins it with no second counter to keep in
        // step. Already used and expired, so it can never complete a sign-in.
        AdminMfaChallenge failure = new AdminMfaChallenge();
        failure.setUserId(userId);
        failure.setTokenHash(TokenHasher.sha256(generateOpaqueToken()));
        failure.setExpiresAt(now);
        failure.recordFailedAttempt();
        failure.markUsed();
        challengeRepository.saveAndFlush(failure);
        ApiException refusal = refusalAfterWrongCode(userId, credential, failure, now, actingAdminId);
        throw refusal.getCode() == ErrorCode.AUTH_MFA_INVALID_CODE ? wrongCodeOnASignedInRoute() : refusal;
    }

    /**
     * {@code AUTH_MFA_INVALID_CODE} answered with 400 rather than its usual 401, on routes the
     * caller is already signed in to. All three apps answer a 401 there by refreshing the session
     * and sending the same request again (frontend, mobile and admin-portal {@code api/client.ts}),
     * so a wrong code would be counted twice and the pause would come after half the tries. The
     * apps tell the cases apart by error code, which is unchanged. Sign-in's own
     * {@code /auth/mfa/verify} is an auth route the apps never replay, so it keeps the 401.
     */
    private static ApiException wrongCodeOnASignedInRoute() {
        return new ApiException(HttpStatus.BAD_REQUEST, ErrorCode.AUTH_MFA_INVALID_CODE,
                ErrorCode.AUTH_MFA_INVALID_CODE.defaultMessage());
    }

    private List<String> replaceRecoveryCodes(UUID userId) {
        List<String> rawCodes = generateRecoveryCodes();
        recoveryCodeRepository.deleteByUserId(userId);
        for (String raw : rawCodes) {
            AdminMfaRecoveryCode entity = new AdminMfaRecoveryCode();
            entity.setUserId(userId);
            entity.setCodeHash(TokenHasher.sha256(raw));
            recoveryCodeRepository.save(entity);
        }
        return rawCodes;
    }

    /** Every other session ends; the one making the change stays signed in. With no session id
     *  (never expected from the controller), all of them end: the safe side. */
    private void signOutOtherSessions(UUID userId, UUID currentSessionId) {
        if (currentSessionId == null) {
            refreshTokenService.revokeAllForUser(userId);
        } else {
            refreshTokenService.revokeAllOtherSessionsForUser(userId, currentSessionId);
        }
    }

    private void notifyOwnerOfChange(User user, EmailProvider.TwoStepChange change) {
        if (!user.isEmailVerified()) return;
        UUID userId = user.getId();
        String email = user.getEmail();
        Instant at = Instant.now();
        String device = requestMetadata.device();
        String ip = requestMetadata.ip();
        AfterCommit.run("two-step changed email", () -> authEmailExecutor.execute(() -> {
            EmailResult result = emailProvider.sendTwoStepChangedEmail(email, change, at, device, ip);
            auditService.recordEvenOnRollback(userId, "EMAIL_SENT", "User", userId, Map.of(
                    "type", "two_step_" + change.name().toLowerCase(java.util.Locale.ROOT),
                    "provider", result.provider().name(), "success", result.success()));
        }));
    }

    /** Checked in that order, since a TOTP code is the expected path and a recovery code is the
     *  fallback for "I don't have my authenticator." Consumes the recovery code (marks it used) if
     *  that's the branch that matched, same as {@link #verifyChallenge} already relied on. Shared
     *  by {@link #verifyChallenge} and {@link #disable} -- both are "prove you still hold the
     *  second factor," just gating a different action.
     *
     *  @param actingAdminId who is proving possession of the second factor -- {@code userId} itself
     *         from {@link #verifyChallenge} (a login is always self-service) and {@link #disable}'s
     *         own {@code actingAdminId} otherwise. Threaded through rather than re-derived, same
     *         reason {@link #confirm}'s doc comment gives. */
    private boolean verifyMfaCode(UUID userId, AdminTotpCredential credential, String code, UUID actingAdminId) {
        String secret = encryptionService.decrypt(credential.secret());
        if (acceptTotp(userId, credential, secret, code)) {
            return true;
        }
        return tryConsumeRecoveryCode(userId, code, actingAdminId);
    }

    /**
     * Accepts a TOTP code at most once (RFC 6238 section 5.2). A code is valid for the current
     * 30-second step and one either side, so without this a code that had been seen -- over a
     * shoulder, or relayed by a phishing page -- could be replayed for up to 90 seconds by anyone
     * who also had the password.
     *
     * <p>Two parts, both needed. {@code matchStep} skips steps at or before the last accepted one,
     * which rejects a plain replay. {@code claimStep} then records the step with a conditional
     * UPDATE and the code counts only if that returned a row: that is what stops two simultaneous
     * requests carrying the same code from both passing the read-side check.
     *
     * <p>A rejected replay fails exactly like a wrong code (the caller throws
     * {@code AUTH_MFA_INVALID_CODE} either way), so it tells whoever sent it nothing about which
     * part was wrong. It is logged, though: a valid code arriving a second time is either an
     * admin who tapped twice or someone replaying, and an operator would want to see the second.
     */
    private boolean acceptTotp(UUID userId, AdminTotpCredential credential, String secret, String code) {
        Instant now = Instant.now();
        OptionalLong step = TotpGenerator.matchStep(secret, code, now, credential.getLastUsedStep());
        if (step.isEmpty()) {
            if (TotpGenerator.matchStep(secret, code, now, null).isPresent()) {
                log.warn("Admin MFA: a correct code that was already used was presented again (userId={})", userId);
            }
            return false;
        }
        if (credentialRepository.claimStep(userId, step.getAsLong()) == 0) {
            log.warn("Admin MFA: a correct code lost a race to an identical one (userId={})", userId);
            return false;
        }
        return true;
    }

    private boolean tryConsumeRecoveryCode(UUID userId, String code, UUID actingAdminId) {
        if (code == null || code.isBlank()) return false;
        // Normalized identically to how generateRecoveryCodes() formats what it hands out
        // (uppercase hex, "XXXXX-XXXXX") minus tolerance for a dropped dash or stray whitespace --
        // a human retyping a printed backup code is exactly where that forgiveness is worth it.
        String normalized = code.trim().toUpperCase(java.util.Locale.ROOT).replace("-", "").replace(" ", "");
        String formatted = normalized.length() == 10 ? normalized.substring(0, 5) + "-" + normalized.substring(5) : code;
        // One conditional UPDATE, not a read then a save: the same code sent on several
        // challenges at once must work once (FYN-17).
        boolean used = recoveryCodeRepository.consumeUnused(userId, TokenHasher.sha256(formatted), Instant.now()) == 1;
        if (used) {
            auditService.record(userId, "ADMIN_MFA_RECOVERY_CODE_USED", "User", userId,
                    Map.of("actorId", actingAdminId.toString()));
        }
        return used;
    }

    /** 10 codes, each 10 uppercase hex characters formatted in two groups of 5 -- unambiguous to
     *  read back (hex digits only, no visually similar letter/digit pairs to confuse) and short
     *  enough to type by hand if a QR/copy-paste path isn't available. */
    private List<String> generateRecoveryCodes() {
        List<String> codes = new ArrayList<>(RECOVERY_CODE_COUNT);
        for (int i = 0; i < RECOVERY_CODE_COUNT; i++) {
            byte[] raw = new byte[5];
            secureRandom.nextBytes(raw);
            StringBuilder hex = new StringBuilder();
            for (byte b : raw) hex.append(String.format("%02X", b));
            codes.add(hex.substring(0, 5) + "-" + hex.substring(5, 10));
        }
        return codes;
    }

    private String generateOpaqueToken() {
        byte[] raw = new byte[32];
        secureRandom.nextBytes(raw);
        return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }
}
