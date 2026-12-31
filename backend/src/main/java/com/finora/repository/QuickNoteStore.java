package com.finora.repository;

import com.finora.entity.QuickNote;
import com.finora.entity.QuickNote.PaidWith;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * {@code quick_notes} (V402). Plain SQL: every change is one statement, so the database decides which of two
 * requests got there first.
 *
 * <p>"Live" means not removed. A removed row stays in the table for a while, words blanked, so a late repeat of
 * its save cannot bring the note back; {@link #eraseRemovedBefore} deletes it for good. Only {@link #insertOrFind},
 * {@link #findByKey}, {@link #findOwn}, {@link #eraseRemovedBefore} and {@link #hardDeleteByUserId} see removed rows.
 */
@Repository
public class QuickNoteStore {

    private static final String LIVE = "user_id = :userId AND deleted_at IS NULL";

    private final NamedParameterJdbcTemplate jdbc;

    public QuickNoteStore(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Saves a note, or returns the note an earlier save with the same key made. The returned note may be a removed
     * one ({@code deletedAt} set): a save that arrives again after the person removed the note must not bring it back.
     *
     * @param idempotencyKey null always inserts
     */
    public QuickNote insertOrFind(UUID userId, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                                  String idempotencyKey) {
        List<QuickNote> inserted = jdbc.query("""
                INSERT INTO quick_notes (user_id, amount, words, paid_with, note_date, idempotency_key)
                VALUES (:userId, :amount, :words, :paidWith, :noteDate, :key)
                ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
                RETURNING *
                """,
                values(userId, amount, words, paidWith, noteDate).addValue("key", idempotencyKey, Types.VARCHAR), ROW);
        if (!inserted.isEmpty()) return inserted.get(0);
        // The insert was skipped, so a row with this key is committed and the read below sees it.
        return findByKey(userId, idempotencyKey).orElseThrow(() -> new IllegalStateException(
                "quick_notes: an insert was skipped for a key that has no row"));
    }

    /** The note a save with this key made, removed or not. */
    public Optional<QuickNote> findByKey(UUID userId, String idempotencyKey) {
        return jdbc.query("SELECT * FROM quick_notes WHERE user_id = :userId AND idempotency_key = :key",
                new MapSqlParameterSource("userId", userId).addValue("key", idempotencyKey, Types.VARCHAR), ROW)
                .stream().findFirst();
    }

    /** Newest day first, and within a day the newest save first. */
    public List<QuickNote> findLive(UUID userId) {
        return jdbc.query("SELECT * FROM quick_notes WHERE " + LIVE + " ORDER BY note_date DESC, created_at DESC, id",
                new MapSqlParameterSource("userId", userId), ROW);
    }

    /** This person's note with this id, removed or not. Empty for another person's note. */
    public Optional<QuickNote> findOwn(UUID id, UUID userId) {
        return jdbc.query("SELECT * FROM quick_notes WHERE id = :id AND user_id = :userId",
                new MapSqlParameterSource("id", id).addValue("userId", userId), ROW).stream().findFirst();
    }

    public long countLive(UUID userId) {
        Long count = jdbc.queryForObject("SELECT count(*) FROM quick_notes WHERE " + LIVE,
                new MapSqlParameterSource("userId", userId), Long.class);
        return count == null ? 0 : count;
    }

    /** @return empty when this is not this person's live note; nothing is changed then. */
    public Optional<QuickNote> update(UUID id, UUID userId, BigDecimal amount, String words, PaidWith paidWith,
                                      LocalDate noteDate) {
        return jdbc.query("""
                UPDATE quick_notes
                SET amount = :amount, words = :words, paid_with = :paidWith, note_date = :noteDate, updated_at = now()
                WHERE id = :id AND user_id = :userId AND deleted_at IS NULL
                RETURNING *
                """, values(userId, amount, words, paidWith, noteDate).addValue("id", id), ROW).stream().findFirst();
    }

    /**
     * Hides the note and blanks its words; the row stays (V402).
     *
     * @return false when this is not this person's live note.
     */
    public boolean remove(UUID id, UUID userId, Instant now) {
        return jdbc.update("""
                UPDATE quick_notes SET words = '', deleted_at = :now, updated_at = :now
                WHERE id = :id AND user_id = :userId AND deleted_at IS NULL
                """,
                new MapSqlParameterSource("id", id).addValue("userId", userId).addValue("now", utc(now))) == 1;
    }

    /**
     * Deletes, for everyone, the rows of notes removed before {@code cutoff}. After this a repeat of such a note's
     * save would make a new note, which is why the cutoff is weeks, not minutes (QuickNoteRemovedSweep).
     */
    public int eraseRemovedBefore(Instant cutoff) {
        return jdbc.update("DELETE FROM quick_notes WHERE deleted_at < :cutoff",
                new MapSqlParameterSource("cutoff", utc(cutoff)));
    }

    /** For the data download: the notes the person can still see, newest first. */
    public List<QuickNote> findByUserId(UUID userId) {
        return findLive(userId);
    }

    /** AccountPurgeSweepService: every row of this person, removed ones included. */
    public int hardDeleteByUserId(UUID userId) {
        return jdbc.update("DELETE FROM quick_notes WHERE user_id = :userId", new MapSqlParameterSource("userId", userId));
    }

    private static MapSqlParameterSource values(UUID userId, BigDecimal amount, String words, PaidWith paidWith,
                                                LocalDate noteDate) {
        return new MapSqlParameterSource("userId", userId).addValue("amount", amount).addValue("words", words)
                .addValue("paidWith", paidWith.name()).addValue("noteDate", noteDate);
    }

    /** The Postgres driver takes OffsetDateTime for TIMESTAMPTZ, not Instant. */
    private static OffsetDateTime utc(Instant instant) {
        return instant.atOffset(ZoneOffset.UTC);
    }

    private static final RowMapper<QuickNote> ROW = (rs, i) -> new QuickNote(
            rs.getObject("id", UUID.class), rs.getObject("user_id", UUID.class), rs.getBigDecimal("amount"),
            rs.getString("words"), PaidWith.valueOf(rs.getString("paid_with")), rs.getObject("note_date", LocalDate.class),
            instant(rs, "created_at"), instant(rs, "updated_at"), instant(rs, "deleted_at"));

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
