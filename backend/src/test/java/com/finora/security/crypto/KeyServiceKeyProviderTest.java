package com.finora.security.crypto;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * FYN-06. {@link EnvironmentKeyProvider} with keys held in a key service. The unwrapper here is a
 * stand-in that "unwraps" by looking the ciphertext up; Cloud KMS itself is covered by
 * {@link GoogleCloudKmsKeyUnwrapperTest}.
 */
class KeyServiceKeyProviderTest {

    private static final byte[] KEY = filled((byte) 9);
    private static final byte[] OTHER_KEY = filled((byte) 3);
    private static final String WRAPPED_V1 = b64("wrapped-v1".getBytes(StandardCharsets.UTF_8));

    private final List<String> unwrapped = new ArrayList<>();

    /** Unwraps exactly WRAPPED_V1 to KEY; anything else is "a different key's ciphertext". */
    private final KeyUnwrapper fake = (keyId, wrapped) -> {
        unwrapped.add(keyId);
        if (!b64(wrapped).equals(WRAPPED_V1)) throw new IllegalStateException("Cloud KMS could not unwrap key '" + keyId + "'");
        return KEY.clone();
    };

    private static CryptoProperties props(String activeKeyId, Map<String, String> clear, boolean kmsOn,
                                          Map<String, String> wrapped) {
        CryptoProperties p = new CryptoProperties();
        p.setActiveKeyId(activeKeyId);
        p.setKeys(new LinkedHashMap<>(clear));
        p.getKms().setEnabled(kmsOn);
        p.getKms().setWrappedKeys(new LinkedHashMap<>(wrapped));
        return p;
    }

    @Test
    void theUnwrappedKeyIsUsed_whenTheClearVariableHasBeenDeleted() {
        // application.yml gives v1 the public placeholder once FINORA_ENCRYPTION_KEY is gone.
        var provider = new EnvironmentKeyProvider(props("v1",
                Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER), true, Map.of("v1", WRAPPED_V1)), fake);

