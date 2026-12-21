package com.finora.repository;

import com.finora.entity.PasskeyCeremony;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.UUID;

public interface PasskeyCeremonyRepository extends JpaRepository<PasskeyCeremony, UUID> {

    /**
     * Marks the ceremony used, but only if it is still unused and unexpired, and of this kind:
     * returns 1 if this call claimed it, 0 otherwise. One statement, so two answers to the same
     * challenge cannot both be accepted: the row lock serialises them and the loser re-evaluates
     * the WHERE against the winner's write.
     */
    @Modifying
    @Query("UPDATE PasskeyCeremony c SET c.usedAt = :now WHERE c.id = :id AND c.kind = :kind "
            + "AND c.usedAt IS NULL AND c.expiresAt > :now")
    int claim(@Param("id") UUID id, @Param("kind") String kind, @Param("now") Instant now);

    /** Ceremonies past their time, used or not. Run when a new one starts, so the table holds
     *  only the last few minutes' worth. */
    /** Every request an account has open: when the account is deleted (AccountPurgeSweepService). */
    @Modifying
    @Query("DELETE FROM PasskeyCeremony c WHERE c.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);

    @Modifying
    @Query("DELETE FROM PasskeyCeremony c WHERE c.expiresAt < :cutoff")
    int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
