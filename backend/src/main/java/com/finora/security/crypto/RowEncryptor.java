package com.finora.security.crypto;

import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Objects;
import java.util.UUID;

/**
 * Encrypts one value of a customer's row under that customer's own data key (FYN-05 phase 2, design
 * {@code docs/security/fyn-05-row-field-encryption-design.md} §5). Nothing calls this yet; phase 3
 * moves transaction text onto it.
 *
 * <h2>Stored form</h2>
 * One text value: {@code r1:<key version>:<base64 of [12-byte IV || ciphertext+tag]>}. {@code r1} is
 * the format, so a later format can be told apart; the key version names which of the customer's
 * keys to use, so their key can rotate one row at a time.
 *
 * <h2>Bound to customer and place</h2>
 * AES-256-GCM with additional authenticated data made of the customer's id and a caller-given
 * <em>context</em> naming where the value lives, for example {@code transactions.description:<row id>}.
 * A value copied into another customer's row, another column or another row then fails to decrypt
 * instead of showing the wrong person's data. Callers must pass the same context when reading as
 * when writing, so it may only contain things that never change for the life of the value.
 *
 * <h2>Nulls</h2>
 * {@code null} in, {@code null} out, in both directions: a column with no value has nothing to
 * hide, and encrypting "nothing" into something would make empty and unset look the same.
 */
@Service
public class RowEncryptor {

    static final String FORMAT = "r1";

    private static final int IV_LENGTH_BYTES = 12;
    private static final int TAG_LENGTH_BITS = 128;
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";

    private final UserKeyService userKeys;
    private final SecureRandom secureRandom = new SecureRandom();

    public RowEncryptor(UserKeyService userKeys) {
        this.userKeys = userKeys;
    }

    /**
     * @param userId    the customer who owns the row; their key encrypts the value
     * @param context   where the value is stored, fixed for its lifetime (table, column, row id)
     * @param plaintext the value, or {@code null}
     * @return the stored form, or {@code null} for a {@code null} value
     */
    public String encrypt(UUID userId, String context, String plaintext) {
        validate(userId, context);
        if (plaintext == null) {
            return null;
        }
        UserKeyService.VersionedKey key = userKeys.activeKey(userId, UserKeyPurpose.ROW);
        byte[] iv = new byte[IV_LENGTH_BYTES];
        secureRandom.nextBytes(iv);
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key.key(), new GCMParameterSpec(TAG_LENGTH_BITS, iv));
            cipher.updateAAD(aad(userId, context));
            byte[] ciphertext = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + ciphertext.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(ciphertext, 0, combined, iv.length, ciphertext.length);
            return FORMAT + ":" + key.version() + ":" + Base64.getEncoder().encodeToString(combined);
        } catch (Exception e) {
            // Never the value, never the key: only where and under which version.
            throw new EncryptionException("Failed to encrypt a row value under customer key version "
                    + key.version(), e);
        }
    }

    /**
     * @param userId  the customer who owns the row
     * @param context exactly the context the value was encrypted with
     * @param stored  the stored form, or {@code null}
     * @return the value, or {@code null} for a {@code null} stored form
     * @throws EncryptionException if the stored form is malformed, was changed, was moved from
     *         another customer, column or row, or names a key the customer no longer has. GCM cannot
     *         tell these apart, and all of them mean the same thing to a caller: not readable.
     */
    public String decrypt(UUID userId, String context, String stored) {
        validate(userId, context);
        if (stored == null) {
            return null;
        }
        String[] parts = stored.split(":", 3);
        if (parts.length != 3 || !FORMAT.equals(parts[0])) {
            throw new EncryptionException("A stored row value is not in the " + FORMAT + " format.", null);
        }
        int version;
        byte[] combined;
        try {
            version = Integer.parseInt(parts[1]);
            combined = Base64.getDecoder().decode(parts[2]);
        } catch (IllegalArgumentException e) {
            throw new EncryptionException("A stored row value has an unreadable key version or body.", e);
        }
        if (version < 1) {
            throw new EncryptionException("A stored row value names key version " + version + ".", null);
        }
        if (combined.length < IV_LENGTH_BYTES + TAG_LENGTH_BITS / 8) {
            throw new EncryptionException("A stored row value is too short to be valid.", null);
        }
        try {
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, userKeys.keyByVersion(userId, UserKeyPurpose.ROW, version),
                    new GCMParameterSpec(TAG_LENGTH_BITS, combined, 0, IV_LENGTH_BYTES));
            cipher.updateAAD(aad(userId, context));
            byte[] plaintext = cipher.doFinal(combined, IV_LENGTH_BYTES, combined.length - IV_LENGTH_BYTES);
            return new String(plaintext, StandardCharsets.UTF_8);
        } catch (EncryptionException e) {
            throw e;
        } catch (Exception e) {
            throw new EncryptionException("Failed to decrypt a row value under customer key version " + version
                    + " -- it was changed, moved from another row, or the key is wrong.", e);
        }
    }

    /** {@code finora/row/r1|<customer id>|<context>}: the prefix keeps this AAD from ever matching
     *  one built for another purpose; the separator cannot occur in a UUID. */
    private static byte[] aad(UUID userId, String context) {
        return ("finora/row/" + FORMAT + "|" + userId + "|" + context).getBytes(StandardCharsets.UTF_8);
    }

    private static void validate(UUID userId, String context) {
        Objects.requireNonNull(userId, "userId");
        if (context == null || context.isBlank()) {
            throw new IllegalArgumentException("A row value needs a context naming where it is stored.");
        }
    }
}
