package com.finora.security.crypto;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/**
 * Keys from configuration — the initial {@link KeyProvider}, matching how every other secret in
 * this deployment is supplied (Railway environment variable, injected as a Spring property).
 *
 * <h2>Configuration shape</h2>
 *
 * <pre>
 *   finora.security.encryption.active-key-id: v1
 *   finora.security.encryption.keys.v1: ${FINORA_ENCRYPTION_KEY}
 *   finora.security.encryption.keys.v2: ${FINORA_ENCRYPTION_KEY_V2}   # only during a rotation
 * </pre>
 *
 * A map rather than a single key, because rotation needs two keys resolvable at once: new writes
 * go under the active key while old rows are still readable under the previous one. Collapsing this
 * to one key would make rotation a flag-day migration, which is the thing
 * {@link EncryptedValue#keyId()} exists to avoid.
 *
 * <h2>Validation happens at startup, not at first use</h2>
 *
 * Every key is decoded and length-checked in the constructor. A malformed key is a configuration
 * error, and the useful time to discover it is at boot — not hours later when the first user tries
 * to connect an integration and gets a 500. This mirrors {@code ProductionConfigValidator}'s stance
 * that a misconfigured production deployment should refuse to start rather than serve requests it
 * will fail.
 *
 * <h2>Keys held in a key service (FYN-06)</h2>
 *
 * With {@code finora.security.encryption.kms.enabled}, an id listed under
 * {@code kms.wrapped-keys} is read as ciphertext and unwrapped once, here, by a {@link KeyUnwrapper}
 * (Google Cloud KMS). It is the same key as before -- only where it is held changes -- so nothing
 * stored needs re-encrypting.
 *
 * <p>During the switch both forms may be set for one deploy. If the clear value for an id is still
 * present, is not application.yml's public placeholder, and differs from what the key service
 * returned, startup is refused: someone wrapped a different key, and carrying on would make every
 * stored value under that id unreadable. If they match, a warning says the clear variable can now be
 * deleted.
 */
@Component
public class EnvironmentKeyProvider implements KeyProvider {

    /** AES-256. 32 bytes, checked rather than assumed: a 16-byte value is a perfectly valid AES-128
     *  key, so it would work silently at half the intended strength -- exactly the kind of downgrade
     *  nobody notices. */
    private static final int REQUIRED_KEY_LENGTH_BYTES = 32;

    private static final Logger log = LoggerFactory.getLogger(EnvironmentKeyProvider.class);

    private final String activeKeyId;
    private final Map<String, SecretKey> keys;

    /** Keys from configuration only; a wrapped key is a startup error. */
    public EnvironmentKeyProvider(CryptoProperties properties) {
        this(properties, KeyUnwrapper.DISABLED);
    }

    @Autowired
    public EnvironmentKeyProvider(CryptoProperties properties, KeyUnwrapper unwrapper) {
        this.activeKeyId = properties.getActiveKeyId();

        if (activeKeyId == null || activeKeyId.isBlank()) {
            throw new IllegalStateException(
                    "finora.security.encryption.active-key-id is not set. Encryption cannot start "
                            + "without knowing which key to write new values under.");
        }

        Map<String, SecretKey> decoded = new HashMap<>();
        // clearKeys, not getKeys: a retired id is not decoded, not validated and not resolvable
        // (see CryptoProperties#getRetiredKeyIds for why its value may by then be a placeholder),
        // and an id the key service supplies is taken from there instead, below.
        properties.clearKeys().forEach((id, base64) -> decoded.put(id, decodeKey(id, base64)));

        Map<String, String> wrapped = properties.usableWrappedKeys();
        if (properties.getKms() != null && properties.getKms().isEnabled() && wrapped.isEmpty()) {
            // Name the variable for the ACTIVE id: after a rotation that is not v1 (production has run
            // on v2 since 2026-12-09), and a wrapped v1 under a retired id is skipped on purpose.
            String active = activeKeyId.trim().toUpperCase(java.util.Locale.ROOT);
            String variable = "V1".equals(active) ? "FINORA_ENCRYPTION_KEY_WRAPPED"
                    : "FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_" + active;
            String retiredNote = properties.getKms().getWrappedKeys() == null ? ""
                    : properties.getKms().getWrappedKeys().entrySet().stream()
                            .filter(e -> e.getValue() != null && !e.getValue().isBlank())
                            .map(Map.Entry::getKey)
                            .sorted()
                            .reduce((x, y) -> x + ", " + y)
                            .map(ids -> " A wrapped value is set for [" + ids + "], but that id is retired "
                                    + "(FINORA_ENCRYPTION_RETIRED_KEY_IDS), so it is not used.")
                            .orElse("");
            throw new IllegalStateException("The key service is switched on (FINORA_KMS_ENABLED) but no wrapped key "
                    + "is configured for a key in use. The active key is '" + activeKeyId + "': set " + variable
                    + ", or switch the key service off." + retiredNote);
        }
        Map<String, String> clearCrossCheck = properties.usableKeys();
        wrapped.forEach((id, base64) -> {
            byte[] raw = unwrapper.unwrap(id, decodeWrapped(id, base64));
            checkLength(id, raw);
            crossCheck(id, raw, clearCrossCheck.get(id));
            decoded.put(id, new SecretKeySpec(raw, "AES"));
        });
        this.keys = Map.copyOf(decoded);

        if (!keys.containsKey(activeKeyId)) {
            throw new IllegalStateException(
                    "finora.security.encryption.active-key-id is '" + activeKeyId
                            + "' but no key with that id is configured. Configured ids: " + keys.keySet());
        }
    }

