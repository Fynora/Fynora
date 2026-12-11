package com.finora.security.crypto;

/**
 * Turns a wrapped data key back into the raw key, by asking the key service that wrapped it (FYN-06).
 *
 * <p>Called only while {@link EnvironmentKeyProvider} is being built, once per wrapped key id, so a
 * key service that is slow or unreachable delays or stops startup -- it never sits on a request path.
 * The raw key it returns is held only in that provider's memory.
 */
public interface KeyUnwrapper {

    /**
     * @param keyId   the configured id, for error messages and the startup log only
     * @param wrapped the ciphertext the key service returned when the key was wrapped
     * @return the raw key bytes; the caller checks the length
     * @throws IllegalStateException if the key cannot be unwrapped. Never includes key material.
     */
    byte[] unwrap(String keyId, byte[] wrapped);

    /** What the provider uses while the key service is switched off: being asked is a bug. */
    KeyUnwrapper DISABLED = (keyId, wrapped) -> {
        throw new IllegalStateException("Key '" + keyId + "' is wrapped, but the key service is switched "
                + "off (finora.security.encryption.kms.enabled=false).");
    };
}
