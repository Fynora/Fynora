package com.finora.security.crypto.rekey;

import com.finora.security.crypto.EncryptedBytes;
import com.finora.security.crypto.EncryptedValue;
import com.finora.security.crypto.EncryptionService;
import com.finora.security.crypto.KeyProvider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Re-encrypts one ciphertext column whose key id sits in a sibling column of the same row.
 *
 * <h2>Plain SQL, not the entities</h2>
 * The entities that own these columns exist to enforce what a customer or an admin may do to the
 * row. A rotation is none of those things: it must reach every row regardless of status, soft
 * deletion or ownership, and must change two columns and nothing else. Loading and saving the
 * entity would also write back every other column as it was read, undoing whatever another request
 * changed in between.
 *
 * <h2>Compare and set</h2>
 * The update names the old ciphertext and old key id it read. If the row changed in the meantime
 * (a Gmail token refreshed, a statement password replaced) the update matches nothing, the row
 * keeps the newer value, and the next pass decides again from what is actually there. The reverse
 * race, an entity loaded before this ran and saved after, writes the old ciphertext and old key id
 * back together; the row is simply picked up again.
 *
 * <p>Table and column names are compile-time constants from {@link RekeyTargets}, never input.
 */
public class ColumnRekeyTarget implements RekeyTarget {

    private static final Logger log = LoggerFactory.getLogger(ColumnRekeyTarget.class);

    /** Text columns hold base64 ({@link EncryptedValue}); binary columns hold raw bytes ({@link EncryptedBytes}). */
    public enum Kind { TEXT, BINARY }

    private final String table;
    private final String ciphertextColumn;
    private final String keyIdColumn;
    private final Kind kind;
    private final JdbcTemplate jdbc;
    private final EncryptionService encryption;
    private final KeyProvider keys;

    /** Where the previous batch stopped, so a row that keeps failing cannot hold up the rows after
     *  it. Cleared when a batch reaches the end of the table. Per instance: a restart only means
     *  starting from the beginning again. */
    private UUID cursor;

    public ColumnRekeyTarget(String table, String ciphertextColumn, String keyIdColumn, Kind kind,
                             JdbcTemplate jdbc, EncryptionService encryption, KeyProvider keys) {
        this.table = table;
        this.ciphertextColumn = ciphertextColumn;
        this.keyIdColumn = keyIdColumn;
        this.kind = kind;
        this.jdbc = jdbc;
        this.encryption = encryption;
        this.keys = keys;
    }

    @Override
    public String name() {
        return table + "." + ciphertextColumn;
    }

    public String table() { return table; }
    public String keyIdColumn() { return keyIdColumn; }

    @Override
    public Map<String, Long> countByKeyId() {
        Map<String, Long> counts = new LinkedHashMap<>();
        // A binary column with no key id is a file stored before encryption existed for that table,
        // not a value this target can re-encrypt in place; it is still reported, under NO_KEY.
        jdbc.query("SELECT " + keyIdColumn + " AS key_id, COUNT(*) AS n FROM " + table
                        + " WHERE " + ciphertextColumn + " IS NOT NULL GROUP BY " + keyIdColumn,
                rs -> {
                    String keyId = rs.getString("key_id");
                    counts.put(keyId == null ? NO_KEY : keyId, rs.getLong("n"));
                });
        return counts;
    }

    @Override
    public synchronized Outcome rekeyBatch(int limit) {
        String active = keys.activeKeyId();
        List<Object> args = new ArrayList<>();
        StringBuilder sql = new StringBuilder("SELECT id FROM " + table
                + " WHERE " + ciphertextColumn + " IS NOT NULL AND " + keyIdColumn + " IS NOT NULL AND "
                + keyIdColumn + " <> ?");
        args.add(active);
        if (cursor != null) {
            sql.append(" AND id > ?");
            args.add(cursor);
        }
        sql.append(" ORDER BY id LIMIT ?");
        args.add(limit);
        List<UUID> ids = jdbc.queryForList(sql.toString(), UUID.class, args.toArray());

        int rekeyed = 0;
        int failed = 0;
        for (UUID id : ids) {
            try {
                if (rekeyOne(id, active)) rekeyed++;
            } catch (RuntimeException e) {
                failed++;
                // The id and the exception type only. The message of a decryption failure names a
                // key id, which is harmless, but the habit of logging messages from this path is
                // not one to start: the values here are credentials.
                log.warn("Re-key of {} row {} failed: {}", name(), id, e.getClass().getSimpleName());
            }
            cursor = id;
        }
        if (ids.size() < limit) cursor = null;
        return new Outcome(rekeyed, failed);
    }

    /** @return false when the row changed or vanished between the read and the write */
    private boolean rekeyOne(UUID id, String active) {
        return kind == Kind.TEXT ? rekeyText(id, active) : rekeyBinary(id, active);
    }

    private boolean rekeyText(UUID id, String active) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT " + ciphertextColumn + " AS ct, "
                + keyIdColumn + " AS key_id FROM " + table + " WHERE id = ?", id);
        if (rows.isEmpty()) return false;
        String ciphertext = (String) rows.get(0).get("ct");
        String keyId = (String) rows.get(0).get("key_id");
        if (ciphertext == null || keyId == null || keyId.equals(active)) return false;

        EncryptedValue fresh = encryption.rotate(new EncryptedValue(keyId, ciphertext));
        return jdbc.update("UPDATE " + table + " SET " + ciphertextColumn + " = ?, " + keyIdColumn + " = ?"
                        + " WHERE id = ? AND " + ciphertextColumn + " = ? AND " + keyIdColumn + " = ?",
                fresh.ciphertext(), fresh.keyId(), id, ciphertext, keyId) == 1;
    }

    private boolean rekeyBinary(UUID id, String active) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT " + ciphertextColumn + " AS ct, "
                + keyIdColumn + " AS key_id FROM " + table + " WHERE id = ?", id);
        if (rows.isEmpty()) return false;
        byte[] ciphertext = (byte[]) rows.get(0).get("ct");
        String keyId = (String) rows.get(0).get("key_id");
        if (ciphertext == null || keyId == null || keyId.equals(active)) return false;

        EncryptedBytes fresh = encryption.rotateBytes(new EncryptedBytes(keyId, ciphertext));
        return jdbc.update("UPDATE " + table + " SET " + ciphertextColumn + " = ?, " + keyIdColumn + " = ?"
                        + " WHERE id = ? AND " + ciphertextColumn + " = ? AND " + keyIdColumn + " = ?",
                fresh.data(), fresh.keyId(), id, ciphertext, keyId) == 1;
    }
}
