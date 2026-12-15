package com.finora.service;

import com.finora.exception.ApiException;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthErrorCode;
import com.google.firebase.auth.ExportedUserRecord;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.HexFormat;
import java.util.Set;

/**
 * Verifies a Firebase ID token server-side via the Firebase Admin SDK -- the one thing the
 * backend needs to trust the frontend's own client-side Firebase Phone Authentication instead of
 * taking its word for it (see FirebaseConfig's own doc comment for the full architecture this is
 * part of). "The backend should never trust the frontend directly" -- every OTP-gated flow
 * (registration, password reset, authenticated password change) calls this before treating a
 * phone number as verified.
 *
 * The only {@link PhoneVerificationProvider} implementation today -- callers depend on that
 * interface, not this class directly, so a future identity provider swap only ever means adding a
 * new implementation, not touching AuthService/PasswordChangeService/ProductionConfigValidator.
 */
@Service
public class FirebasePhoneVerificationProvider implements PhoneVerificationProvider {

    /**
     * How long after the code was entered a token is still accepted (FYN-09). Firebase's own ID
     * token lives an hour, so without this a token copied from a phone's traffic or logs proved
     * "this phone number" for a full hour, as often as it was sent. Every client asks for the token
     * the moment the code is confirmed; the longest real wait is the phone app's reset-password
     * screen, which verifies first and then waits while the new password is typed (it has a
     * "Start over" button for when this runs out). Ten minutes covers that with room to spare.
     */
    static final Duration MAX_AGE = Duration.ofMinutes(10);

    /** A token issued a little in the future is Firebase's clock running ahead of ours, not a forgery. */
    static final Duration CLOCK_SKEW = Duration.ofMinutes(1);

    /**
     * Firebase answers that say the token itself is not good. Anything else (Google's keys or the
     * user lookup not reachable) is Firebase being unavailable, so the customer is told to try
     * again rather than that their code was wrong.
     */
    private static final Set<AuthErrorCode> TOKEN_REFUSED = Set.of(
            AuthErrorCode.EXPIRED_ID_TOKEN, AuthErrorCode.INVALID_ID_TOKEN, AuthErrorCode.REVOKED_ID_TOKEN,
            AuthErrorCode.USER_DISABLED, AuthErrorCode.USER_NOT_FOUND, AuthErrorCode.TENANT_ID_MISMATCH);

    /** The one call to Firebase, returning the token's claims; replaced in tests. */
    @FunctionalInterface
    interface IdTokenVerifier {
        Map<String, Object> verify(FirebaseApp app, String idToken) throws FirebaseAuthException;
    }

    // checkRevoked = true: also refuses a token whose Firebase user is disabled, or whose tokens
    // were revoked after it was issued (FYN-09). It costs one user lookup at Firebase per check.
    private static final IdTokenVerifier FIREBASE =
            (app, idToken) -> FirebaseAuth.getInstance(app).verifyIdToken(idToken, true).getClaims();

    private final Optional<FirebaseApp> firebaseApp;
    private final UsedPhoneProofs usedPhoneProofs;
    private final IdTokenVerifier verifier;
    private final Clock clock;

    @Autowired
    public FirebasePhoneVerificationProvider(Optional<FirebaseApp> firebaseApp, UsedPhoneProofs usedPhoneProofs) {
        this(firebaseApp, usedPhoneProofs, FIREBASE, Clock.systemUTC());
    }

    FirebasePhoneVerificationProvider(Optional<FirebaseApp> firebaseApp, UsedPhoneProofs usedPhoneProofs,
            IdTokenVerifier verifier, Clock clock) {
        this.firebaseApp = firebaseApp;
        this.usedPhoneProofs = usedPhoneProofs;
        this.verifier = verifier;
        this.clock = clock;
    }

    @Override
    public boolean isConfigured() {
        return firebaseApp.isPresent();
    }

