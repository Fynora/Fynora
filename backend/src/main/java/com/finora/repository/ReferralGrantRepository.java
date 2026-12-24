package com.finora.repository;

import com.finora.entity.ReferralGrant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ReferralGrantRepository extends JpaRepository<ReferralGrant, UUID> {

    /** At most one row can ever match -- idx_referral_grants_one_active_per_user (V207). */
    Optional<ReferralGrant> findByUserIdAndStatus(UUID userId, String status);

    /** SubscriptionService.listAll -- one page of customers at once. At most one row per user. */
    List<ReferralGrant> findByUserIdInAndStatus(Collection<UUID> userIds, String status);

    /** ReferralGrantSweepService's FIFO activation order. */
    Optional<ReferralGrant> findFirstByUserIdAndStatusOrderByCreatedAtAsc(UUID userId, String status);

    /** ReferralGrantSweepService's expiry sweep. */
    List<ReferralGrant> findByStatusAndExpiresAtBefore(String status, Instant expiresAt);

    /** ReferralGrantSweepService's candidate scan -- every user with at least one queued grant. */
    @Query("select distinct g.userId from ReferralGrant g where g.status = :status")
    List<UUID> findDistinctUserIdsByStatus(@Param("status") String status);

    /** GET /api/v1/referrals/mine -- a user's own grant history, newest first. */
    List<ReferralGrant> findByUserIdOrderByCreatedAtDesc(UUID userId);

    /** GET /api/v1/referrals/mine -- only what referrals earned, never an admin's gift. */
    List<ReferralGrant> findByUserIdAndSourceOrderByCreatedAtDesc(UUID userId, String source);

    /** SealedPassAnswerService -- the Plus a pass gave this person as the friend. Their first of this
     *  source: they can only earn one as a sender after saving the statement that used their pass. */
    Optional<ReferralGrant> findFirstByUserIdAndSourceOrderByCreatedAtAsc(UUID userId, String source);

    /** PlusGiftService -- the user's most recent gift, whatever its status. */
    Optional<ReferralGrant> findFirstByUserIdAndSourceOrderByCreatedAtDesc(UUID userId, String source);

    /** PlusGiftService.sendEmail: claims the one send before it happens, so two clicks send one
     *  email. 1 when this call claimed it, 0 when it was already sent or claimed. */
    @Modifying
    @Query("update ReferralGrant g set g.giftEmailSentAt = :at where g.id = :id and g.giftEmailSentAt is null")
    int claimGiftEmail(@Param("id") UUID id, @Param("at") Instant at);

    /** PlusGiftService.sendEmail: gives the claim back after a failed send, only if it is still
     *  this call's own claim. */
    @Modifying
    @Query("update ReferralGrant g set g.giftEmailSentAt = null where g.id = :id and g.giftEmailSentAt = :at")
    int releaseGiftEmailClaim(@Param("id") UUID id, @Param("at") Instant at);

    /** PlusGiftService.markSeen, on the web: keeps the first time, and only for the user's own gift. */
    @Modifying
    @Query("update ReferralGrant g set g.giftSeenWebAt = :at where g.id = :id and g.userId = :userId "
            + "and g.source = 'ADMIN_GIFT' and g.giftSeenWebAt is null")
    int markGiftSeenOnWeb(@Param("id") UUID id, @Param("userId") UUID userId, @Param("at") Instant at);

    /** PlusGiftService.markSeen, in the phone app. */
    @Modifying
    @Query("update ReferralGrant g set g.giftSeenPhoneAt = :at where g.id = :id and g.userId = :userId "
            + "and g.source = 'ADMIN_GIFT' and g.giftSeenPhoneAt is null")
    int markGiftSeenOnPhone(@Param("id") UUID id, @Param("userId") UUID userId, @Param("at") Instant at);

    /** AccountPurgeSweepService. */
    void deleteByUserId(UUID userId);
}
