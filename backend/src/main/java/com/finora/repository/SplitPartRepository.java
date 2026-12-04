package com.finora.repository;

import com.finora.entity.SplitPart;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Bill splits (V353, people spec Part 7). Read by PeopleLedger through PeopleLedgerService. */
public interface SplitPartRepository extends JpaRepository<SplitPart, UUID> {

    List<SplitPart> findByUserId(UUID userId);

    List<SplitPart> findBySplitIdOrderByPositionAsc(UUID splitId);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted, so the
     *  ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM SplitPart x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
