package com.finora.repository;

import com.finora.entity.KnownSignInBrowser;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface KnownSignInBrowserRepository extends JpaRepository<KnownSignInBrowser, UUID> {

    List<KnownSignInBrowser> findByUserIdAndTokenHashIn(UUID userId, Collection<String> tokenHashes);

    List<KnownSignInBrowser> findByUserIdOrderByLastSignInAtDesc(UUID userId);

    /** Rows past the recognition window can never match again; dropped on the account's next sign-in. */
    @Transactional
    @Modifying
    @Query("DELETE FROM KnownSignInBrowser b WHERE b.userId = :userId AND b.lastSignInAt < :cutoff")
    int deleteStale(@Param("userId") UUID userId, @Param("cutoff") Instant cutoff);

    /** Signing one session out from Settings forgets the browser it was signed in on. */
    @Transactional
    @Modifying
    @Query("DELETE FROM KnownSignInBrowser b WHERE b.userId = :userId AND b.sessionId = :sessionId")
    int deleteByUserIdAndSessionId(@Param("userId") UUID userId, @Param("sessionId") UUID sessionId);

    /** Signing out every other device (password, phone or email change) forgets every other browser. */
    @Transactional
    @Modifying
    @Query("DELETE FROM KnownSignInBrowser b WHERE b.userId = :userId "
            + "AND (b.sessionId IS NULL OR b.sessionId <> :sessionId)")
    int deleteOtherSessionsOfUser(@Param("userId") UUID userId, @Param("sessionId") UUID sessionId);

    /** Signing out everywhere (reset, theft detection, admin action) and the account purge. */
    @Transactional
    @Modifying
    @Query("DELETE FROM KnownSignInBrowser b WHERE b.userId = :userId")
    int deleteByUserId(@Param("userId") UUID userId);
}
