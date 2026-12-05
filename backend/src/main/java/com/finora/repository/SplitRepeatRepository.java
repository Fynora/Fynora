package com.finora.repository;

import com.finora.entity.SplitRepeat;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.UUID;

/** "Repeat every month" on a split (V356, people spec Part 7c). */
public interface SplitRepeatRepository extends JpaRepository<SplitRepeat, UUID> {

    List<SplitRepeat> findByUserId(UUID userId);

    @Query("SELECT r FROM SplitRepeat r WHERE r.userId = :userId AND r.removedAt IS NULL")
    List<SplitRepeat> findActive(@Param("userId") UUID userId);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted. Bills first,
     *  then the repeats (their parts go by ON DELETE CASCADE too, but are deleted by their own repository). */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = "DELETE FROM split_repeat_bills WHERE user_id = :userId", nativeQuery = true)
    int deleteBillsByUserId(@Param("userId") UUID userId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM SplitRepeat x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
