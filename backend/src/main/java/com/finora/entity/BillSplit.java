package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** One of the user's bills split among people (V353, people spec Part 7). Read by
 *  {@link com.finora.people.PeopleLedger}; its {@link SplitPart}s say who owes what. */
@Entity
@Table(name = "bill_splits")
public class BillSplit {

    public enum Mode { EQUAL, AMOUNT, PARTS }

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "bill_txn_id", nullable = false)
    private UUID billTxnId;

    @Enumerated(EnumType.STRING)
    @Column(name = "mode", nullable = false)
    private Mode mode;

    @Column(name = "user_parts")
    private Integer userParts;

    /** The repeat that made this split (V356); null for a split the user made. */
    @Column(name = "repeat_id")
    private UUID repeatId;

    /** An office reimbursement (V359, people spec Part 12): one part, the employer's, which opens no
     *  balance with a person. */
    @Column(name = "reimburse", nullable = false)
    private boolean reimburse;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    protected BillSplit() {}

    public BillSplit(UUID userId, UUID billTxnId, Mode mode, Integer userParts) {
        this.userId = userId;
        this.billTxnId = billTxnId;
        this.mode = mode;
        this.userParts = userParts;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getBillTxnId() { return billTxnId; }
    public Mode getMode() { return mode; }
    public void setMode(Mode mode) { this.mode = mode; }
    public Integer getUserParts() { return userParts; }
    public void setUserParts(Integer userParts) { this.userParts = userParts; }
    public UUID getRepeatId() { return repeatId; }
    public void setRepeatId(UUID repeatId) { this.repeatId = repeatId; }
    public boolean isReimburse() { return reimburse; }
    public void setReimburse(boolean reimburse) { this.reimburse = reimburse; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void touch() { this.updatedAt = Instant.now(); }
}
