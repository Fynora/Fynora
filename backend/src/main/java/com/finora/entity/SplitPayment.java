package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/** Money that paid a {@link SplitPart} (V353): a credit, or cash when {@code creditTxnId} is null. */
@Entity
@Table(name = "split_payments")
public class SplitPayment {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "part_id", nullable = false)
    private UUID partId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "credit_txn_id")
    private UUID creditTxnId;

    @Column(name = "amount", nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    protected SplitPayment() {}

    public SplitPayment(UUID partId, UUID userId, UUID creditTxnId, BigDecimal amount) {
        this.partId = partId;
        this.userId = userId;
        this.creditTxnId = creditTxnId;
        this.amount = amount;
    }

    public UUID getId() { return id; }
    public UUID getPartId() { return partId; }
    public void setPartId(UUID partId) { this.partId = partId; }
    public UUID getUserId() { return userId; }
    public UUID getCreditTxnId() { return creditTxnId; }
    public BigDecimal getAmount() { return amount; }
    public void setAmount(BigDecimal amount) { this.amount = amount; }
    public Instant getCreatedAt() { return createdAt; }
}
