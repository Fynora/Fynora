package com.finora.security.crypto.rekey;

import com.finora.imports.storage.ContentAddress;
import com.finora.imports.storage.StatementStorage;
import com.finora.security.crypto.EncryptedBytes;
import com.finora.security.crypto.EncryptionService;
import com.finora.security.crypto.KeyProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.ZoneOffset;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Re-encrypts statement files kept in object storage.
 *
 * <h2>Why this is not a column update</h2>
 * An object's storage key is derived from the bytes stored, and encrypting again produces different
 * bytes. So a file cannot be re-encrypted in place: a new object is written under the active key,
 * every row that named the old object is pointed at the new one, and the old object is deleted.
 * Several rows can name one object (one upload confirmed into several accounts, a job and the held
 * statement made from it), so the unit of work is the object, never the row.
 *
 * <h2>Order, and what an interruption leaves behind</h2>
 * <ol>
 *   <li>Write the new object. Stopping here leaves an unreferenced object under the <em>new</em>
 *       key: wasted space, nothing exposed.</li>
 *   <li>In one transaction, repoint every row and record the old key in
 *       {@code encryption_rekey_retired_objects}. Stopping before the commit changes nothing.</li>
 *   <li>Later, delete the old object and mark the record. Stopping before this leaves the record
 *       unmarked, and the next run tries again.</li>
 * </ol>
 * The old object is the only copy readable with the old key, which is why step 3 is recorded
 * rather than attempted once: an old object nobody remembers is exactly the leftover a rotation
 * must not have.
 *
 * <h2>The wait before deleting</h2>
 * A request already running when the rows were repointed may still hold the old key in memory: an
 * import worker about to read its file, or an entity that will be saved back with the old key and
 * so re-create a reference to it. The old object is therefore kept for {@link #deleteAfter} and
 * deleted only if, at that point, no row names it. A row that does name it again is still under
 * the old key id, so the next pass re-encrypts it like any other.
 *
 * <h2>Files stored before encryption existed</h2>
 * A row with an object and no key id is a file written before V107, held in the bucket unencrypted.
 * It is re-written under the active key by the same steps. It is reported under
 * {@link RekeyTarget#NO_KEY} and does not stand in the way of removing an old key.
 */
@Component
public class StoredObjectRekeyTarget implements RekeyTarget {

    private static final Logger log = LoggerFactory.getLogger(StoredObjectRekeyTarget.class);

    static final String RETIRED_AWAITING_DELETE = "(old copy awaiting delete)";

    /**
     * Every row that can name a stored object, with the key id that says how the object is
     * encrypted. A statement or job whose object was already released has nothing in storage, and
     * an import session that keeps its bytes in the database is {@link RekeyTargets}' business.
     */
    private static final String LIVE_OBJECTS = """
            SELECT object_key, encryption_key_id, content_hash FROM statement_imports
             WHERE object_key IS NOT NULL AND object_released_at IS NULL
            UNION ALL
            SELECT object_key, encryption_key_id, content_hash FROM import_jobs
             WHERE object_key IS NOT NULL AND object_released_at IS NULL
            UNION ALL
            SELECT object_key, encryption_key_id, content_hash FROM import_sessions
             WHERE object_key IS NOT NULL AND file_content IS NULL
            """;

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Optional<StatementStorage> storage;
    private final EncryptionService encryption;
    private final KeyProvider keys;
    private final Duration deleteAfter;

    private String cursor;

    public StoredObjectRekeyTarget(JdbcTemplate jdbc, TransactionTemplate tx, Optional<StatementStorage> storage,
                                   EncryptionService encryption, KeyProvider keys,
                                   @Value("${app.encryption.rekey.delete-old-objects-after-minutes:60}")
                                   long deleteAfterMinutes) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.storage = storage;
        this.encryption = encryption;
        this.keys = keys;
        this.deleteAfter = Duration.ofMinutes(deleteAfterMinutes);
    }

    @Override
    public String name() {
        return "stored statement files";
    }

    @Override
    public Map<String, Long> countByKeyId() {
        Map<String, Long> counts = new LinkedHashMap<>();
        jdbc.query("SELECT encryption_key_id AS key_id, COUNT(DISTINCT object_key) AS n FROM (" + LIVE_OBJECTS
                        + ") o GROUP BY encryption_key_id",
                rs -> {
                    String keyId = rs.getString("key_id");
                    counts.put(keyId == null ? NO_KEY : keyId, rs.getLong("n"));
                });
        Long waiting = jdbc.queryForObject(
                "SELECT COUNT(*) FROM encryption_rekey_retired_objects WHERE deleted_at IS NULL", Long.class);
        if (waiting != null && waiting > 0) counts.put(RETIRED_AWAITING_DELETE, waiting);
        return counts;
    }

    @Override
    public synchronized Outcome rekeyBatch(int limit) {
        if (storage.isEmpty()) return Outcome.NOTHING;
        Outcome deleted = deleteRetired(limit);
        return rekeyObjects(limit).plus(new Outcome(0, deleted.failed()));
    }

    private Outcome rekeyObjects(int limit) {
        String active = keys.activeKeyId();
        List<Object> args = new ArrayList<>();
        StringBuilder sql = new StringBuilder("SELECT object_key, MIN(encryption_key_id) AS key_id, "
                + "MIN(content_hash) AS content_hash, COUNT(DISTINCT COALESCE(encryption_key_id, '')) AS key_ids "
                + "FROM (" + LIVE_OBJECTS + ") o WHERE encryption_key_id IS DISTINCT FROM ?");
        args.add(active);
        if (cursor != null) {
            sql.append(" AND object_key > ?");
            args.add(cursor);
        }
        sql.append(" GROUP BY object_key ORDER BY object_key LIMIT ?");
        args.add(limit);
        List<Map<String, Object>> objects = jdbc.queryForList(sql.toString(), args.toArray());

        int rekeyed = 0;
        int failed = 0;
        for (Map<String, Object> object : objects) {
            String oldKey = (String) object.get("object_key");
            try {
                if (((Number) object.get("key_ids")).intValue() != 1) {
                    // Two rows disagreeing about how one object is encrypted. Never seen, and not
                    // something to guess at: one of them is wrong and re-encrypting under either
                    // reading would make the other row unreadable.
                    throw new IllegalStateException("rows disagree on the key id");
                }
                rekeyObject(oldKey, (String) object.get("key_id"), (String) object.get("content_hash"));
                rekeyed++;
            } catch (RuntimeException e) {
                failed++;
                log.warn("Re-key of a stored statement file failed ({}): {}", oldKey, e.getClass().getSimpleName());
            }
            cursor = oldKey;
        }
        if (objects.size() < limit) cursor = null;
        return new Outcome(rekeyed, failed);
    }

    private void rekeyObject(String oldKey, String oldKeyId, String contentHash) {
        StatementStorage store = storage.orElseThrow();
        // The hash half of the address only labels the provider's own error messages; the object is
        // fetched by key. A job row can lack a hash, and that must not stop its file being re-keyed.
        byte[] stored = store.retrieve(new ContentAddress(contentHash == null ? "unrecorded" : contentHash, oldKey));
        byte[] plain = oldKeyId == null ? stored : encryption.decryptBytes(new EncryptedBytes(oldKeyId, stored));
        EncryptedBytes fresh = encryption.encryptBytes(plain);
        String newKey = store.store(fresh.data()).key();
        long storedSize = fresh.data().length;

        tx.executeWithoutResult(status -> {
            jdbc.update("UPDATE statement_imports SET object_key = ?, encryption_key_id = ?, stored_size = ?"
                    + " WHERE object_key = ?", newKey, fresh.keyId(), storedSize, oldKey);
            jdbc.update("UPDATE import_jobs SET object_key = ?, encryption_key_id = ? WHERE object_key = ?",
                    newKey, fresh.keyId(), oldKey);
            jdbc.update("UPDATE import_sessions SET object_key = ?, encryption_key_id = ?"
                    + " WHERE object_key = ? AND file_content IS NULL", newKey, fresh.keyId(), oldKey);
            jdbc.update("UPDATE held_statements SET statement_object_key = ? WHERE statement_object_key = ?",
                    newKey, oldKey);
            // Retired again after an earlier retirement was undone by a late save: start its wait over.
            jdbc.update("INSERT INTO encryption_rekey_retired_objects (object_key, retired_at) VALUES (?, ?)"
                            + " ON CONFLICT (object_key) DO UPDATE SET retired_at = EXCLUDED.retired_at, deleted_at = NULL",
                    oldKey, Instant.now().atOffset(ZoneOffset.UTC));
        });
    }

    /** Deletes old copies whose wait is over and that nothing names any more. Only failures are
     *  reported: an old copy removed is the tail of a re-key already counted, not a new one. */
    private Outcome deleteRetired(int limit) {
        StatementStorage store = storage.orElseThrow();
        List<String> due = jdbc.queryForList("SELECT object_key FROM encryption_rekey_retired_objects"
                        + " WHERE deleted_at IS NULL AND retired_at <= ? ORDER BY retired_at LIMIT ?",
                String.class, Instant.now().minus(deleteAfter).atOffset(ZoneOffset.UTC), limit);
        int failed = 0;
        for (String objectKey : due) {
            try {
                if (isNamedByAnyRow(objectKey)) continue;
                store.delete(objectKey);
                jdbc.update("UPDATE encryption_rekey_retired_objects SET deleted_at = ? WHERE object_key = ?",
                        Instant.now().atOffset(ZoneOffset.UTC), objectKey);
            } catch (RuntimeException e) {
                failed++;
                log.warn("Could not delete the old copy of a re-keyed statement file ({}): {}",
                        objectKey, e.getClass().getSimpleName());
            }
        }
        return new Outcome(0, failed);
    }

    /** Any row at all, whatever its status: stricter than the storage sweep's own check, because
     *  what is at stake here is a file a row still needs, not ninety days of storage. */
    private boolean isNamedByAnyRow(String objectKey) {
        Boolean named = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM statement_imports WHERE object_key = ?)
                    OR EXISTS (SELECT 1 FROM import_jobs WHERE object_key = ?)
                    OR EXISTS (SELECT 1 FROM import_sessions WHERE object_key = ?)
                    OR EXISTS (SELECT 1 FROM held_statements WHERE statement_object_key = ?)
                """, Boolean.class, objectKey, objectKey, objectKey, objectKey);
        return Boolean.TRUE.equals(named);
    }
}
