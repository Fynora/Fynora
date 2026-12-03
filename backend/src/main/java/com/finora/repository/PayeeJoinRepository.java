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

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted, so the
     *  ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM PayeeJoin j WHERE j.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
