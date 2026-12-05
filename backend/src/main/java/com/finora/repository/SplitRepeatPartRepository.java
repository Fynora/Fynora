package com.finora.repository;

import com.finora.entity.SplitRepeatPart;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** The parts of a split repeat (V356). */
public interface SplitRepeatPartRepository extends JpaRepository<SplitRepeatPart, UUID> {

    List<SplitRepeatPart> findByUserId(UUID userId);

    List<SplitRepeatPart> findByRepeatIdOrderByPositionAsc(UUID repeatId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM SplitRepeatPart x WHERE x.repeatId = :repeatId")
    int deleteByRepeatId(@Param("repeatId") UUID repeatId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM SplitRepeatPart x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
