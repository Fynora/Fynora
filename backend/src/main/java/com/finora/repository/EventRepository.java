package com.finora.repository;

import com.finora.entity.Event;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Events (V376, people spec Part 16). */
public interface EventRepository extends JpaRepository<Event, UUID> {

    List<Event> findByUserIdOrderByCreatedAtDesc(UUID userId);

    Optional<Event> findByIdAndUserId(UUID id, UUID userId);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted, so the
     *  ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM Event x WHERE x.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
