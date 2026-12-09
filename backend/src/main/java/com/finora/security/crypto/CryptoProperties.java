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

    public String getActiveKeyId() { return activeKeyId; }
    public void setActiveKeyId(String activeKeyId) { this.activeKeyId = activeKeyId; }

    public Map<String, String> getKeys() { return keys; }
    public void setKeys(Map<String, String> keys) { this.keys = keys; }

    public List<String> getRetiredKeyIds() { return retiredKeyIds; }
    public void setRetiredKeyIds(List<String> retiredKeyIds) { this.retiredKeyIds = retiredKeyIds; }

    /** {@link #getKeys()} without the retired ids: the keys this deployment actually holds. Every
     *  consumer reads this, never the raw map. */
    public Map<String, String> usableKeys() {
        Map<String, String> usable = new LinkedHashMap<>(keys);
        if (retiredKeyIds != null) {
            retiredKeyIds.forEach(id -> usable.remove(id == null ? null : id.trim()));
        }
        return usable;
    }
}