    /**
     * @return the E.164 phone number (e.g. {@code "+919876543210"}) Firebase attests this token's
     *         holder proved control of, just now, with the key that names this code entry. Callers
     *         MUST still compare the number against the account's own stored phone number
     *         themselves -- a valid token only proves "someone verified this specific phone number
     *         with Firebase," never "this is the right account's phone number." Throws ApiException
     *         (401) for an invalid/expired token, or a token that doesn't carry a phone number
     *         claim at all (e.g. an email/password Firebase token from a different auth method), a
     *         token revoked or belonging to a disabled Firebase user, or one whose code was entered
     *         more than {@link #MAX_AGE} ago; (503) if Firebase isn't configured on this server, or
     *         can't be reached to check.
     */
    @Override
    public VerifiedPhone verifyPhone(String idToken) {
        if (firebaseApp.isEmpty()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Mobile number verification isn't available right now. Please try again later.");
        }
        Map<String, Object> claims;
        try {
            claims = verifier.verify(firebaseApp.get(), idToken);
        } catch (FirebaseAuthException e) {
            if (e.getAuthErrorCode() == null || !TOKEN_REFUSED.contains(e.getAuthErrorCode())) {
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Could not check your phone verification right now. Please try again.");
            }
            throw new ApiException(HttpStatus.UNAUTHORIZED, "We couldn't verify your mobile number. The code may be wrong or expired; check it or request a new one.");
        }
        long enteredAt = requireRecent(claims);
        Object phoneNumber = claims.get("phone_number");
        if (!(phoneNumber instanceof String) || ((String) phoneNumber).isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "We couldn't verify your mobile number. Please try again.");
        }
        if (!(claims.get("sub") instanceof String uid) || uid.isBlank()) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "We couldn't verify your mobile number. The code may be wrong or expired; check it or request a new one.");
        }
        return new VerifiedPhone((String) phoneNumber, proofKey(uid, enteredAt));
    }

    @Override
    public void spend(VerifiedPhone proof) {
        usedPhoneProofs.spend(proof.proofKey());
    }

    /**
     * The Firebase user and the second the code was entered: every token Firebase issues from one
     * code entry (a refreshed one included) carries the same pair, and the next code entry has a
     * new auth_time. Hashed so the table holds neither the user id nor anything readable.
     */
    static String proofKey(String uid, long authTimeSeconds) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((uid + ":" + authTimeSeconds).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }

    /**
     * {@code auth_time} is when the holder entered the code (seconds since the epoch). A token
     * without it, or whose code was entered longer ago than {@link #MAX_AGE}, is refused: the
     * phone must be verified again. Returns that moment, which also names the verification in
     * {@link #proofKey}.
     */
    private long requireRecent(Map<String, Object> claims) {
        if (!(claims.get("auth_time") instanceof Number authTime)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "We couldn't verify your mobile number. The code may be wrong or expired; check it or request a new one.");
        }
        Instant enteredAt = Instant.ofEpochSecond(authTime.longValue());
        Instant now = clock.instant();
        if (enteredAt.isBefore(now.minus(MAX_AGE)) || enteredAt.isAfter(now.plus(CLOCK_SKEW))) {
            throw new ApiException(HttpStatus.UNAUTHORIZED,
                    "Your phone verification has expired. Please verify your phone number again.");
        }
        return authTime.longValue();
    }

    /**
     * Firebase keeps a user for every number verified through Fynora's phone sign-in, on every
     * client (web, mobile, admin portal). The clients sign out straight after verifying, so nothing
     * depends on that user still existing: the next verification of the same number creates it
     * again.
     */
    @Override
    public boolean deleteIdentityForPhoneNumber(String e164PhoneNumber) {
        if (firebaseApp.isEmpty()) {
            throw new IllegalStateException("Phone verification is not configured on this server.");
        }
        FirebaseAuth auth = FirebaseAuth.getInstance(firebaseApp.get());
        String uid;
        try {
            uid = auth.getUserByPhoneNumber(e164PhoneNumber).getUid();
        } catch (FirebaseAuthException e) {
            if (e.getAuthErrorCode() == AuthErrorCode.USER_NOT_FOUND) {
                return false;
            }
            throw new IllegalStateException("Could not look up the phone number's Firebase user: " + e.getMessage(), e);
        }
        try {
            auth.deleteUser(uid);
        } catch (FirebaseAuthException e) {
            if (e.getAuthErrorCode() == AuthErrorCode.USER_NOT_FOUND) {
                return false; // deleted by someone else in between
            }
            throw new IllegalStateException("Could not delete the phone number's Firebase user: " + e.getMessage(), e);
        }
        return true;
    }

    @Override
    public java.util.List<PhoneIdentity> listPhoneIdentities() {
        if (firebaseApp.isEmpty()) {
            throw new IllegalStateException("Phone verification is not configured on this server.");
        }
        java.util.List<PhoneIdentity> identities = new java.util.ArrayList<>();
        try {
            for (ExportedUserRecord user : FirebaseAuth.getInstance(firebaseApp.get()).listUsers(null).iterateAll()) {
                if (user.getPhoneNumber() == null || user.getEmail() != null) {
                    continue;
                }
                long created = user.getUserMetadata().getCreationTimestamp();
                long lastSignIn = user.getUserMetadata().getLastSignInTimestamp();
                identities.add(new PhoneIdentity(user.getPhoneNumber(),
                        java.time.Instant.ofEpochMilli(Math.max(created, lastSignIn))));
            }
        } catch (FirebaseAuthException e) {
            throw new IllegalStateException("Could not list Firebase users: " + e.getMessage(), e);
        }
        return identities;
    }
}
