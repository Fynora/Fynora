package com.finora.security.crypto;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.SystemEnvironmentPropertySource;

import java.util.Base64;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The rotation runbook tells an operator to add the new key as an environment variable, with no
 * code change and no deploy of a new build. This pins the exact variable names that instruction
 * relies on: if they stopped binding, the backend would refuse to start in the middle of a
 * rotation, with the active key id pointing at a key it cannot find.
 */
class SecondKeyFromEnvironmentTest {

    private static final String OLD_KEY = Base64.getEncoder().encodeToString(new byte[32]);
    private static final String NEW_KEY = Base64.getEncoder().encodeToString(filled((byte) 7));

    @Test
    void aSecondKeyAndTheActiveIdAreReadFromEnvironmentVariablesAlone() {
        MutablePropertySources sources = new MutablePropertySources();
        // What Railway supplies.
        sources.addLast(new SystemEnvironmentPropertySource("systemEnvironment", Map.of(
                "FINORA_SECURITY_ENCRYPTION_KEYS_V2", NEW_KEY,
                "FINORA_SECURITY_ENCRYPTION_ACTIVE_KEY_ID", "v2")));
        // What application.yml already declares, after its own placeholders are resolved.
        sources.addLast(new MapPropertySource("applicationYml", Map.of(
                "finora.security.encryption.active-key-id", "v1",
                "finora.security.encryption.keys.v1", OLD_KEY)));

        CryptoProperties properties = new Binder(ConfigurationPropertySources.from(sources))
                .bind("finora.security.encryption", CryptoProperties.class).get();

        assertThat(properties.getActiveKeyId()).isEqualTo("v2");
        assertThat(properties.getKeys()).containsOnlyKeys("v1", "v2");

        EnvironmentKeyProvider provider = new EnvironmentKeyProvider(properties);
        EncryptionService service = new EncryptionService(provider);
        assertThat(service.encrypt("x").keyId()).isEqualTo("v2");
        // Still readable: what was written before the rotation began.
        assertThat(provider.keyById("v1")).isNotNull();
    }

    /** The last step of a rotation: the old variable is deleted, so v1 falls back to the yml's
     *  public placeholder, and the retired list is what keeps that from being a key at all. */
    @Test
    void onceTheOldKeyIsRetired_itsVariableCanBeDeleted_andItsIdNoLongerResolves() {
        String placeholder = "Zmlub3JhLWxvY2FsLWRldi1rZXktRE8tTk9ULVVTRSE=";
        MutablePropertySources sources = new MutablePropertySources();
        sources.addLast(new SystemEnvironmentPropertySource("systemEnvironment", Map.of(
                "FINORA_SECURITY_ENCRYPTION_KEYS_V2", NEW_KEY)));
        sources.addLast(new MapPropertySource("applicationYml", Map.of(
                "finora.security.encryption.active-key-id", "v2",
                "finora.security.encryption.retired-key-ids", "v1",
                "finora.security.encryption.keys.v1", placeholder)));

        CryptoProperties properties = new Binder(ConfigurationPropertySources.from(sources))
                .bind("finora.security.encryption", CryptoProperties.class).get();

        assertThat(properties.usableKeys()).containsOnlyKeys("v2");
        EnvironmentKeyProvider provider = new EnvironmentKeyProvider(properties);
        assertThat(provider.activeKeyId()).isEqualTo("v2");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> provider.keyById("v1"))
                .isInstanceOf(IllegalStateException.class);
    }

    /** What the yml resolves to on every deployment that has never rotated: an empty string. */
    @Test
    void anUnsetRetiredListRetiresNothing() {
        MutablePropertySources sources = new MutablePropertySources();
        sources.addLast(new MapPropertySource("applicationYml", Map.of(
                "finora.security.encryption.active-key-id", "v1",
                "finora.security.encryption.retired-key-ids", "",
                "finora.security.encryption.keys.v1", OLD_KEY)));

        CryptoProperties properties = new Binder(ConfigurationPropertySources.from(sources))
                .bind("finora.security.encryption", CryptoProperties.class).get();

        assertThat(properties.usableKeys()).containsOnlyKeys("v1");
    }

    /** The re-key job's switches have no yml entry; the runbook sets them by these variable names. */
    @Test
    void theRekeySwitchesAreReachableByTheVariableNamesTheRunbookGives() {
        SystemEnvironmentPropertySource railway = new SystemEnvironmentPropertySource("systemEnvironment", Map.of(
                "APP_ENCRYPTION_REKEY_ENABLED", "true",
                "APP_ENCRYPTION_REKEY_DELETE_OLD_OBJECTS_AFTER_MINUTES", "90"));

        assertThat(railway.getProperty("app.encryption.rekey.enabled")).isEqualTo("true");
        assertThat(railway.getProperty("app.encryption.rekey.delete-old-objects-after-minutes")).isEqualTo("90");
    }

    /** Retiring the key still in use must stop the boot, not start writing under nothing. */
    @Test
    void retiringTheActiveKeyRefusesToStart() {
        CryptoProperties properties = new CryptoProperties();
        properties.setActiveKeyId("v1");
        properties.setKeys(new java.util.LinkedHashMap<>(Map.of("v1", OLD_KEY)));
        properties.setRetiredKeyIds(java.util.List.of("v1"));

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new EnvironmentKeyProvider(properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("v1");
    }

    private static byte[] filled(byte value) {
        byte[] bytes = new byte[32];
        java.util.Arrays.fill(bytes, value);
        return bytes;
    }
}
