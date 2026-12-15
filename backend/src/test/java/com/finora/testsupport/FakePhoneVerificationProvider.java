package com.finora.testsupport;

import com.finora.exception.ApiException;
import com.finora.service.PhoneVerificationProvider;
import com.finora.service.UsedPhoneProofs;
import org.springframework.http.HttpStatus;

import java.util.UUID;

/**
 * Deterministic PhoneVerificationProvider double for integration tests -- @Import'ed (via
 * TestPhoneVerificationConfig) by IT test classes that need to exercise phone-verification-gated
 * flows without a real Firebase project. Encodes the "verified" phone number directly into the
 * fake token string rather than keeping a lookup table, since IT tests run against a real,
 * ephemeral Testcontainers Postgres with nothing to keep such a table in sync with.
 */
public class FakePhoneVerificationProvider implements PhoneVerificationProvider {

    private static final String PREFIX = "fake-firebase-token:";

    /** Any string that doesn't start with the fake-token prefix simulates what a real invalid or
     *  expired Firebase ID token produces -- verifyIdToken() throwing, mapped to the same 401 this
     *  provider's real Firebase implementation maps FirebaseAuthException to. Named for
     *  readability at call sites rather than because it needs special-case handling below. */
    public static final String INVALID_TOKEN = "invalid-firebase-token";

    private static final String PROOF_SEPARATOR = "#";

    /** Spends proofs in the real table, so ITs exercise the single-use rule end to end. */
    private final UsedPhoneProofs usedPhoneProofs;

    public FakePhoneVerificationProvider(UsedPhoneProofs usedPhoneProofs) {
        this.usedPhoneProofs = usedPhoneProofs;
    }

    /** Builds a fake token that verifyPhone() resolves back to phoneNumber. Each verification of it
     *  counts as a fresh code entry (a new proof every time), so tests that reuse it are unaffected
     *  by the single-use rule; use {@link #tokenFor(String, String)} to test that rule. */
    public static String tokenFor(String phoneNumber) {
        return PREFIX + phoneNumber;
    }

    /** A fake token from one particular code entry: every verification of it carries proofId, the
     *  way every real token from one code entry carries the same Firebase user and auth_time. */
    public static String tokenFor(String phoneNumber, String proofId) {
        return PREFIX + phoneNumber + PROOF_SEPARATOR + proofId;
    }

    @Override
    public boolean isConfigured() {
        return true;
    }

    @Override
    public VerifiedPhone verifyPhone(String idToken) {
        if (idToken == null || !idToken.startsWith(PREFIX)) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "We couldn't verify your mobile number. The code may be wrong or expired; check it or request a new one.");
        }
        String rest = idToken.substring(PREFIX.length());
        int separator = rest.indexOf(PROOF_SEPARATOR);
        if (separator < 0) {
            return new VerifiedPhone(rest, "fake-" + UUID.randomUUID());
        }
        return new VerifiedPhone(rest.substring(0, separator), "fake-" + rest.substring(separator + 1));
    }

    @Override
    public void spend(VerifiedPhone proof) {
        usedPhoneProofs.spend(proof.proofKey());
    }

    private final java.util.List<String> deletedIdentities = new java.util.concurrent.CopyOnWriteArrayList<>();

    /** Records the number and reports a record found; a test reads {@link #deletedIdentities()}. */
    @Override
    public boolean deleteIdentityForPhoneNumber(String e164PhoneNumber) {
        deletedIdentities.add(e164PhoneNumber);
        return true;
    }

    /** Every number deleteIdentityForPhoneNumber was called with, in order. Shared by every test in
     *  one Spring context, so a test looks for its own number rather than counting. */
    public java.util.List<String> deletedIdentities() {
        return java.util.List.copyOf(deletedIdentities);
    }

    private final java.util.Map<String, java.time.Instant> identities = new java.util.concurrent.ConcurrentHashMap<>();

    /** Adds a provider-side record for listPhoneIdentities to return until it is deleted. */
    public void addIdentity(String e164PhoneNumber, java.time.Instant lastActiveAt) {
        identities.put(e164PhoneNumber, lastActiveAt);
    }

    /** The records added and not yet deleted. */
    @Override
    public java.util.List<PhoneIdentity> listPhoneIdentities() {
        return identities.entrySet().stream()
                .filter(e -> !deletedIdentities.contains(e.getKey()))
                .map(e -> new PhoneIdentity(e.getKey(), e.getValue()))
                .toList();
    }
}
