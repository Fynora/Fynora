package com.finora.repository;

import com.finora.entity.AdminMfaChallenge;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface AdminMfaChallengeRepository extends JpaRepository<AdminMfaChallenge, UUID> {

    /**
     * Reads the challenge with a row lock held until the caller's transaction ends (FYN-17).
     * Every check of a challenge goes through this, so two requests carrying the same challenge
     * are handled one after the other: the second reads the first one's result (used, or one more
     * wrong attempt) instead of the same starting row. Without it, several requests sent together
     * each got a session from one challenge, and simultaneous wrong codes lost count increments.
     */
    /** Whose challenge this is, without loading (or locking) the challenge itself: the caller
     *  locks the account's credential first, then the challenge, so it needs the account id before
     *  either. A scalar query, so no stale copy of the challenge enters the persistence context
     *  ahead of the locked read. */
    @Query("SELECT c.userId FROM AdminMfaChallenge c WHERE c.tokenHash = :tokenHash")
    Optional<UUID> findUserIdByTokenHash(@Param("tokenHash") String tokenHash);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM AdminMfaChallenge c WHERE c.tokenHash = :tokenHash")
    Optional<AdminMfaChallenge> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

    /** Wrong codes recorded against this account's challenges created after {@code since}. */
    @Query("SELECT COALESCE(SUM(c.attemptCount), 0) FROM AdminMfaChallenge c "
            + "WHERE c.userId = :userId AND c.createdAt > :since")
    long countFailedAttemptsSince(@Param("userId") UUID userId, @Param("since") Instant since);

    void deleteByUserId(UUID userId);
}
