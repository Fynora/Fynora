package com.finora.security.crypto;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The stored form and its binding to customer and place; the key table is {@code UserKeyServiceIT}. */
class RowEncryptorTest {

    private static final String CONTEXT = "transactions.description:11111111-1111-1111-1111-111111111111";

    private final UUID alice = UUID.randomUUID();
    private final UUID bob = UUID.randomUUID();
    private final SecretKey aliceKey = randomKey();
    private final SecretKey bobKey = randomKey();

    private UserKeyService keys;
    private RowEncryptor encryptor;

    @BeforeEach
    void setUp() {
        keys = mock(UserKeyService.class);
        when(keys.activeKey(alice, UserKeyPurpose.ROW)).thenReturn(new UserKeyService.VersionedKey(1, aliceKey));
        when(keys.activeKey(bob, UserKeyPurpose.ROW)).thenReturn(new UserKeyService.VersionedKey(1, bobKey));
        when(keys.keyByVersion(alice, UserKeyPurpose.ROW, 1)).thenReturn(aliceKey);
        when(keys.keyByVersion(bob, UserKeyPurpose.ROW, 1)).thenReturn(bobKey);
        when(keys.keyByVersion(any(), eq(UserKeyPurpose.ROW), eq(99)))
                .thenThrow(new EncryptionException("no such version", null));
        encryptor = new RowEncryptor(keys);
    }

    @Test
    void roundTrips_textEmptyAndUnicode() {
        for (String value : new String[] {"NEFT/ACME LTD/salary", "", "₹ 500 — चाय", "a:b:c"}) {
            String stored = encryptor.encrypt(alice, CONTEXT, value);
            assertThat(encryptor.decrypt(alice, CONTEXT, stored)).isEqualTo(value);
        }
    }

    @Test
    void storedFormIsFormatVersionAndBase64_withNoPlaintext() {
        String stored = encryptor.encrypt(alice, CONTEXT, "ravi kumar");

        String[] parts = stored.split(":", 3);
        assertThat(parts[0]).isEqualTo("r1");
        assertThat(parts[1]).isEqualTo("1");
        assertThat(Base64.getDecoder().decode(parts[2])).hasSize(12 + "ravi kumar".length() + 16);
        assertThat(stored).doesNotContain("ravi");
    }

    @Test
    void theSameValueEncryptsDifferentlyEachTime() {
        assertThat(encryptor.encrypt(alice, CONTEXT, "same")).isNotEqualTo(encryptor.encrypt(alice, CONTEXT, "same"));
    }

    @Test
    void nullStaysNull_withoutTouchingAnyKey() {
        assertThat(encryptor.encrypt(alice, CONTEXT, null)).isNull();
        assertThat(encryptor.decrypt(alice, CONTEXT, null)).isNull();
        verifyNoInteractions(keys);
    }

    @Test
    void aValueMovedToAnotherRowOrColumn_doesNotDecrypt() {
        String stored = encryptor.encrypt(alice, CONTEXT, "secret");

        assertThatThrownBy(() -> encryptor.decrypt(alice,
                "transactions.description:22222222-2222-2222-2222-222222222222", stored))
                .isInstanceOf(EncryptionException.class);
        assertThatThrownBy(() -> encryptor.decrypt(alice,
                "transactions.merchant:11111111-1111-1111-1111-111111111111", stored))
                .isInstanceOf(EncryptionException.class);
    }

    /** Even if two customers somehow shared a key, the customer id in the AAD keeps them apart. */
    @Test
    void aValueMovedToAnotherCustomer_doesNotDecrypt_evenUnderTheSameKey() {
        String stored = encryptor.encrypt(alice, CONTEXT, "secret");
        assertThatThrownBy(() -> encryptor.decrypt(bob, CONTEXT, stored)).isInstanceOf(EncryptionException.class);

        when(keys.keyByVersion(bob, UserKeyPurpose.ROW, 1)).thenReturn(aliceKey);
        assertThatThrownBy(() -> encryptor.decrypt(bob, CONTEXT, stored)).isInstanceOf(EncryptionException.class);
    }

    @Test
    void aChangedByte_doesNotDecrypt() {
        String stored = encryptor.encrypt(alice, CONTEXT, "secret");
        String[] parts = stored.split(":", 3);
        byte[] body = Base64.getDecoder().decode(parts[2]);
        body[body.length - 1] ^= 1;
        String tampered = parts[0] + ":" + parts[1] + ":" + Base64.getEncoder().encodeToString(body);

        assertThatThrownBy(() -> encryptor.decrypt(alice, CONTEXT, tampered))
                .isInstanceOf(EncryptionException.class)
                .hasMessageNotContaining("secret");
    }

    @Test
    void malformedStoredForms_areRefusedAsUnreadable() {
        String good = encryptor.encrypt(alice, CONTEXT, "x");
        String body = good.split(":", 3)[2];
        String[] bad = {
                "", "plain text", "r1", "r1:1", "r2:1:" + body, "r1:x:" + body, "r1:0:" + body, "r1:-1:" + body,
                "r1:1:not*base64", "r1:1:", "r1:1:" + Base64.getEncoder().encodeToString(new byte[27]),
        };
        for (String stored : bad) {
            assertThatThrownBy(() -> encryptor.decrypt(alice, CONTEXT, stored))
                    .as(stored)
                    .isInstanceOf(EncryptionException.class);
        }
    }

    @Test
    void aVersionTheCustomerDoesNotHave_isUnreadable() {
        String body = encryptor.encrypt(alice, CONTEXT, "x").split(":", 3)[2];
        assertThatThrownBy(() -> encryptor.decrypt(alice, CONTEXT, "r1:99:" + body))
                .isInstanceOf(EncryptionException.class);
    }

    @Test
    void aMissingContextOrCustomer_isAProgrammingError() {
        assertThatThrownBy(() -> encryptor.encrypt(alice, " ", "x")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> encryptor.encrypt(alice, null, "x")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> encryptor.decrypt(alice, "", "r1:1:AAAA")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> encryptor.encrypt(null, CONTEXT, "x")).isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> encryptor.decrypt(null, CONTEXT, null)).isInstanceOf(NullPointerException.class);
    }

    @Test
    void writesUseTheNewestVersion_andReadsUseTheVersionStored() {
        SecretKey newer = randomKey();
        String underOne = encryptor.encrypt(alice, CONTEXT, "old");
        when(keys.activeKey(alice, UserKeyPurpose.ROW)).thenReturn(new UserKeyService.VersionedKey(2, newer));
        when(keys.keyByVersion(alice, UserKeyPurpose.ROW, 2)).thenReturn(newer);

        String underTwo = encryptor.encrypt(alice, CONTEXT, "new");

        assertThat(underTwo).startsWith("r1:2:");
        assertThat(encryptor.decrypt(alice, CONTEXT, underOne)).isEqualTo("old");
        assertThat(encryptor.decrypt(alice, CONTEXT, underTwo)).isEqualTo("new");
    }

    private static SecretKey randomKey() {
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        return new SecretKeySpec(raw, "AES");
    }
}