    private static SecretKey decodeKey(String keyId, String base64) {
        if (base64 == null || base64.isBlank()) {
            throw new IllegalStateException("Encryption key '" + keyId + "' is configured but empty.");
        }
        byte[] raw;
        try {
            raw = Base64.getDecoder().decode(base64.trim());
        } catch (IllegalArgumentException e) {
            // The value itself is never echoed -- it is a key.
            throw new IllegalStateException("Encryption key '" + keyId + "' is not valid base64.", e);
        }
        checkLength(keyId, raw);
        return new SecretKeySpec(raw, "AES");
    }

    private static void checkLength(String keyId, byte[] raw) {
        if (raw.length != REQUIRED_KEY_LENGTH_BYTES) {
            throw new IllegalStateException("Encryption key '" + keyId + "' must decode to "
                    + REQUIRED_KEY_LENGTH_BYTES + " bytes for AES-256, but was " + raw.length
                    + ". Generate one with: openssl rand -base64 32");
        }
    }

    private static byte[] decodeWrapped(String keyId, String base64) {
        try {
            return Base64.getDecoder().decode(base64.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Wrapped encryption key '" + keyId + "' is not valid base64. It should be "
                    + "the base64 of the file `gcloud kms encrypt` wrote.", e);
        }
    }

    /** See the class comment, "Keys held in a key service". Compares without logging either value. */
    private static void crossCheck(String keyId, byte[] unwrapped, String clearBase64) {
        if (clearBase64 == null || clearBase64.isBlank()
                || CryptoProperties.LOCAL_DEV_PLACEHOLDER.equals(clearBase64.trim())) {
            return;
        }
        byte[] clear;
        try {
            clear = Base64.getDecoder().decode(clearBase64.trim());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Encryption key '" + keyId + "' is set both wrapped and in clear, and the "
                    + "clear value is not valid base64.", e);
        }
        if (!MessageDigest.isEqual(clear, unwrapped)) {
            throw new IllegalStateException("Encryption key '" + keyId + "' is set both wrapped and in clear, and the "
                    + "key service returned a DIFFERENT key. Data stored under '" + keyId + "' would be unreadable. "
                    + "Re-wrap the key that is in use; see docs/security/encryption-key-management.md.");
        }
        String upper = keyId.trim().toUpperCase(java.util.Locale.ROOT);
        String clearVariable = "V1".equals(upper) ? "FINORA_ENCRYPTION_KEY" : "FINORA_SECURITY_ENCRYPTION_KEYS_" + upper;
        log.warn("Encryption key '{}' matches its wrapped copy in the key service. Delete the clear variable "
                + "({}) and redeploy.", keyId, clearVariable);
    }

    @Override
    public String activeKeyId() {
        return activeKeyId;
    }

    @Override
    public SecretKey activeKey() {
        return keys.get(activeKeyId);
    }

    @Override
    public SecretKey keyById(String keyId) {
        SecretKey key = keys.get(keyId);
        if (key == null) {
            // Hard failure by design -- see KeyProvider#keyById. Data written under this id cannot
            // be read, and that needs to be loud.
            throw new IllegalStateException("No encryption key configured with id '" + keyId
                    + "'. Values written under it cannot be decrypted until it is restored. "
                    + "Configured ids: " + keys.keySet());
        }
        return key;
    }
}
