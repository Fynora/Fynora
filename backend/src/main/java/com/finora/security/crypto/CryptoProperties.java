package com.finora.security.crypto;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.context.annotation.Configuration;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Encryption key configuration. See {@link EnvironmentKeyProvider} for the shape and why keys are a
 * map rather than a single value.
 *
 * <p>Like {@code SmsProperties}, this holds no default for the secret itself — an unset key must
 * fail rather than fall back to something. Unlike SMS (where an unconfigured provider degrades to a
 * silent no-op), there is no safe degraded mode here: writing an integration token without
 * encryption would put a live third-party credential in the database in plaintext.
 * {@code ProductionConfigValidator} enforces this at boot for the prod profile.
 */
@Configuration
@ConfigurationProperties(prefix = "finora.security.encryption")
public class CryptoProperties {

    /**
     * The public local-development key application.yml falls back to for {@code v1}. It is in git and
     * identical for every developer, so it protects nothing: {@code ProductionConfigValidator}
     * refuses to start production on it, and {@link EnvironmentKeyProvider} never treats it as a
     * second opinion on a key the key service supplies.
     */
    public static final String LOCAL_DEV_PLACEHOLDER = "Zmlub3JhLWxvY2FsLWRldi1rZXktRE8tTk9ULVVTRSE=";

    /** Which configured key new ciphertext is written under. */
    private String activeKeyId;

    /** id -> base64-encoded 32-byte key. LinkedHashMap so the ids report in configuration order in
     *  the startup error messages, which is easier to reconcile against a config file. */
    private Map<String, String> keys = new LinkedHashMap<>();

    /**
     * Key ids that are finished with: nothing is stored under them any more, and their key has been
     * deleted from the environment.
     *
     * <p>This exists because of how the first key is declared. application.yml binds {@code v1} to
     * {@code FINORA_ENCRYPTION_KEY} with the public local-dev key as its default, so deleting that
     * variable does not remove {@code v1}: it turns it into the placeholder, and
     * {@code ProductionConfigValidator} then refuses to start. Without a way to say "v1 is gone",
     * the only way to finish a rotation would be to leave the old key in the environment for good,
     * which is the one thing a rotation after a leak must not do.
     *
     * <p>A retired id is treated everywhere as if it had never been configured. Data still stored
     * under it becomes unreadable, loudly, exactly as for any unknown id; the rotation runbook's
     * count of what is left under the old key is what makes that safe to set.
     */
    private List<String> retiredKeyIds = new ArrayList<>();

    /** Keys held by a key service instead of in clear in the environment (FYN-06). Off by default. */
    private Kms kms = new Kms();

    public String getActiveKeyId() { return activeKeyId; }
    public void setActiveKeyId(String activeKeyId) { this.activeKeyId = activeKeyId; }

    public Map<String, String> getKeys() { return keys; }
    public void setKeys(Map<String, String> keys) { this.keys = keys; }

    public List<String> getRetiredKeyIds() { return retiredKeyIds; }
    public void setRetiredKeyIds(List<String> retiredKeyIds) { this.retiredKeyIds = retiredKeyIds; }

    public Kms getKms() { return kms; }
    public void setKms(Kms kms) { this.kms = kms; }

    /** {@link #getKeys()} without the retired ids: the keys this deployment actually holds. Every
     *  consumer reads this, never the raw map. */
    public Map<String, String> usableKeys() {
        Map<String, String> usable = new LinkedHashMap<>(keys);
        if (retiredKeyIds != null) {
            retiredKeyIds.forEach(id -> usable.remove(id == null ? null : id.trim()));
        }
        return usable;
    }

    /**
     * The wrapped keys this deployment unwraps through the key service: none while the key service
     * is off, and never a retired id or a blank value. A blank value is how application.yml leaves
     * {@code v1} unwrapped by default, so blank means "not wrapped", not "wrapped and empty".
     */
    public Map<String, String> usableWrappedKeys() {
        Map<String, String> wrapped = new LinkedHashMap<>();
        if (kms == null || !kms.isEnabled() || kms.getWrappedKeys() == null) return wrapped;
        kms.getWrappedKeys().forEach((id, value) -> {
            if (value != null && !value.isBlank()) wrapped.put(id, value.trim());
        });
        if (retiredKeyIds != null) {
            retiredKeyIds.forEach(id -> wrapped.remove(id == null ? null : id.trim()));
        }
        return wrapped;
    }

    /**
     * The keys read in clear from the environment: {@link #usableKeys()} minus every id the key
     * service supplies. For such an id the clear entry is at most a cross-check (see
     * {@link EnvironmentKeyProvider}) and, once its variable is deleted, only application.yml's
     * placeholder default -- which must not then make production refuse to start.
     */
    public Map<String, String> clearKeys() {
        Map<String, String> clear = usableKeys();
        usableWrappedKeys().keySet().forEach(clear::remove);
        return clear;
    }

    /**
     * Google Cloud KMS settings. When enabled, each entry of {@link #getWrappedKeys()} is the
     * base64 ciphertext Cloud KMS returned for one 32-byte data key (wrapped with
     * {@code gcloud kms encrypt}); it is unwrapped once at startup and held only in memory. See
     * docs/security/encryption-key-management.md, "Holding the key in Cloud KMS".
     */
    public static class Kms {

        private boolean enabled;

        /** Full resource name of the CryptoKey (not a key version):
         *  {@code projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>}. */
        private String keyName;

        /** Base64 of a service-account JSON key that may only decrypt with {@link #keyName}. */
        private String credentialsBase64;

        /** Overridable only so tests can point at a local fake. */
        private String endpoint = "https://cloudkms.googleapis.com";

        /** id -> base64 ciphertext of that id's data key. */
        private Map<String, String> wrappedKeys = new LinkedHashMap<>();

        public boolean isEnabled() { return enabled; }
        public void setEnabled(boolean enabled) { this.enabled = enabled; }

        public String getKeyName() { return keyName; }
        public void setKeyName(String keyName) { this.keyName = keyName; }

        public String getCredentialsBase64() { return credentialsBase64; }
        public void setCredentialsBase64(String credentialsBase64) { this.credentialsBase64 = credentialsBase64; }

        public String getEndpoint() { return endpoint; }
        public void setEndpoint(String endpoint) { this.endpoint = endpoint; }

        public Map<String, String> getWrappedKeys() { return wrappedKeys; }
        public void setWrappedKeys(Map<String, String> wrappedKeys) { this.wrappedKeys = wrappedKeys; }
    }
}
