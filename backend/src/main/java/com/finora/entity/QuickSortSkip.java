package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/**
 * A Quick sort question the customer skipped (V385). Written only by
 * {@code QuickSortSkipRepository.recordSkip}, read by the batch and the data export.
 */
@Entity
@Table(name = "quick_sort_skips")
public class QuickSortSkip {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    /** The question's id as the batch sends it: "&lt;main key&gt;|&lt;direction&gt;", or "row:" and a payment id. */
    @Column(name = "question_key", nullable = false)
    private String questionKey;

    @Column(name = "skip_count", nullable = false)
    private int skipCount;

    @Column(name = "skipped_at", nullable = false)
    private Instant skippedAt;

    /** When the question may be asked again; null: not until "Ask the skipped ones again". */
    @Column(name = "snoozed_until")
    private Instant snoozedUntil;

    protected QuickSortSkip() {}

    public UUID getUserId() { return userId; }
    public String getQuestionKey() { return questionKey; }
    public int getSkipCount() { return skipCount; }
    public Instant getSkippedAt() { return skippedAt; }
    public Instant getSnoozedUntil() { return snoozedUntil; }
}
