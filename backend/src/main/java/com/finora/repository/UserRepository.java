package com.finora.repository;

import com.finora.entity.User;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface UserRepository extends JpaRepository<User, UUID> {

    /**
     * AI sorting after an import (com.finora.aisort): records that the one-more AI question was
     * answered, only if it was not already -- 1 for the first answer, 0 for any other. One statement,
     * so two answers sent at once ("No thanks" and "Turn on AI and sort") cannot both count: the
     * second waits on the first's row lock, then finds the column set.
     */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("UPDATE User u SET u.aiImportQuestionAt = :at WHERE u.id = :id AND u.aiImportQuestionAt IS NULL")
    int stampAiImportQuestion(@Param("id") UUID id, @Param("at") Instant at);

    /** Claims the account for one purge (V316): 1 when this caller may purge it, 0 when it is
     *  deleted, gone, or claimed by another purge since {@code staleBefore}. One statement, so two
     *  callers can never both get 1. */
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value = "UPDATE users SET purge_claimed_at = :now "
            + "WHERE id = :userId AND status <> 'DELETED' "
            + "AND (purge_claimed_at IS NULL OR purge_claimed_at < :staleBefore)", nativeQuery = true)
    int claimPurge(@org.springframework.data.repository.query.Param("userId") UUID userId,
                   @org.springframework.data.repository.query.Param("now") java.time.Instant now,
                   @org.springframework.data.repository.query.Param("staleBefore") java.time.Instant staleBefore);

    /** Gives the claim back after a purge that failed, so the sweep can retry it at once. */
    @org.springframework.data.jpa.repository.Modifying
    @org.springframework.data.jpa.repository.Query(value = "UPDATE users SET purge_claimed_at = NULL WHERE id = :userId",
            nativeQuery = true)
    int releasePurgeClaim(@org.springframework.data.repository.query.Param("userId") UUID userId);

    /**
     * The wrong-password count and lock as they are in the database right now, with the row held
     * until the transaction ends. One row of two numbers: the count, and the lock's state at
     * {@code now} (0 none, 1 run out, 2 in force). Empty when the account is gone.
     *
     * <p>Password sign-in reads this before it checks the password (audit F-09). Read from the
     * entity instead, wrong passwords arriving together each saw the count as it was before any of
     * them, and five of them counted as one. {@code FOR NO KEY UPDATE} is the lock an ordinary
     * UPDATE takes: unlike {@code FOR UPDATE} it does not wait on rows elsewhere that point at
     * this user.
     */
    @Query(value = "SELECT failed_login_attempts, "
            + "CASE WHEN locked_until IS NULL THEN 0 WHEN locked_until > :now THEN 2 ELSE 1 END "
            + "FROM users WHERE id = :id FOR NO KEY UPDATE", nativeQuery = true)
    java.util.List<Object[]> lockWrongPasswordState(@Param("id") UUID id, @Param("now") Instant now);

    /** Writes the wrong-password count and lock, whatever this transaction read earlier. */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query("UPDATE User u SET u.failedLoginAttempts = :attempts, u.lockedUntil = :lockedUntil WHERE u.id = :id")
    int setWrongPasswordState(@Param("id") UUID id, @Param("attempts") int attempts,
                              @Param("lockedUntil") Instant lockedUntil);

    /**
     * Lifts a wrong-password lock and starts the count again, whatever this transaction read
     * earlier. Setting the two fields on the entity is not enough: a lock that lands after the
     * entity was read leaves the entity's own value null, so nulling it changes nothing and no
     * UPDATE is sent for that column.
     */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query("UPDATE User u SET u.failedLoginAttempts = 0, u.lockedUntil = NULL WHERE u.id = :id")
    int clearWrongPasswordLock(@Param("id") UUID id);

    /**
     * Claims the one welcome email an account gets (V404): 1 for the caller that may send it, 0 when
     * it has already gone. One statement, so two requests at the same moment cannot both win. The
     * column is deliberately not on {@link User}: a save() of an entity read earlier would write the
     * old empty value back.
     */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query(value = "UPDATE users SET welcome_email_at = :now WHERE id = :id AND welcome_email_at IS NULL",
            nativeQuery = true)
    int claimWelcome(@Param("id") UUID id, @Param("now") Instant now);

    /**
     * Takes back one counted password attempt whose password turned out right but which did not
     * sign in (a suspended account, say). One less, never below zero, and the lock lifted only when
     * it is {@code lockedBy}: the one that attempt put on. Relative on purpose: password sign-in
     * commits its count before checking the password (AuthService.login), so other attempts may
     * have been counted since, and a write-back of the old count would erase them.
     *
     * <p>Two queries rather than one with a nullable {@code lockedBy}: Postgres cannot type a null
     * parameter in {@code :lockedBy IS NOT NULL} ("could not determine data type of parameter").
     */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query("UPDATE User u SET "
            + "u.failedLoginAttempts = CASE WHEN u.failedLoginAttempts > 0 THEN u.failedLoginAttempts - 1 ELSE 0 END "
            + "WHERE u.id = :id")
    int undoWrongPasswordAttempt(@Param("id") UUID id);

    /** {@link #undoWrongPasswordAttempt(UUID)} for the attempt that put a lock on: the lock is
     *  lifted too, if it is still that one. */
    @org.springframework.data.jpa.repository.Modifying(flushAutomatically = true)
    @Query("UPDATE User u SET "
            + "u.failedLoginAttempts = CASE WHEN u.failedLoginAttempts > 0 THEN u.failedLoginAttempts - 1 ELSE 0 END, "
            + "u.lockedUntil = CASE WHEN u.lockedUntil = :lockedBy THEN NULL ELSE u.lockedUntil END "
            + "WHERE u.id = :id")
    int undoWrongPasswordAttemptAndItsLock(@Param("id") UUID id, @Param("lockedBy") Instant lockedBy);

    /** The user row, locked until the transaction ends. AccountSuspensionService takes it before
     *  checking for an open appeal or deletion request, so a double submit cannot raise two. */
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id")
    Optional<User> findByIdForUpdate(@Param("id") UUID id);

    /** support.SubmissionLock: a wait limit for the rest of the current
     *  transaction -- {@code SET LOCAL lock_timeout} -- so a row lock taken after it gives up instead
     *  of waiting as long as another transaction holds the row. Returns the value set. */
    @Query(value = "SELECT set_config('lock_timeout', :timeout, true)", nativeQuery = true)
    String setLocalLockTimeout(@Param("timeout") String timeout);

    /** The user's row, locked for the rest of the transaction. AccountService.create takes it before
     *  counting accounts against the free plan's cap: a count-then-insert let six creations at once
     *  each see room and make six accounts on a plan allowed two. Creations by one user take turns
     *  now; other users never wait. */
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT u FROM User u WHERE u.id = :id")
    Optional<User> lockById(@Param("id") UUID id);

    /**
     * Held by every reconciliation until its transaction ends, so that a refund link by the user
     * ({@link #lockAgainstReconciliation}) waits for it and it waits for the link: both decide how much
     * of a purchase is left to refund. {@code FOR KEY SHARE} is what inserting any row of the user's
     * takes already. It never waits for another reconciliation or for an ordinary update of the user, so
     * two imports at once cannot block each other. Native, and the id alone, to load no entity.
     */
    @Query(value = "SELECT id FROM users WHERE id = :id FOR KEY SHARE", nativeQuery = true)
    Optional<UUID> holdForReconciliation(@Param("id") UUID id);

    /**
     * Waits for every reconciliation and import of this user under way, and keeps new ones out until the
     * transaction ends. Stronger than {@link #lockById}, whose lock does not stop an import. Take it
     * before anything is read.
     */
    @Query(value = "SELECT id FROM users WHERE id = :id FOR UPDATE", nativeQuery = true)
    Optional<UUID> lockAgainstReconciliation(@Param("id") UUID id);

    /** Every phone number on an account that has not been deleted, as stored (some rows predate
     *  E.164 normalisation). Read by PhoneIdentitySweepService to tell which of the phone provider's
     *  records still belong to someone.
     *
     *  <p>Deliberately across both portals, and not an identity lookup (so not named like one, see
     *  ScopedIdentityLookupTest): one Firebase record serves a number in the user app and the admin
     *  portal alike, so it belongs to someone while either portal's account holds it. */
    @Query("SELECT u.phoneNumber FROM User u WHERE u.phoneNumber IS NOT NULL AND u.status <> 'DELETED'")
    List<String> listContactNumbersInBothPortals();
    // --- Identity lookups ------------------------------------------------------------------------
    //
    // Since V52 an email and a phone number identify a user only WITHIN a portal scope: the same
    // person may hold a USER-scope account and an ADMIN-scope account under one email. Every lookup
    // driven by something a user typed must therefore pass the scope it is resolving within, or it
    // is ambiguous the moment anyone holds both.
    //
    // The unscoped variants are deliberately NOT kept as convenience overloads. A call that forgets
    // the scope would compile, work in every test with a single account, and silently authenticate
    // the wrong row in production -- exactly the failure mode worth making impossible to write.

    Optional<User> findByEmailIgnoreCaseAndAccountScope(String email, String accountScope);
    boolean existsByEmailIgnoreCaseAndAccountScope(String email, String accountScope);
    boolean existsByPhoneNumberAndAccountScope(String phoneNumber, String accountScope);
    /** FynAvailabilityGuard: the user said yes to "AI features" (V302). Null counts as no. */
    boolean existsByIdAndAiProcessingConsentTrue(UUID id);
    /** FynAvailabilityGuard: the user agreed to this wording of what typing to Fyn sends (V396). */
    boolean existsByIdAndFynNoticeVersion(UUID id, String version);

    /** Whether this user has finished, or skipped, first-login setup. */
    boolean existsByIdAndOnboardingCompletedAtIsNotNull(UUID id);
    // Backs email-or-phone login -- phone numbers aren't normalized at registration time, so
    // callers try a couple of digit/plus-sign variants.
    Optional<User> findByPhoneNumberAndAccountScope(String phoneNumber, String accountScope);

    // --- Admin portal (frontend-admin/) -- AdminUserService ---

    /**
     * Backs the admin Users directory's search + status filter. Both `q` and `status` are
     * optional (pass null to skip that condition), matching the null-means-"don't filter"
     * convention TransactionRepository.search already uses elsewhere in this codebase. The
     * explicit CAST(:q AS string) works around the same PGJDBC "can't infer a type for a bare
     * null bind parameter passed through LOWER()/CONCAT()" issue documented on that query.
     */
    @Query("""
        SELECT u FROM User u
        WHERE (:q IS NULL
               OR LOWER(u.email) LIKE LOWER(CONCAT('%', CAST(:q AS string), '%')) ESCAPE '\\'
               OR LOWER(u.fullName) LIKE LOWER(CONCAT('%', CAST(:q AS string), '%')) ESCAPE '\\'
               OR u.phoneNumber LIKE CONCAT('%', CAST(:q AS string), '%') ESCAPE '\\')
          AND (:status IS NULL OR u.status = :status)
        """)
    Page<User> search(@Param("q") String q, @Param("status") String status, Pageable pageable);

    long countByStatus(String status);

    /**
     * How many usable accounts currently hold {@code roleName}, counting BOTH grant mechanisms.
     *
     * <p>Backs {@code RoleService.revokeRole}'s refusal to demote the last SUPER_ADMIN. Counting
     * only {@code user_roles} would have been wrong in exactly the case that matters:
     * {@code User.role} is a live grant too, not a legacy label -- {@code AuthorizationService
     * .effectiveAuthorities} resolves a Role by that string and grants its whole permission set,
     * which is precisely the mistake {@code revokeRole}'s own doc comment records having made
     * once already. {@code SetupService} writes SUPER_ADMIN to both, so either alone would count
     * the first administrator correctly by luck and a later one incorrectly.
     *
     * <p>Suspended accounts are excluded: an account that cannot log in is not a way back into
     * the platform, so it must not be what makes revoking the last working Super Admin look safe.
     */
    @Query("""
           SELECT COUNT(DISTINCT u.id) FROM User u LEFT JOIN u.roles r
           WHERE (u.role = :roleName OR r.name = :roleName) AND u.status = :activeStatus
           """)
    long countActiveUsersWithRole(@Param("roleName") String roleName,
                                  @Param("activeStatus") String activeStatus);

    /** Active accounts holding {@code roleName} by either grant mechanism -- the same rule as
     *  {@link #countActiveUsersWithRole}, listed rather than counted. */
    @Query("""
           SELECT DISTINCT u FROM User u LEFT JOIN u.roles r
           WHERE (u.role = :roleName OR r.name = :roleName) AND u.status = :activeStatus
           """)
    List<User> findActiveUsersWithRole(@Param("roleName") String roleName,
                                       @Param("activeStatus") String activeStatus);

    /**
     * Serialises every change that can take SUPER_ADMIN away from an account -- retiring an admin
     * (AdminTeamService.retire) and revoking the role (RoleService.revokeRole) -- until the calling
     * transaction ends (a Postgres transaction-scoped advisory lock). Each checks that another
     * Super Admin remains before it acts; two at once could each see the other as that remaining
     * one and leave the portal with none. Taken before anything is read, so the second change
     * reads what the first committed.
     */
    @Query(value = "SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended('super-admin-guard', 0))) AS locked",
            nativeQuery = true)
    int lockSuperAdminChanges();

    /** Every account in one portal scope, oldest first -- the Admins page lists the ADMIN scope.
     *  A handful of rows, so no paging. */
    List<User> findByAccountScopeOrderByCreatedAtAsc(String accountScope);

    /**
     * Reads just the phone-verified flag for one user, for {@code PhoneVerificationFilter}.
     *
     * <p>That filter ran a full {@code findById} on every authenticated request purely to read one
     * boolean, immediately after {@code JwtAuthFilter} had already loaded the same user — and the
     * two do NOT share a persistence context, because {@code OpenEntityManagerInViewInterceptor}
     * runs inside {@code DispatcherServlet}, after the whole filter chain. So it was a second full
     * load, dragging the eager {@code roles → permissions} graph along with it, to answer a
     * question one column could answer.
     *
     * <p>Returns empty when no such user exists, which the filter treats the same way it always
     * has (no user, no verification requirement to enforce — Spring Security's own rules decide).
     */
    @Query("SELECT u.phoneVerified FROM User u WHERE u.id = :id")
    Optional<Boolean> findPhoneVerifiedById(@Param("id") UUID id);

    // --- AccountPurgeSweepService ---

    /** Accounts eligible for purge -- ids only, not full entities, matching
     *  StatementStorageSweepService's own discovery-query shape (a projection, not a full-entity
     *  load, for a batch that's just going to be iterated and re-fetched one at a time anyway). */
    @Query("SELECT u.id FROM User u WHERE u.status = :status AND u.deletionRequestedAt < :cutoff")
    java.util.List<UUID> findIdsByStatusAndDeletionRequestedAtBefore(
            @Param("status") String status, @Param("cutoff") Instant cutoff, Pageable pageable);

    // --- NetWorthSnapshotSweepService ---

    /** Full entities, not ids -- unlike the id-only projections above, the sweep needs each
     *  user's timezone too (NetWorthService.snapshotForTodayOnly), so fetching ids here would
     *  just trade this one batch query for N more one-at-a-time User lookups later. One query
     *  does both the ACTIVE filter (at the query layer, not a per-candidate check in the loop)
     *  and the timezone read. */
    List<User> findByIdInAndStatus(Collection<UUID> ids, String status);

    // --- HeldItemAdminAlertService ---

    /**
     * Every admin-scope user whose roles collectively grant the named permission — resolved live
     * from the RBAC graph {@code AuthorizationService} already reads on every authenticated
     * request, not a configured mailing list. {@code DISTINCT} because a user with two roles that
     * both carry the same permission (e.g. ADMIN and a future custom role) must be emailed once,
     * not twice.
     */
    @Query("""
           SELECT DISTINCT u FROM User u JOIN u.roles r JOIN r.permissions p
           WHERE p.name = :permissionName AND u.accountScope = :accountScope
           """)
    List<User> findByPermissionNameAndAccountScope(@Param("permissionName") String permissionName,
                                                    @Param("accountScope") String accountScope);

    /** One row per answer to the required "How do you keep track of your spending today?" question
     *  (V256), with how many live consumer accounts gave it; a null answer counts the accounts that
     *  have not answered yet. Purged accounts (deletedAt set) are left out. */
    interface SpendingTrackingCount {
        String getMethod();
        long getCount();
    }

    @Query("""
           SELECT u.spendingTrackingMethod AS method, COUNT(u) AS count FROM User u
            WHERE u.accountScope = 'USER' AND u.deletedAt IS NULL
            GROUP BY u.spendingTrackingMethod
           """)
    List<SpendingTrackingCount> countBySpendingTrackingMethod();
}
