package com.finora.repository;

import com.finora.entity.QuickSortSkip;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface QuickSortSkipRepository extends JpaRepository<QuickSortSkip, UUID> {

    /**
     * Records a skip in one statement, so a double tap or two devices cannot race into a unique-key
     * error. A first skip snoozes until {@code firstUntil}. A skip of a question whose snooze ran out
     * counts again: the second snoozes until {@code secondUntil}, any later one until the customer asks
     * for the skipped questions again (NULL). A skip of a question still snoozed changes nothing (it
     * was skipped elsewhere in the meantime), so a retried request never makes the snooze longer.
     *
     * @return 1 when a row was written, 0 when the question was already snoozed
     */
    @org.springframework.transaction.annotation.Transactional
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
           INSERT INTO quick_sort_skips (id, user_id, question_key, skip_count, skipped_at, snoozed_until)
           VALUES (gen_random_uuid(), :userId, :questionKey, 1, :now, :firstUntil)
           ON CONFLICT (user_id, question_key) DO UPDATE SET
               skip_count = quick_sort_skips.skip_count + 1,
               skipped_at = EXCLUDED.skipped_at,
               snoozed_until = CASE WHEN quick_sort_skips.skip_count = 1 THEN CAST(:secondUntil AS timestamptz) ELSE NULL END
           WHERE quick_sort_skips.snoozed_until IS NOT NULL AND quick_sort_skips.snoozed_until <= EXCLUDED.skipped_at
           """, nativeQuery = true)
    int recordSkip(@Param("userId") UUID userId, @Param("questionKey") String questionKey, @Param("now") Instant now,
                   @Param("firstUntil") Instant firstUntil, @Param("secondUntil") Instant secondUntil);

    /**
     * The Quick sort questions not to ask at {@code now}: snoozed past it, or until asked for again.
     * Not the "Tell us who" ones, whose keys start "who:" ({@link #WHO_PREFIX}).
     */
    @Query("""
           SELECT s.questionKey FROM QuickSortSkip s
           WHERE s.userId = :userId AND (s.snoozedUntil IS NULL OR s.snoozedUntil > :now)
             AND s.questionKey NOT LIKE 'who:%'
           """)
    List<String> findSnoozedKeys(@Param("userId") UUID userId, @Param("now") Instant now);

    /**
     * A "Tell us who" question's key: "who:" and the payee's main key. A payee key starts "vpa:",
     * "name:", "masked:" or the cut-VPA prefix (CounterpartyIdentity.keyOf), so it never starts "who:",
     * and it never holds "|", so it never names a Quick sort question ("&lt;key&gt;|&lt;direction&gt;", "row:...").
     * The queries below spell the prefix out as a literal: JPQL takes no constant.
     */
    String WHO_PREFIX = "who:";

    /** The "Tell us who" questions not to ask at {@code now}, as {@link #findSnoozedKeys} for Quick sort. */
    @Query("""
           SELECT s.questionKey FROM QuickSortSkip s
           WHERE s.userId = :userId AND (s.snoozedUntil IS NULL OR s.snoozedUntil > :now)
             AND s.questionKey LIKE 'who:%'
           """)
    List<String> findSnoozedWhoKeys(@Param("userId") UUID userId, @Param("now") Instant now);

    Optional<QuickSortSkip> findByUserIdAndQuestionKey(UUID userId, String questionKey);

    /** The data export. */
    List<QuickSortSkip> findByUserIdOrderBySkippedAtAsc(UUID userId);

    /**
     * Every skip of the user, Quick sort's and "Tell us who"'s: AccountPurgeSweepService. The ON DELETE
     * CASCADE never fires there, since the purge anonymizes the {@code users} row rather than deleting it.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM QuickSortSkip s WHERE s.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);

    /** Quick sort's "Ask the skipped ones again": its own skips only, not "Tell us who"'s. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM QuickSortSkip s WHERE s.userId = :userId AND s.questionKey NOT LIKE 'who:%'")
    int deleteQuickSortSkips(@Param("userId") UUID userId);

    /** "Tell us who"'s "Ask the skipped ones again": its own skips only, not Quick sort's. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM QuickSortSkip s WHERE s.userId = :userId AND s.questionKey LIKE 'who:%'")
    int deleteWhoSkips(@Param("userId") UUID userId);
}
