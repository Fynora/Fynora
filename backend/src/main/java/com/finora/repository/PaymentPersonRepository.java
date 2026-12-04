package com.finora.repository;

import com.finora.entity.PaymentPerson;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Whose payment is this (V351). Read through {@link com.finora.people.PersonKeys}. */
public interface PaymentPersonRepository extends JpaRepository<PaymentPerson, UUID> {

    List<PaymentPerson> findByUserId(UUID userId);

    Optional<PaymentPerson> findByUserIdAndTxnId(UUID userId, UUID txnId);

    List<PaymentPerson> findByUserIdAndPersonKeyIn(UUID userId, Collection<String> personKeys);

    /** AccountPurgeSweepService, through PeopleData: the users row is anonymized, not deleted, so the
     *  ON DELETE CASCADE never fires there. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM PaymentPerson p WHERE p.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
