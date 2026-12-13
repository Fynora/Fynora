package com.finora.repository;

import com.finora.entity.EventBill;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** The payments in each event (V376, people spec Part 16). */
public interface EventBillRepository extends JpaRepository<EventBill, UUID> {

    List<EventBill> findByUserIdAndEventId(UUID userId, UUID eventId);

    List<EventBill> findByUserId(UUID userId);

    Optional<EventBill> findByUserIdAndBillTxnId(UUID userId, UUID billTxnId);

    List<EventBill> findByUserIdAndBillTxnIdIn(UUID userId, Collection<UUID> billTxnIds);

    /** AccountPurgeSweepService, through PeopleData (see EventRepository). */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM EventBill x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
