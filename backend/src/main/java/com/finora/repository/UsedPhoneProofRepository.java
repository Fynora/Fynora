package com.finora.repository;

import com.finora.entity.UsedPhoneProof;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;

public interface UsedPhoneProofRepository extends JpaRepository<UsedPhoneProof, String> {

    /**
     * Records a proof as used, once. A plain {@code save()} would merge a row whose key is already
     * set instead of failing, the same trap {@code WebhookEventRepository.insertIfAbsent} documents.
     * A second request with the same proof waits here for the first one's transaction: if that
     * commits, this returns empty; if it rolls back, this one gets the row.
     *
     * @return the key, or empty if the proof was already used
     */
    @Query(value = """
           INSERT INTO used_phone_proofs (proof_key, used_at)
           VALUES (:proofKey, :usedAt)
           ON CONFLICT (proof_key) DO NOTHING
           RETURNING proof_key
           """, nativeQuery = true)
    Optional<String> insertIfAbsent(@Param("proofKey") String proofKey, @Param("usedAt") Instant usedAt);

    @Modifying(flushAutomatically = true)
    @Query(value = "DELETE FROM used_phone_proofs WHERE used_at < :cutoff", nativeQuery = true)
    int deleteUsedBefore(@Param("cutoff") Instant cutoff);
}
