package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** An Insights row the customer chose "Check later" on (V388). Written only by {@code InsightSavedRowRepository}. */
@Entity
@Table(name = "insight_saved_rows")
public class InsightSavedRow {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "kind", nullable = false)
    private String kind;

    @Column(name = "item_key", nullable = false)
    private String itemKey;

    @Column(name = "saved_at", nullable = false)
    private Instant savedAt;

    protected InsightSavedRow() {}

    public UUID getUserId() { return userId; }
    public String getKind() { return kind; }
    public String getItemKey() { return itemKey; }
    public Instant getSavedAt() { return savedAt; }
}
