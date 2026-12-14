package com.finora.repository;

import com.finora.entity.EventOtherBillPart;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** Parts of bills someone else paid (V377). */
public interface EventOtherBillPartRepository extends JpaRepository<EventOtherBillPart, UUID> {

    List<EventOtherBillPart> findByUserId(UUID userId);

    List<EventOtherBillPart> findByOtherBillIdOrderByPositionAsc(UUID otherBillId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM EventOtherBillPart x WHERE x.otherBillId = :otherBillId")
    int deleteByOtherBillId(@Param("otherBillId") UUID otherBillId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM EventOtherBillPart x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
