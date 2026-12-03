package com.finora.repository;

import com.finora.entity.PersonRelationshipFiling;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface PersonRelationshipFilingRepository extends JpaRepository<PersonRelationshipFiling, UUID> {

    /** Every spelling of a joined person: each record keeps its payment's own key. */
    List<PersonRelationshipFiling> findByUserIdAndPersonKeyIn(UUID userId, java.util.Collection<String> personKeys);

    List<PersonRelationshipFiling> findByUserIdAndPersonKeyInAndBatchId(UUID userId, java.util.Collection<String> personKeys, UUID batchId);
}
