package com.finora.sealedpass;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

public interface SealedPassRepository extends JpaRepository<SealedPass, UUID> {

    Optional<SealedPass> findByCode(String code);
}
