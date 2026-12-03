package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Enumerated;
import jakarta.persistence.EnumType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/**
 * One payment a person's service tag re-filed, with the category choice it had before (V347), so
 * Undo can put it back and a later service tag can tell the rows this one filed from rows the
 * customer set by hand (spec §5.4).
 */
@Entity
@Table(name = "person_relationship_filings")
public class PersonRelationshipFiling {

    @Id
    private UUID id;

    @Column(name = "batch_id", nullable = false)
    private UUID batchId;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "person_key", nullable = false)
    private String personKey;

    @Column(name = "relationship", nullable = false)
    private String relationship;

    @Column(name = "txn_id", nullable = false)
    private UUID txnId;

    @Column(name = "category_id", nullable = false)
    private UUID categoryId;

    @Column(name = "before_category_id")
    private UUID beforeCategoryId;

    @Column(name = "before_category_manually_set", nullable = false)
    private boolean beforeCategoryManuallySet;

    @Column(name = "before_needs_category_review", nullable = false)
    private boolean beforeNeedsCategoryReview;

    @Enumerated(EnumType.STRING)
    @Column(name = "before_decision_source")
    private Transaction.DecisionSource beforeDecisionSource;

    @Column(name = "before_decision_rule_id")
    private UUID beforeDecisionRuleId;

    @Column(name = "before_decision_confidence")
    private Integer beforeDecisionConfidence;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected PersonRelationshipFiling() {}

    public PersonRelationshipFiling(UUID batchId, UUID userId, String personKey, String relationship,
                                    Transaction row, UUID categoryId, Instant createdAt) {
        Transaction.CategoryChoice before = Transaction.CategoryChoice.of(row);
        this.id = UUID.randomUUID();
        this.batchId = batchId;
        this.userId = userId;
        this.personKey = personKey;
        this.relationship = relationship;
        this.txnId = row.getId();
        this.categoryId = categoryId;
        this.beforeCategoryId = before.categoryId();
        this.beforeCategoryManuallySet = before.manuallySet();
        this.beforeNeedsCategoryReview = before.needsReview();
        this.beforeDecisionSource = before.decisionSource();
        this.beforeDecisionRuleId = before.decisionRuleId();
        this.beforeDecisionConfidence = before.decisionConfidence();
        this.createdAt = createdAt;
    }

    public UUID getBatchId() { return batchId; }
    public String getRelationship() { return relationship; }
    public UUID getTxnId() { return txnId; }
    public UUID getCategoryId() { return categoryId; }
    public Instant getCreatedAt() { return createdAt; }

    /** The row's category choice before this filing. */
    public Transaction.CategoryChoice before() {
        return new Transaction.CategoryChoice(beforeCategoryId, beforeCategoryManuallySet, beforeNeedsCategoryReview,
                beforeDecisionSource, beforeDecisionRuleId, beforeDecisionConfidence);
    }
}
