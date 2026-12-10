package com.finora.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/**
 * One phone verification that has already been used (FYN-09). Written only by
 * {@code UsedPhoneProofRepository.insertIfAbsent}; see V365 for what the key is made of.
 */
@Entity
@Table(name = "used_phone_proofs")
public class UsedPhoneProof {

    @Id
    @Column(name = "proof_key", length = 64)
    private String proofKey;

    @Column(name = "used_at", nullable = false)
    private Instant usedAt;

    protected UsedPhoneProof() {
    }

    public String getProofKey() {
        return proofKey;
    }

    public Instant getUsedAt() {
        return usedAt;
    }
}
