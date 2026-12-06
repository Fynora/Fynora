package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** "Repeat every month" on a split (V356, people spec Part 7c): later bills that match it -- same category,
 *  and the same payee, or the same merchant when the payee key names no one -- are split the same way.
 *  Its {@link SplitRepeatPart}s say who; {@code fromDate}: only bills dated after it. */
@Entity
@Table(name = "split_repeats")
public class SplitRepeat {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "source_bill_txn_id", nullable = false)
    private UUID sourceBillTxnId;

    @Column(name = "bill_category_id", nullable = false)
    private UUID billCategoryId;

    @Column(name = "bill_payee_key")
    private String billPayeeKey;

    @Column(name = "bill_merchant")
    private String billMerchant;

    @Column(name = "from_date", nullable = false)
    private LocalDate fromDate;

    @Enumerated(EnumType.STRING)
    @Column(name = "mode", nullable = false)
    private BillSplit.Mode mode;

    @Column(name = "user_parts")
    private Integer userParts;

    /** The repeated split is an office reimbursement (V359, people spec Part 12). */
    @Column(name = "reimburse", nullable = false)
    private boolean reimburse;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    @Column(name = "removed_at")
    private Instant removedAt;

    protected SplitRepeat() {}

    public SplitRepeat(UUID userId, UUID sourceBillTxnId, UUID billCategoryId, String billPayeeKey, String billMerchant,
                       LocalDate fromDate, BillSplit.Mode mode, Integer userParts) {
        this.userId = userId;
        this.sourceBillTxnId = sourceBillTxnId;
        this.billCategoryId = billCategoryId;
        this.billPayeeKey = billPayeeKey;
        this.billMerchant = billMerchant;
        this.fromDate = fromDate;
        this.mode = mode;
        this.userParts = userParts;
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getSourceBillTxnId() { return sourceBillTxnId; }
    public UUID getBillCategoryId() { return billCategoryId; }
    public String getBillPayeeKey() { return billPayeeKey; }
    public String getBillMerchant() { return billMerchant; }
    public LocalDate getFromDate() { return fromDate; }
    public BillSplit.Mode getMode() { return mode; }
    public void setMode(BillSplit.Mode mode) { this.mode = mode; }
    public Integer getUserParts() { return userParts; }
    public void setUserParts(Integer userParts) { this.userParts = userParts; }
    public Instant getCreatedAt() { return createdAt; }
    public boolean isReimburse() { return reimburse; }
    public void setReimburse(boolean reimburse) { this.reimburse = reimburse; }
    public Instant getRemovedAt() { return removedAt; }
    public void setRemovedAt(Instant removedAt) { this.removedAt = removedAt; }
    public boolean isActive() { return removedAt == null; }
    public void touch() { this.updatedAt = Instant.now(); }
}
