package com.finora.sealedpass;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/** One {@code sealed_passes} row (V387): made, then claimed by one friend, then used by the first
 *  statement that friend saves. */
@Entity
@Table(name = "sealed_passes")
public class SealedPass {

    /** Off: no pass can be made, shown or claimed. A claimed pass is still honoured. */
    public static final String FLAG = "SEALED_PASS";

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "sender_user_id")
    private UUID senderUserId;

    @Column(nullable = false, length = 10, updatable = false)
    private String code;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20, updatable = false)
    private SealedPassQuestion question;

    @Column(name = "friend_days", nullable = false, updatable = false)
    private int friendDays;

    @Column(name = "sender_days", nullable = false, updatable = false)
    private int senderDays;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "expires_at", nullable = false, updatable = false)
    private Instant expiresAt;

    @Column(name = "opened_at")
    private Instant openedAt;

    @Column(name = "not_ready_at")
    private Instant notReadyAt;

    @Column(name = "claimed_by")
    private UUID claimedBy;

    @Column(name = "claimed_at")
    private Instant claimedAt;

    @Column(name = "used_at")
    private Instant usedAt;

    @Column(name = "statement_import_id")
    private UUID statementImportId;

    @Column(name = "content_hash", length = 64)
    private String contentHash;

    @Column(name = "friend_rewarded_at")
    private Instant friendRewardedAt;

    @Column(name = "sender_rewarded_at")
    private Instant senderRewardedAt;

    protected SealedPass() {}

    public SealedPass(UUID senderUserId, String code, SealedPassQuestion question, int friendDays, int senderDays,
                      Instant createdAt, Instant expiresAt) {
        this.senderUserId = senderUserId;
        this.code = code;
        this.question = question;
        this.friendDays = friendDays;
        this.senderDays = senderDays;
        this.createdAt = createdAt;
        this.expiresAt = expiresAt;
    }

    /** The friend's first statement was saved. */
    void use(UUID statementImportId, String contentHash, Instant now) {
        this.usedAt = now;
        this.statementImportId = statementImportId;
        this.contentHash = contentHash;
    }

    void rewardFriend(Instant now) { this.friendRewardedAt = now; }
    void rewardSender(Instant now) { this.senderRewardedAt = now; }

    public UUID getId() { return id; }
    public UUID getSenderUserId() { return senderUserId; }
    public String getCode() { return code; }
    public SealedPassQuestion getQuestion() { return question; }
    public int getFriendDays() { return friendDays; }
    public int getSenderDays() { return senderDays; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public Instant getOpenedAt() { return openedAt; }
    public Instant getNotReadyAt() { return notReadyAt; }
    public UUID getClaimedBy() { return claimedBy; }
    public Instant getClaimedAt() { return claimedAt; }
    public Instant getUsedAt() { return usedAt; }
    public UUID getStatementImportId() { return statementImportId; }
    public String getContentHash() { return contentHash; }
    public Instant getFriendRewardedAt() { return friendRewardedAt; }
    public Instant getSenderRewardedAt() { return senderRewardedAt; }
}
