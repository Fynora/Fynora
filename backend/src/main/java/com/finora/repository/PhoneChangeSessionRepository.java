package com.finora.repository;

import com.finora.entity.PhoneChangeSession;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.UUID;

public interface PhoneChangeSessionRepository extends JpaRepository<PhoneChangeSession, UUID> {
    /** Scoped to the caller's own userId -- a session ID alone must never be enough to act on
     *  someone else's in-progress phone number change, even if it were somehow guessed/leaked. */
    Optional<PhoneChangeSession> findByIdAndUserId(UUID id, UUID userId);

    /** Ends every change this user still has in progress, except one. Starting a change and
     *  completing one both call this, so an account never has two changes that can finish.
     *  A bulk update: it does not move {@code version}, which is fine here because a row it ends
     *  is never saved again as anything but EXPIRED. */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE PhoneChangeSession p SET p.status = com.finora.entity.PhoneChangeSession.Status.EXPIRED "
            + "WHERE p.userId = :userId AND p.id <> :keptId "
            + "AND p.status IN (com.finora.entity.PhoneChangeSession.Status.STARTED, "
            + "com.finora.entity.PhoneChangeSession.Status.OTP_VERIFIED)")
    int expireOtherInProgress(@Param("userId") UUID userId, @Param("keptId") UUID keptId);

    /** AccountPurgeSweepService -- {@code user_id} carries a plain FK to {@code users(id)} with no
     *  {@code ON DELETE CASCADE}, and this flow anonymizes the {@code users} row rather than
     *  deleting it, so nothing else ever removes this table's rows for a purged user. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM PhoneChangeSession p WHERE p.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
