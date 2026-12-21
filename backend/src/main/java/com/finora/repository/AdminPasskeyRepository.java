package com.finora.repository;

import com.finora.entity.AdminPasskey;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AdminPasskeyRepository extends JpaRepository<AdminPasskey, UUID> {

    List<AdminPasskey> findByUserIdOrderByCreatedAtAsc(UUID userId);

    Optional<AdminPasskey> findByCredentialId(byte[] credentialId);

    Optional<AdminPasskey> findByIdAndUserId(UUID id, UUID userId);

    long countByUserId(UUID userId);

    /** Every passkey of the account, gone in one statement. Joins the caller's transaction, so it
     *  is never run outside one (a derived delete there throws only once rows exist). */
    @Modifying
    @Query("DELETE FROM AdminPasskey p WHERE p.userId = :userId")
    int deleteAllForUser(@Param("userId") UUID userId);
}
