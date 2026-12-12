package com.finora.security.crypto;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * One random data key per customer and purpose (FYN-05 phase 2, design
 * {@code docs/security/fyn-05-row-field-encryption-design.md} §5).
 *
 * <h2>Envelope</h2>
 * Each key is 32 random bytes, stored in {@code user_data_keys} wrapped by {@link EncryptionService}
 * under the master key, with the master's id in {@code encryption_key_id}. The master itself comes
 * from Cloud KMS at boot, so opening a customer's key is a local AES operation, not a network call.
 * A master rotation rewraps these rows through the ordinary re-key sweep
 * ({@code RekeyTargets#userDataKeyRekeyTarget}); the customer key inside does not change, so nothing
 * encrypted under it has to move.
 *
 * <h2>Created once, read back from the table</h2>
 * The first use creates version 1 with {@code ON CONFLICT DO NOTHING}, in its own committed
 * transaction, and then reads the row back. Two reasons, both about never handing out a key the
 * table does not hold:
 * <ul>
 *   <li>Two servers creating a key for the same customer at once: one insert wins, and both use the
 *       winner's key, because both read it back.</li>
 *   <li>A caller's transaction that rolls back: had the key been inserted inside it, the row would
 *       vanish while this server kept the key in memory, and another server could then create a
 *       different version 1. Data written under the remembered key would be unreadable everywhere
 *       else. {@code REQUIRES_NEW} commits the key before anyone uses it.</li>
 * </ul>
 * The price: a customer's first key cannot be created inside the transaction that creates the
 * customer, because the separate transaction cannot see the uncommitted customer row. That case
 * fails with a clear {@link EncryptionException} rather than a wrong key.
 *
 * <h2>Memory cache</h2>
 * Opened keys are kept in this process only, bounded by {@link #CACHE_SIZE}, never in Redis or any
 * shared cache. A key row never changes its key bytes, so a cached key cannot go stale; deleting a
 * customer's keys ({@link #deleteKeysOf}) is the one event that must clear it.
 */
@Service
public class UserKeyService {

    /** About 1 MB at most: each entry is a 32-byte key plus map overhead. */
    static final int CACHE_SIZE = 10_000;

    private static final int KEY_BYTES = 32;
    private static final int FIRST_VERSION = 1;

    private final JdbcTemplate jdbc;
    private final EncryptionService encryption;
    private final TransactionTemplate ownTransaction;
    private final SecureRandom secureRandom = new SecureRandom();

    /**
     * How many first keys may be created at once. Each needs a second database connection while its
     * caller holds one, so without a limit as many new customers as there are connections would take
     * them all and then wait for each other until the pool gave up.
     */
    private final Semaphore creating = new Semaphore(2);
    private static final long CREATE_TURN_MILLIS = 500;

    /** Keyed by {@link CacheKey}; access-ordered so the least recently used key leaves first. */
    private final Map<CacheKey, SecretKey> cache = Collections.synchronizedMap(
            new LinkedHashMap<>(256, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<CacheKey, SecretKey> eldest) {
                    return size() > CACHE_SIZE;
                }
            });

    /** The newest version per customer and purpose, so the write path skips a query per value. */
    private final Map<ActiveKey, Integer> activeVersions = Collections.synchronizedMap(
            new LinkedHashMap<>(256, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<ActiveKey, Integer> eldest) {
                    return size() > CACHE_SIZE;
                }
            });

    public UserKeyService(JdbcTemplate jdbc, EncryptionService encryption,
                          PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.encryption = encryption;
        this.ownTransaction = new TransactionTemplate(transactionManager);
        this.ownTransaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    /** A customer's key and the version number to store beside what it encrypts. */
    public record VersionedKey(int version, SecretKey key) {
    }

    /**
     * The key new values are encrypted under: the customer's newest version, created on first use.
     */
    public VersionedKey activeKey(UUID userId, UserKeyPurpose purpose) {
        Objects.requireNonNull(userId, "userId");
        Objects.requireNonNull(purpose, "purpose");
        ActiveKey active = new ActiveKey(userId, purpose);
        Integer version = activeVersions.get(active);
        if (version == null) {
            version = newestVersion(userId, purpose);
            if (version == null) {
                createFirstKey(userId, purpose);
                version = newestVersion(userId, purpose);
                if (version == null) {
                    // The insert committed or lost to another insert that committed; either way a
                    // row exists unless the customer was deleted in between.
                    throw new EncryptionException("No data key exists for this customer after creating one"
                            + " -- the customer may have been deleted.", null);
                }
            }
            activeVersions.put(active, version);
        }
        return new VersionedKey(version, keyByVersion(userId, purpose, version));
    }

    /**
     * The key a stored value names. Never creates one: a value naming a version the table does not
     * hold cannot be read, and saying so is the only honest answer.
     *
     * @throws EncryptionException if the customer has no such key (deleted, or never created)
     */
    public SecretKey keyByVersion(UUID userId, UserKeyPurpose purpose, int version) {
        Objects.requireNonNull(userId, "userId");
        Objects.requireNonNull(purpose, "purpose");
        CacheKey cacheKey = new CacheKey(userId, purpose, version);
        SecretKey cached = cache.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT wrapped_key, encryption_key_id FROM user_data_keys"
                        + " WHERE user_id = ? AND purpose = ? AND key_version = ?",
                userId, purpose.name(), version);
        if (rows.isEmpty()) {
            throw new EncryptionException("This customer has no " + purpose + " data key version " + version
                    + " -- it was deleted with the account, or never existed.", null);
        }
        byte[] wrapped = (byte[]) rows.get(0).get("wrapped_key");
        String masterKeyId = (String) rows.get(0).get("encryption_key_id");
        byte[] raw = encryption.decryptBytes(new EncryptedBytes(masterKeyId, wrapped));
        if (raw.length != KEY_BYTES) {
            throw new EncryptionException("A stored " + purpose + " data key is " + raw.length
                    + " bytes, not " + KEY_BYTES + ".", null);
        }
        SecretKey key = new SecretKeySpec(raw, "AES");
        cache.put(cacheKey, key);
        return key;
    }

    /**
     * Deletes every key of this customer, for the account purge. Call it in the transaction that
     * deletes their data. Needed because a deleted account keeps its {@code users} row (it is
     * anonymized), so the table's {@code ON DELETE CASCADE} does not fire.
     */
    public void deleteKeysOf(UUID userId) {
        jdbc.update("DELETE FROM user_data_keys WHERE user_id = ?", userId);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            // After the commit: forgetting earlier would let another request read the row back into
            // memory while it still exists.
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    forget(userId);
                }
            });
        } else {
            forget(userId);
        }
    }

    /**
     * Drops every key of this customer from this server's memory. Another server would keep its own
     * until it restarts or the entries are pushed out.
     */
    void forget(UUID userId) {
        synchronized (cache) {
            cache.keySet().removeIf(k -> k.userId().equals(userId));
        }
        synchronized (activeVersions) {
            activeVersions.keySet().removeIf(k -> k.userId().equals(userId));
        }
    }

    private Integer newestVersion(UUID userId, UserKeyPurpose purpose) {
        return jdbc.queryForObject("SELECT MAX(key_version) FROM user_data_keys WHERE user_id = ? AND purpose = ?",
                Integer.class, userId, purpose.name());
    }

    private void createFirstKey(UUID userId, UserKeyPurpose purpose) {
        boolean turn;
        try {
            turn = creating.tryAcquire(CREATE_TURN_MILLIS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            turn = false;
        }
        if (!turn) {
            throw new EncryptionException("Cannot create a data key now: too many are being created at once.", null);
        }
        try {
            insertFirstKey(userId, purpose);
        } finally {
            creating.release();
        }
    }

    private void insertFirstKey(UUID userId, UserKeyPurpose purpose) {
        byte[] raw = new byte[KEY_BYTES];
        secureRandom.nextBytes(raw);
        EncryptedBytes wrapped = encryption.encryptBytes(raw);
        Arrays.fill(raw, (byte) 0);
        try {
            ownTransaction.executeWithoutResult(status -> {
                // The insert takes a share lock on the customer's row. If the caller's own, suspended
                // transaction holds that row exclusively, the two would wait for each other for ever,
                // and the database cannot see it: one of them is idle, not waiting.
                jdbc.execute("SET LOCAL lock_timeout = '2s'");
                jdbc.update("INSERT INTO user_data_keys (user_id, purpose, key_version, wrapped_key,"
                                + " encryption_key_id) VALUES (?, ?, ?, ?, ?)"
                                + " ON CONFLICT ON CONSTRAINT uq_user_data_keys_user_purpose_version DO NOTHING",
                        userId, purpose.name(), FIRST_VERSION, wrapped.data(), wrapped.keyId());
            });
        } catch (DataIntegrityViolationException e) {
            // The only constraint the insert can break is the customer reference: the customer was
            // deleted, or their row is not committed yet because it is being created in the
            // caller's own transaction, which the key's separate transaction cannot see.
            throw new EncryptionException("Cannot create a data key: this customer is not committed in the"
                    + " database (deleted, or created in a transaction that has not committed yet).", e);
        }
    }

    private record CacheKey(UUID userId, UserKeyPurpose purpose, int version) {
    }

    private record ActiveKey(UUID userId, UserKeyPurpose purpose) {
    }
}
