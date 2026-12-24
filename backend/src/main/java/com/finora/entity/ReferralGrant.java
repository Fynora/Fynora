package com.finora.entity;

import jakarta.persistence.*;

import java.time.Instant;
import java.util.UUID;

/**
 * A referral-earned free month of Plus or Premium (design spec at docs/superpowers/specs/
 * 2026-09-14-referral-milestone-rewards-design.md, section 3) -- an overlay EntitlementService
 * checks alongside the user's real subscription, never a mutation of Subscription's own billing
 * fields (Fynora has no API to touch a RevenueCat-billed user's renewal date, so the grant has to
 * work identically regardless of payment provider). Not extending BaseEntity: a state-tracking row
 * updated in place by ReferralGrantSweepService's one-directional PENDING -> ACTIVE -> EXPIRED
 * transitions, same reasoning as Referral's own class comment.
 *
 * <p>Since V358 a row can also be an admin's gift of Plus ({@link #SOURCE_ADMIN_GIFT}, see
 * PlusGiftService): written straight to ACTIVE with the admin's chosen end date, and expired by
 * the same sweep as a referral grant.
 */
@Entity
@Table(name = "referral_grants")
public class ReferralGrant {

    public static final String TIER_PLUS = "PLUS";
    public static final String TIER_PREMIUM = "PREMIUM";

    public static final String STATUS_PENDING = "PENDING";
    public static final String STATUS_ACTIVE = "ACTIVE";
    public static final String STATUS_EXPIRED = "EXPIRED";

    /** Earned by referrals (every row before V358). */
    public static final String SOURCE_REFERRAL = "REFERRAL";
    /** Given by an admin (PlusGiftService), written straight to ACTIVE with its own end date. */
    public static final String SOURCE_ADMIN_GIFT = "ADMIN_GIFT";
    /** Given to either person when a friend uses a sealed pass (SealedPassRewardService, V387). */
    public static final String SOURCE_SEALED_PASS = "SEALED_PASS";

    /**
     * Shared tier comparison used by EntitlementService, ReferralService, and
     * ReferralGrantSweepService -- one place rather than three copies of the same ranking, so a
     * future tier (if one is ever added) only needs to change here. A plan code not in this list
     * (including null and "FREE") ranks lowest.
     */
    public static int tierRank(String tierOrPlanCode) {
        if (TIER_PREMIUM.equals(tierOrPlanCode)) return 2;
        if (TIER_PLUS.equals(tierOrPlanCode)) return 1;
        return 0;
    }

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false, length = 10)
    private String tier;

    @Column(nullable = false, length = 10)
    private String status;

    // Nullable -- see this class's own migration comment (V207): a referral that contributed to a
    // counter can later be hard-deleted by AccountPurgeSweepService without invalidating this
    // grant. Purely informational; never a reason to fail a redemption.
    @Column(name = "earned_from_referral_id")
    private UUID earnedFromReferralId;

    @Column(name = "activated_at")
    private Instant activatedAt;

    @Column(name = "expires_at")
    private Instant expiresAt;

    @Column(nullable = false, length = 20)
    private String source = SOURCE_REFERRAL;

    /** How long a waiting grant runs once it starts. An admin's gift has its own end date instead. */
    @Column(nullable = false)
    private int days = 30;

    @Column(name = "granted_by")
    private UUID grantedBy;

    @Column(name = "gift_email_sent_at")
    private Instant giftEmailSentAt;

    /** When the customer first saw this gift's letter, per app (V386). Written only by
     *  ReferralGrantRepository's markGiftSeen queries. */
    @Column(name = "gift_seen_web_at")
    private Instant giftSeenWebAt;

    @Column(name = "gift_seen_phone_at")
    private Instant giftSeenPhoneAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt = Instant.now();

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public void setUserId(UUID userId) { this.userId = userId; }
    public String getTier() { return tier; }
    public void setTier(String tier) { this.tier = tier; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public UUID getEarnedFromReferralId() { return earnedFromReferralId; }
    public void setEarnedFromReferralId(UUID earnedFromReferralId) { this.earnedFromReferralId = earnedFromReferralId; }
    public Instant getActivatedAt() { return activatedAt; }
    public void setActivatedAt(Instant activatedAt) { this.activatedAt = activatedAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
    public String getSource() { return source; }
    public void setSource(String source) { this.source = source; }
    public boolean isAdminGift() { return SOURCE_ADMIN_GIFT.equals(source); }
    public int getDays() { return days; }
    public void setDays(int days) { this.days = days; }
    public UUID getGrantedBy() { return grantedBy; }
    public void setGrantedBy(UUID grantedBy) { this.grantedBy = grantedBy; }
    public Instant getGiftEmailSentAt() { return giftEmailSentAt; }
    public Instant getGiftSeenWebAt() { return giftSeenWebAt; }
    public Instant getGiftSeenPhoneAt() { return giftSeenPhoneAt; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
