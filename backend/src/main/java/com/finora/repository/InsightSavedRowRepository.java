package com.finora.repository;

import com.finora.entity.InsightSavedRow;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.UUID;

/** Insights rows kept with "Check later" (V388). */
public interface InsightSavedRowRepository extends JpaRepository<InsightSavedRow, UUID> {

    List<InsightSavedRow> findByUserIdOrderBySavedAtAsc(UUID userId);

    /** Keeps the row, or does nothing when it is already kept: one statement, so a double tap is no error. */
    @Transactional
    @Modifying
    @Query(value = """
           INSERT INTO insight_saved_rows (user_id, kind, item_key) VALUES (:userId, :kind, :itemKey)
           ON CONFLICT (user_id, kind, item_key) DO NOTHING
           """, nativeQuery = true)
    int insertIfAbsent(@Param("userId") UUID userId, @Param("kind") String kind, @Param("itemKey") String itemKey);

    @Transactional
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM InsightSavedRow r WHERE r.userId = :userId AND r.kind = :kind AND r.itemKey = :itemKey")
    int deleteOne(@Param("userId") UUID userId, @Param("kind") String kind, @Param("itemKey") String itemKey);

    /** AccountPurgeSweepService: the cascade never fires there (see InsightAcknowledgementRepository). */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM InsightSavedRow r WHERE r.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
