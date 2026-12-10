package com.finora.repository;

import com.finora.entity.AdminMfaRecoveryCode;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public interface AdminMfaRecoveryCodeRepository extends JpaRepository<AdminMfaRecoveryCode, UUID> {

    /**
     * Marks an unused recovery code used, and returns 1 only to the one caller that did it
     * (FYN-17). A read followed by a save let the same code, sent on several challenges at once,
     * work several times; this conditional UPDATE lets exactly one of them through.
     */
    @Modifying
    @Query("UPDATE AdminMfaRecoveryCode r SET r.usedAt = :now "
            + "WHERE r.userId = :userId AND r.codeHash = :codeHash AND r.usedAt IS NULL")
    int consumeUnused(@Param("userId") UUID userId, @Param("codeHash") String codeHash, @Param("now") Instant now);

    List<AdminMfaRecoveryCode> findByUserId(UUID userId);
    void deleteByUserId(UUID userId);
}
