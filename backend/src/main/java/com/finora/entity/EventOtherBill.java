package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** A bill someone else paid, in an event (V377, people spec Part 16 §6). Only the user's own part (an
 *  {@link EventOtherBillPart} with no person) opens a balance: money the user owes {@code payerKey}. */
@Entity
@Table(name = "event_other_bills")
public class EventOtherBill {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "event_id", nullable = false)
    private UUID eventId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "payer_key", nullable = false)
    private String payerKey;

    @Column(name = "bill_date", nullable = false)
    private LocalDate billDate;

    @Column(name = "total", nullable = false, precision = 15, scale = 2)
    private BigDecimal total;

    @Column(name = "note", nullable = false)
    private String note;

    @Column(name = "category_id")
    private UUID categoryId;

    @Enumerated(EnumType.STRING)
    @Column(name = "mode", nullable = false)
    private BillSplit.Mode mode;

    /** PARTS mode: the payer's own parts. */
    @Column(name = "payer_parts")
    private Integer payerParts;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected EventOtherBill() {}

    public EventOtherBill(UUID eventId, UUID userId, String payerKey, LocalDate billDate, BigDecimal total, String note,
                          UUID categoryId, BillSplit.Mode mode, Integer payerParts) {
        this.eventId = eventId;
        this.userId = userId;
        this.payerKey = payerKey;
        this.billDate = billDate;
        this.total = total;
        this.note = note;
        this.categoryId = categoryId;
        this.mode = mode;
        this.payerParts = payerParts;
    }

    @PrePersist
    void onCreate() {
        createdAt = Instant.now();
        updatedAt = createdAt;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    public UUID getId() { return id; }
    public UUID getEventId() { return eventId; }
    public UUID getUserId() { return userId; }
    public String getPayerKey() { return payerKey; }
    public void setPayerKey(String payerKey) { this.payerKey = payerKey; }
    public LocalDate getBillDate() { return billDate; }
    public void setBillDate(LocalDate billDate) { this.billDate = billDate; }
    public BigDecimal getTotal() { return total; }
    public void setTotal(BigDecimal total) { this.total = total; }
    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
    public UUID getCategoryId() { return categoryId; }
    public void setCategoryId(UUID categoryId) { this.categoryId = categoryId; }
    public BillSplit.Mode getMode() { return mode; }
    public void setMode(BillSplit.Mode mode) { this.mode = mode; }
    public Integer getPayerParts() { return payerParts; }
    public void setPayerParts(Integer payerParts) { this.payerParts = payerParts; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
