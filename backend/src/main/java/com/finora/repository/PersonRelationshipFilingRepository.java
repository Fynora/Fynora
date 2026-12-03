package com.finora.repository;

import com.finora.entity.PersonRelationshipFiling;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface PersonRelationshipFilingRepository extends JpaRepository<PersonRelationshipFiling, UUID> {

    List<PersonRelationshipFiling> findByUserIdAndPersonKey(UUID userId, String personKey);

    List<PersonRelationshipFiling> findByUserIdAndPersonKeyAndBatchId(UUID userId, String personKey, UUID batchId);
}
