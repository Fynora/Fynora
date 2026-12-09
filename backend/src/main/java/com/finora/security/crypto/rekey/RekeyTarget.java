package com.finora.security.crypto.rekey;

import java.util.Map;

/**
 * One place encrypted data is kept, as far as a key rotation is concerned.
 *
 * <p>Every store that records an encryption key id beside its ciphertext has exactly one of these.
 * {@code RekeyTargetCoverageIT} fails when a key-id column exists that no target names, which is
 * what stops a new encrypted column from being left behind under an old key by the next rotation.
 */
public interface RekeyTarget {

    /** Label used in logs and in the remaining-work report. Never customer data. */
    String name();

    /**
     * How many stored values exist under each key id, the active one included. A store that also
     * holds values with no key at all reports them under {@link #NO_KEY}.
     *
     * <p>The old key may be removed from configuration only when its id is absent from every
     * target's answer.
     */
    Map<String, Long> countByKeyId();

    /**
     * Re-encrypts up to {@code limit} values that are not under the active key.
     *
     * <p>Must be safe to interrupt at any point and safe to run again: a value is either still
     * readable under its old key or already readable under the new one, never neither.
     */
    Outcome rekeyBatch(int limit);

    /** Reported for values a store holds unencrypted. */
    String NO_KEY = "(none)";

    /** @param rekeyed values now under the active key
     *  @param failed  values that could not be re-encrypted this time and are still under their old key */
    record Outcome(int rekeyed, int failed) {
        public static final Outcome NOTHING = new Outcome(0, 0);

        public Outcome plus(Outcome other) {
            return new Outcome(rekeyed + other.rekeyed, failed + other.failed);
        }
    }
}
