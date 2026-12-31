package com.finora.entity;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * One row of {@code quick_notes} (V402): an amount and a few words a person typed at the moment of paying.
 *
 * <p>A note is not a payment. Nothing that adds up money may read it; QuickNoteIsolationTest keeps it so.
 *
 * @param words     what the person typed after the amount, or empty. Blanked when the note is removed.
 * @param deletedAt set when the person removed the note. The row stays, see V402.
 */
public record QuickNote(UUID id, UUID userId, BigDecimal amount, String words, PaidWith paidWith, LocalDate noteDate,
                        Instant createdAt, Instant updatedAt, Instant deletedAt) {

    /** The switch for the whole feature, on from V402. */
    public static final String FLAG = "QUICK_NOTES";

    /** How the person says they paid. BANK covers a bank account or a card; only that kind can later meet a statement row. */
    public enum PaidWith { BANK, CASH }
}
