package com.finora.repository;

import com.finora.entity.AdminTotpCredential;
import org.springframework.data.jpa.repository.JpaRepository;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface AdminTotpCredentialRepository extends JpaRepository<AdminTotpCredential, UUID> {
    Optional<AdminTotpCredential> findByUserId(UUID userId);

    /**
     * The credential with a row lock held until the caller's transaction ends (FYN-17). Taken by
     * every check of a sign-in code, before the challenge's own lock, so all code checks for one
     * account run one at a time: that is what makes the per-account count of wrong codes exact
     * when the guesses arrive on several challenges at once. Lock order is always credential, then
     * challenge, the same order {@code disable} takes them in (credential update, then deleting
     * the account's challenges), so the two cannot deadlock.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT c FROM AdminTotpCredential c WHERE c.userId = :userId")
    Optional<AdminTotpCredential> findByUserIdForUpdate(@Param("userId") UUID userId);
    /** True only for a credential that finished enrolment (a scanned-but-unconfirmed secret does
     *  not protect logins, so it does not count). One indexed lookup on the unique user_id. */
    boolean existsByUserIdAndEnabledTrue(UUID userId);
    void deleteByUserId(UUID userId);

    /**
     * Records that a code for {@code step} was accepted, but only if no code for this step or a
     * later one has been -- returns 1 if this call claimed it, 0 if it was already taken (or the
     * user has no credential). One statement, so two simultaneous requests carrying the same code
     * cannot both succeed: the row lock serialises them and the loser re-evaluates the WHERE
     * against the winner's write. This return value, not the value read earlier, is what decides
     * whether a code counts.
     */
    @Modifying
    @Query("UPDATE AdminTotpCredential c SET c.lastUsedStep = :step "
            + "WHERE c.userId = :userId AND (c.lastUsedStep IS NULL OR c.lastUsedStep < :step)")
    int claimStep(@Param("userId") UUID userId, @Param("step") long step);
}
