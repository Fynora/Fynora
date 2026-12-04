package com.finora.repository;

import com.finora.entity.PayeeJoin;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** Payee joins (V346). Read through {@link com.finora.util.PayeeJoins}. */
public interface PayeeJoinRepository extends JpaRepository<PayeeJoin, UUID> {

    List<PayeeJoin> findByUserId(UUID userId);

    /** A new "who" answer for a joined payee replaces the one given while joining (design, section 8). */
    @Modifying(flushAutomatically = true)
    @Query("UPDATE PayeeJoin j SET j.whoType = NULL WHERE j.userId = :userId AND j.payeeKey IN :keys")
    int clearWhoType(@Param("userId") UUID userId, @Param("keys") java.util.Collection<String> keys);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted, so the
     *  ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM PayeeJoin j WHERE j.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
