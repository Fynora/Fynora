package com.finora.repository;

import com.finora.entity.UserCounterpartyAnswer;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserCounterpartyAnswerRepository extends JpaRepository<UserCounterpartyAnswer, UUID> {

    List<UserCounterpartyAnswer> findByUserId(UUID userId);

    Optional<UserCounterpartyAnswer> findByUserIdAndCounterpartyKey(UUID userId, String counterpartyKey);

    /** Saves the user's answer for {@code key}: one statement, so two answers for the same payee at
     *  once (a double tap) both succeed, the later one winning, rather than one tripping the
     *  (user_id, counterparty_key) unique constraint. Same reasoning as
     *  {@code SenderInflowRuleRepository.remember}. */
    @Modifying(flushAutomatically = true)
    @Query(value = """
            INSERT INTO user_counterparty_answers (id, user_id, counterparty_key, counterparty_type)
            VALUES (gen_random_uuid(), :userId, :key, :type)
            ON CONFLICT (user_id, counterparty_key)
            DO UPDATE SET counterparty_type = EXCLUDED.counterparty_type, updated_at = now()""", nativeQuery = true)
    int upsert(@Param("userId") UUID userId, @Param("key") String key, @Param("type") String type);

    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM UserCounterpartyAnswer a WHERE a.userId = :userId AND a.counterpartyKey = :key")
    int deleteByUserIdAndCounterpartyKey(@Param("userId") UUID userId, @Param("key") String key);

    @Modifying
    @Query("DELETE FROM UserCounterpartyAnswer a WHERE a.userId = :userId")
    int hardDeleteByUserId(@Param("userId") UUID userId);
}
