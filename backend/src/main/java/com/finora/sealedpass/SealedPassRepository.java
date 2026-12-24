package com.finora.sealedpass;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface SealedPassRepository extends JpaRepository<SealedPass, UUID> {

    Optional<SealedPass> findByCode(String code);

    Optional<SealedPass> findByClaimedBy(UUID userId);

    boolean existsByClaimedBy(UUID userId);

    boolean existsByClaimedByAndUsedAtIsNull(UUID userId);

    boolean existsByContentHashAndFriendRewardedAtIsNotNull(String contentHash);

    /** This person's claimed, unused pass, locked until the calling transaction ends. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT p FROM SealedPass p WHERE p.claimedBy = :userId AND p.usedAt IS NULL")
    Optional<SealedPass> findWaitingForUpdate(@Param("userId") UUID userId);

    interface FirstStatement {
        UUID getId();
        String getContentHash();
    }

    /** The first statement this person saved, a deleted one included. A receipt imported from Gmail is
     *  stored as a statement of one payment; it is not one. */
    @Query(value = "SELECT s.id AS \"id\", s.content_hash AS \"contentHash\" FROM statement_imports s "
            + "WHERE s.user_id = :userId AND s.transactions_imported > 0 AND NOT EXISTS (SELECT 1 FROM transactions t "
            + "WHERE t.statement_import_id = s.id AND t.source = 'GMAIL_IMPORT') "
            + "ORDER BY s.created_at, s.id LIMIT 1",
            nativeQuery = true)
    Optional<FirstStatement> firstSavedStatement(@Param("userId") UUID userId);

    @Query(value = "SELECT p.claimed_by FROM sealed_passes p WHERE p.claimed_by IS NOT NULL AND p.used_at IS NULL "
            + "AND EXISTS (SELECT 1 FROM statement_imports s WHERE s.user_id = p.claimed_by "
            + "AND s.transactions_imported > 0 AND NOT EXISTS (SELECT 1 FROM transactions t "
            + "WHERE t.statement_import_id = s.id AND t.source = 'GMAIL_IMPORT'))", nativeQuery = true)
    List<UUID> friendsWithAMissedReward();

    List<SealedPass> findBySenderUserIdAndExpiresAtAfterOrderByCreatedAtDesc(UUID senderId, Instant now);

    int countBySenderUserIdAndCreatedAtGreaterThanEqual(UUID senderId, Instant from);

    int countBySenderUserIdAndCreatedAtGreaterThanEqualAndUsedAtIsNotNull(UUID senderId, Instant from);

    int countBySenderUserIdAndSenderRewardedAtAfter(UUID senderId, Instant after);

    /**
     * Holds a Postgres advisory lock on {@code key} until the calling transaction ends. See
     * {@link SealedPassService#senderKey}, {@link SealedPassService#friendKey}.
     */
    @Query(value = "SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))) AS locked",
            nativeQuery = true)
    int lock(@Param("key") String key);

    /** Returns 1 when this person got the pass. Judged on claimed_at, not claimed_by, which a
     *  deleted account clears: a pass is claimed once, ever. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE SealedPass p SET p.claimedBy = :userId, p.claimedAt = :now "
            + "WHERE p.id = :id AND p.claimedAt IS NULL AND p.expiresAt > :now")
    int claim(@Param("id") UUID id, @Param("userId") UUID userId, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE SealedPass p SET p.openedAt = :now WHERE p.code = :code AND p.openedAt IS NULL")
    int markOpened(@Param("code") String code, @Param("now") Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE SealedPass p SET p.notReadyAt = :now WHERE p.code = :code AND p.notReadyAt IS NULL")
    int markNotReady(@Param("code") String code, @Param("now") Instant now);

    // Account deletion (AccountPurgeSweepService). The user row is anonymised, not deleted, so the
    // foreign keys' ON DELETE SET NULL never fires there.

    @Modifying
    @Query("DELETE FROM SealedPass p WHERE p.senderUserId = :userId AND p.claimedAt IS NULL")
    int deleteUnclaimedBySender(@Param("userId") UUID userId);

    /** A pass a friend already claimed stays theirs. */
    @Modifying
    @Query("UPDATE SealedPass p SET p.senderUserId = NULL WHERE p.senderUserId = :userId")
    int forgetSender(@Param("userId") UUID userId);

    /** Keeps claimedAt, so the link stays spent, and the reward times the sender's yearly limit counts. */
    @Modifying
    @Query("UPDATE SealedPass p SET p.claimedBy = NULL, p.statementImportId = NULL, p.contentHash = NULL "
            + "WHERE p.claimedBy = :userId")
    int forgetFriend(@Param("userId") UUID userId);

    List<SealedPass> findBySenderUserIdOrderByCreatedAtAsc(UUID userId);
}
