package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** One of the user's payments in an {@link Event} (V376). A payment is in at most one event. */
@Entity
@Table(name = "event_bills")
public class EventBill {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "event_id", nullable = false)
    private UUID eventId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "bill_txn_id", nullable = false)
    private UUID billTxnId;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    protected EventBill() {}

    public EventBill(UUID eventId, UUID userId, UUID billTxnId) {
        this.eventId = eventId;
        this.userId = userId;
        this.billTxnId = billTxnId;
    }

    public UUID getId() { return id; }
    public UUID getEventId() { return eventId; }
    public void setEventId(UUID eventId) { this.eventId = eventId; }
    public UUID getUserId() { return userId; }
    public UUID getBillTxnId() { return billTxnId; }
    public Instant getCreatedAt() { return createdAt; }
}
