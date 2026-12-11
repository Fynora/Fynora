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

    // ── against the application.yml that ships ───────────────────────────────────────────────
    // The cases above describe the yml by hand. These read the real file, so the variable names
    // in the runbook are checked against the placeholders an operator's values actually land in.

    @Test
    void realYml_beforeAnyRotation_oneKeyAndItIsActive() throws Exception {
        CryptoProperties properties = bindRealYml(Map.of("FINORA_ENCRYPTION_KEY", OLD_KEY));

        assertThat(properties.getActiveKeyId()).isEqualTo("v1");
        assertThat(properties.usableKeys()).containsOnlyKeys("v1");
        assertThat(properties.usableKeys().get("v1")).isEqualTo(OLD_KEY);
    }

    @Test
    void realYml_runbookStepOne_addsTheSecondKeyAndKeepsWritingWithTheFirst() throws Exception {
        CryptoProperties properties = bindRealYml(Map.of(
                "FINORA_ENCRYPTION_KEY", OLD_KEY,
                "FINORA_SECURITY_ENCRYPTION_KEYS_V2", NEW_KEY));

        assertThat(properties.getActiveKeyId()).isEqualTo("v1");
        assertThat(properties.usableKeys()).containsOnlyKeys("v1", "v2");
        assertThat(new EncryptionService(new EnvironmentKeyProvider(properties)).encrypt("x").keyId()).isEqualTo("v1");
    }

    @Test
    void realYml_runbookStepTwo_writesWithTheSecondKeyAndStillReadsTheFirst() throws Exception {
        CryptoProperties stepOne = bindRealYml(Map.of("FINORA_ENCRYPTION_KEY", OLD_KEY));
        EncryptedValue writtenBefore = new EncryptionService(new EnvironmentKeyProvider(stepOne)).encrypt("kept");

        CryptoProperties properties = bindRealYml(Map.of(
                "FINORA_ENCRYPTION_KEY", OLD_KEY,
                "FINORA_SECURITY_ENCRYPTION_KEYS_V2", NEW_KEY,
                "FINORA_ENCRYPTION_ACTIVE_KEY_ID", "v2"));

        EncryptionService service = new EncryptionService(new EnvironmentKeyProvider(properties));
        assertThat(service.encrypt("x").keyId()).isEqualTo("v2");
        assertThat(service.decrypt(writtenBefore)).isEqualTo("kept");
    }

    @Test
    void realYml_runbookStepFour_theOldVariableIsGoneAndTheBackendStillStarts() throws Exception {
        CryptoProperties properties = bindRealYml(Map.of(
                "FINORA_SECURITY_ENCRYPTION_KEYS_V2", NEW_KEY,
                "FINORA_ENCRYPTION_ACTIVE_KEY_ID", "v2",
                "FINORA_ENCRYPTION_RETIRED_KEY_IDS", "v1"));

        assertThat(properties.usableKeys()).containsOnlyKeys("v2");
        assertThat(new EncryptionService(new EnvironmentKeyProvider(properties)).encrypt("x").keyId()).isEqualTo("v2");
    }

    /** FYN-06: the variable names the Cloud KMS runbook gives land where the provider reads them. */
    @Test
    void realYml_keyService_bindsTheRunbookVariables_andTheDeletedClearKeyIsNotTreatedAsOne() throws Exception {
        CryptoProperties off = bindRealYml(Map.of("FINORA_ENCRYPTION_KEY", OLD_KEY));
        assertThat(off.getKms().isEnabled()).isFalse();
        assertThat(off.usableWrappedKeys()).isEmpty();

        CryptoProperties on = bindRealYml(Map.of(
                "FINORA_KMS_ENABLED", "true",
                "FINORA_KMS_KEY_NAME", "projects/p/locations/us-west1/keyRings/r/cryptoKeys/k",
                "FINORA_KMS_CREDENTIALS_BASE64", "e30=",
                "FINORA_ENCRYPTION_KEY_WRAPPED", "d3JhcHBlZA=="));

        assertThat(on.getKms().isEnabled()).isTrue();
        assertThat(on.getKms().getKeyName()).isEqualTo("projects/p/locations/us-west1/keyRings/r/cryptoKeys/k");
        assertThat(on.getKms().getCredentialsBase64()).isEqualTo("e30=");
        assertThat(on.getKms().getEndpoint()).isEqualTo("https://cloudkms.googleapis.com");
        assertThat(on.usableWrappedKeys()).containsExactly(Map.entry("v1", "d3JhcHBlZA=="));
        // FINORA_ENCRYPTION_KEY unset: v1 falls back to the placeholder, which is not a clear key here.
        assertThat(on.usableKeys().get("v1")).isEqualTo(CryptoProperties.LOCAL_DEV_PLACEHOLDER);
        assertThat(on.clearKeys()).doesNotContainKey("v1");
    }

    /** FYN-06, runbook 8.7: a second wrapped id during a rotation, from a Railway variable alone. */
    @Test
    void realYml_keyService_aSecondWrappedIdBindsFromItsVariable() throws Exception {
        CryptoProperties properties = bindRealYml(Map.of(
                "FINORA_KMS_ENABLED", "true",
                "FINORA_ENCRYPTION_KEY_WRAPPED", "d3JhcHBlZA==",
                "FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2", "c2Vjb25k"));

        assertThat(properties.usableWrappedKeys())
                .containsOnly(Map.entry("v1", "d3JhcHBlZA=="), Map.entry("v2", "c2Vjb25k"));

        // The spelling with an underscore inside WRAPPEDKEYS does not bind: the runbook must not use it.
        CryptoProperties misspelt = bindRealYml(Map.of(
                "FINORA_KMS_ENABLED", "true",
                "FINORA_ENCRYPTION_KEY_WRAPPED", "d3JhcHBlZA==",
                "FINORA_SECURITY_ENCRYPTION_KMS_WRAPPED_KEYS_V2", "c2Vjb25k"));
        assertThat(misspelt.usableWrappedKeys()).containsOnlyKeys("v1");
    }

    /** FYN-06 with production's variables after the 2026-12-09 rotation and runbook section 8 done. */
    @Test
    void realYml_keyService_productionAfterTheRotation() throws Exception {
        CryptoProperties properties = bindRealYml(Map.of(
                "FINORA_ENCRYPTION_ACTIVE_KEY_ID", "v2",
                "FINORA_ENCRYPTION_RETIRED_KEY_IDS", "v1",
                "FINORA_KMS_ENABLED", "true",
                "FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2", "c2Vjb25k"));

        assertThat(properties.getActiveKeyId()).isEqualTo("v2");
        assertThat(properties.usableWrappedKeys()).containsOnly(Map.entry("v2", "c2Vjb25k"));
        assertThat(properties.clearKeys()).isEmpty();
    }

    private static CryptoProperties bindRealYml(Map<String, Object> railwayVariables) throws Exception {
        MutablePropertySources sources = new MutablePropertySources();
        sources.addLast(new SystemEnvironmentPropertySource("systemEnvironment", railwayVariables));
        new org.springframework.boot.env.YamlPropertySourceLoader()
                .load("applicationYml", new org.springframework.core.io.ClassPathResource("application.yml"))
                .forEach(sources::addLast);
        return new Binder(ConfigurationPropertySources.from(sources),
                new org.springframework.boot.context.properties.bind.PropertySourcesPlaceholdersResolver(sources))
                .bind("finora.security.encryption", CryptoProperties.class).get();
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