        assertThat(provider.activeKey().getEncoded()).isEqualTo(KEY);
        assertThat(unwrapped).containsExactly("v1");
    }

    @Test
    void duringTheSwitch_aClearCopyThatMatchesIsAccepted() {
        var provider = new EnvironmentKeyProvider(props("v1",
                Map.of("v1", b64(KEY)), true, Map.of("v1", WRAPPED_V1)), fake);

        assertThat(provider.keyById("v1").getEncoded()).isEqualTo(KEY);
    }

    @Test
    void duringTheSwitch_aClearCopyThatDiffersStopsStartup() {
        // Someone wrapped a different key than the one the stored data was written under.
        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of("v1", b64(OTHER_KEY)), true, Map.of("v1", WRAPPED_V1)), fake))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("DIFFERENT key")
                .hasMessageNotContaining(b64(OTHER_KEY))
                .hasMessageNotContaining(b64(KEY));
    }

    @Test
    void valuesWrittenBeforeTheSwitchStillDecryptAfterIt() {
        // The whole promise of phase 1: same key, new home, nothing to re-encrypt.
        var before = new EncryptionService(new EnvironmentKeyProvider(props("v1",
                Map.of("v1", b64(KEY)), false, Map.of())));
        EncryptedValue stored = before.encrypt("a refresh token");

        var after = new EncryptionService(new EnvironmentKeyProvider(props("v1",
                Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER), true, Map.of("v1", WRAPPED_V1)), fake));

        assertThat(after.decrypt(stored)).isEqualTo("a refresh token");
    }

    @Test
    void switchedOnWithNothingWrapped_stopsStartup() {
        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of("v1", b64(KEY)), true, Map.of("v1", "  ")), fake))
                .hasMessageContaining("FINORA_ENCRYPTION_KEY_WRAPPED");
    }

    @Test
    void switchedOff_aWrappedValueIsIgnored_andTheKeyServiceIsNeverAsked() {
        var provider = new EnvironmentKeyProvider(props("v1",
                Map.of("v1", b64(KEY)), false, Map.of("v1", WRAPPED_V1)), fake);

        assertThat(provider.activeKey().getEncoded()).isEqualTo(KEY);
        assertThat(unwrapped).isEmpty();
    }

    @Test
    void aWrappedValueThatIsNotBase64StopsStartup() {
        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of(), true, Map.of("v1", "not base64 !!!")), fake))
                .hasMessageContaining("not valid base64");
    }

    @Test
    void anUnwrappedKeyOfTheWrongLengthStopsStartup() {
        KeyUnwrapper shortKey = (keyId, wrapped) -> new byte[16];

        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of(), true, Map.of("v1", WRAPPED_V1)), shortKey))
                .hasMessageContaining("32 bytes");
    }

    @Test
    void aKeyServiceFailureStopsStartup() {
        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of(), true, Map.of("v1", b64("from-another-key".getBytes(StandardCharsets.UTF_8)))), fake))
                .hasMessageContaining("Cloud KMS could not unwrap key 'v1'");
    }

    @Test
    void duringARotation_oneKeyCanBeWrappedAndTheOtherClear() {
        var provider = new EnvironmentKeyProvider(props("v2",
                Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER, "v2", b64(OTHER_KEY)),
                true, Map.of("v1", WRAPPED_V1)), fake);

        assertThat(provider.activeKey().getEncoded()).isEqualTo(OTHER_KEY);
        assertThat(provider.keyById("v1").getEncoded()).isEqualTo(KEY);
    }

    @Test
    void aRetiredWrappedKeyIsNotUnwrapped() {
        CryptoProperties p = props("v2", Map.of("v2", b64(OTHER_KEY)), true,
                Map.of("v1", WRAPPED_V1, "v2", ""));
        p.setRetiredKeyIds(List.of("v1"));
        // v2 is clear, v1 retired: nothing is wrapped and in use, which is a configuration error.
        assertThatThrownBy(() -> new EnvironmentKeyProvider(p, fake))
                .hasMessageContaining("no wrapped key")
                .hasMessageContaining("FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2")
                .hasMessageContaining("[v1]")
                .hasMessageContaining("retired");
        assertThat(unwrapped).isEmpty();
    }

    /** Production since the 2026-12-09 rotation: v2 active, v1 retired and its variable deleted.
     *  Runbook section 8 wraps v2; after deploy 2 its clear variable is gone too. */
    @Test
    void productionAfterTheRotation_v2WrappedAndItsClearCopyDeleted_v1Retired() {
        // v1 falls back to the yml placeholder (FINORA_ENCRYPTION_KEY deleted) and is retired.
        CryptoProperties p = props("v2", Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER), true,
                Map.of("v1", "", "v2", WRAPPED_V1));
        p.setRetiredKeyIds(List.of("v1"));

        var provider = new EnvironmentKeyProvider(p, fake);

        assertThat(provider.activeKey().getEncoded()).isEqualTo(KEY);
        assertThat(unwrapped).containsExactly("v2");
        assertThatThrownBy(() -> provider.keyById("v1")).isInstanceOf(RuntimeException.class);
    }

    @Test
    void productionAfterTheRotation_deploy1_theClearV2IsCrossChecked() {
        CryptoProperties wrong = props("v2", Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER, "v2", b64(OTHER_KEY)),
                true, Map.of("v2", WRAPPED_V1));
        wrong.setRetiredKeyIds(List.of("v1"));
        assertThatThrownBy(() -> new EnvironmentKeyProvider(wrong, fake)).hasMessageContaining("DIFFERENT key");

        CryptoProperties right = props("v2", Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER, "v2", b64(KEY)),
                true, Map.of("v2", WRAPPED_V1));
        right.setRetiredKeyIds(List.of("v1"));
        assertThat(new EnvironmentKeyProvider(right, fake).activeKey().getEncoded()).isEqualTo(KEY);
    }

    /** The mistake the first runbook draft invited: wrapping today's key into v1's slot. */
    @Test
    void productionAfterTheRotation_wrappingIntoTheRetiredV1Slot_namesTheRightVariable() {
        CryptoProperties p = props("v2", Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER), true,
                Map.of("v1", WRAPPED_V1));
        p.setRetiredKeyIds(List.of("v1"));

        assertThatThrownBy(() -> new EnvironmentKeyProvider(p, fake))
                .hasMessageContaining("active key is 'v2'")
                .hasMessageContaining("FINORA_SECURITY_ENCRYPTION_KMS_WRAPPEDKEYS_V2");
        assertThat(unwrapped).isEmpty();
    }

    @Test
    void theOneArgumentConstructorRefusesAWrappedKey() {
        assertThatThrownBy(() -> new EnvironmentKeyProvider(props("v1",
                Map.of(), true, Map.of("v1", WRAPPED_V1))))
                .hasMessageContaining("switched off");
    }

    @Test
    void clearKeysLeavesOutWhatTheKeyServiceSupplies_onlyWhileItIsOn() {
        CryptoProperties on = props("v1", Map.of("v1", CryptoProperties.LOCAL_DEV_PLACEHOLDER, "v2", b64(KEY)),
                true, Map.of("v1", WRAPPED_V1));
        assertThat(on.clearKeys()).containsOnlyKeys("v2");

        CryptoProperties off = props("v1", Map.of("v1", b64(KEY)), false, Map.of("v1", WRAPPED_V1));
        assertThat(off.clearKeys()).containsOnlyKeys("v1");
        assertThat(off.usableWrappedKeys()).isEmpty();
    }

    private static String b64(byte[] bytes) {
        return Base64.getEncoder().encodeToString(bytes);
    }

    private static byte[] filled(byte value) {
        byte[] bytes = new byte[32];
        java.util.Arrays.fill(bytes, value);
        return bytes;
    }
}
