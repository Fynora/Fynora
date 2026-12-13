package com.finora.repository;

import com.finora.entity.EventOtherBill;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

/** Bills someone else paid (V377, people spec Part 16 §6). Read by PeopleLedger through PeopleLedgerService. */
public interface EventOtherBillRepository extends JpaRepository<EventOtherBill, UUID> {

    List<EventOtherBill> findByUserId(UUID userId);

    List<EventOtherBill> findByEventId(UUID eventId);

    List<EventOtherBill> findByEventIdIn(Collection<UUID> eventIds);

    boolean existsByEventId(UUID eventId);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM EventOtherBill x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
