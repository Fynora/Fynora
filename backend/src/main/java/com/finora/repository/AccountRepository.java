package com.finora.repository;

import com.finora.entity.Account;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AccountRepository extends JpaRepository<Account, UUID> {
    List<Account> findByUserId(UUID userId);
    List<Account> findByUserIdAndAccountType(UUID userId, Account.Type type);

    // GmailReviewService's find-or-create for the one shared "Gmail receipts" account (C5.4) --
    // by exact name rather than a dedicated marker column, since that name is already the fixed
    // suggestedName GmailStagingBridge's unknownAccount() has produced for every receipt since
    // C5-B. findFirst rather than assuming uniqueness: nothing enforces a user can't also have an
    // unrelated account of the same name, and a derived query throwing on more than one match
    // would turn that harmless coincidence into a broken approval.
    Optional<Account> findFirstByUserIdAndName(UUID userId, String name);

    // Backs the admin User detail view's "N accounts" stat (AdminUserService.getUser). A derived
    // query, so it's still filtered by @SQLRestriction like every other non-native lookup on this
    // entity -- counts active accounts only, which is what an admin reviewing a user's footprint
    // actually wants, not a historical total that includes accounts they've since deleted.
    long countByUserId(UUID userId);

    // AccountService.create()'s two self-service limits. Derived queries, so @SQLRestriction
    // (deleted_at IS NULL) applies exactly as it does to countByUserId above: a deleted account or
    // holding frees its slot at once. Split by type because INVESTMENT holdings are deliberately
    // outside the Free-plan account cap and carry their own separate ceiling.
    long countByUserIdAndAccountType(UUID userId, Account.Type type);
    long countByUserIdAndAccountTypeNot(UUID userId, Account.Type type);

    // Guards BankManagementService.deleteCustom -- a bank still assigned to at least one account
    // can't be deleted out from under those accounts (they'd be left with a bank_id that resolves
    // to nothing, silently falling back to a generic "OTHER" display -- confusing, not catastrophic,
    // but easy to just prevent outright).
    long countByBankId(String bankId);

    // Native query on purpose: Account carries @SQLRestriction("deleted_at IS NULL"), which
    // Hibernate applies to every HQL/derived-query/Criteria lookup against this entity — a plain
    // JPQL @Query would still get filtered. Statement History's 7-day "deleted account still
    // visible" grace period (see StatementImportService.listGroupedByAccount) needs the
    // soft-deleted rows too, so this goes around the restriction via raw SQL instead.
    @Query(value = "SELECT * FROM accounts WHERE user_id = :userId", nativeQuery = true)
    List<Account> findByUserIdIncludingDeleted(@Param("userId") UUID userId);

    // One account, soft-deleted or not, scoped to its owner -- native for the same reason as the
    // finder above. Used to name a statement whose account was deleted inside the 7-day window.
    @Query(value = "SELECT * FROM accounts WHERE id = :id AND user_id = :userId", nativeQuery = true)
    java.util.Optional<Account> findByIdAndUserIdIncludingDeleted(@Param("id") UUID id, @Param("userId") UUID userId);

    // The account a repeated "Add account" already made. Native so that it also sees a deleted one: a
    // key keeps naming the same request (V401), as TransactionRepository.findByUserIdAndIdempotencyKey.
    @Query(value = "SELECT * FROM accounts WHERE user_id = :userId AND idempotency_key = :idempotencyKey",
            nativeQuery = true)
    Optional<Account> findByUserIdAndIdempotencyKey(@Param("userId") UUID userId,
                                                    @Param("idempotencyKey") String idempotencyKey);

    // Track C/C8's net-worth snapshot sweep -- exactly the users who have something to snapshot.
    // A plain JPQL @Query, unlike findByUserIdIncludingDeleted above, so Account's own
    // @SQLRestriction(deleted_at IS NULL) still applies: a user whose only account was deleted
    // does not get a pointless daily $0 snapshot.
    @Query("SELECT DISTINCT a.userId FROM Account a")
    List<UUID> findDistinctUserIds();

    /** What {@code BalanceFacts} needs to say where one account's balance comes from. */
    interface BalanceEvidence {
        UUID getAccountId();
        /** The last day of the live statement whose closing balance set the account, or null. */
        java.time.LocalDate getStatementDay();
        /** The last day any of its live statements reaches, or null. */
        java.time.LocalDate getStatementsReach();
        int getAfterStatement();
        int getAfterTyped();
        int getHandTyped();
    }

    // One row per live account of the user. A statement's day is its printed period end, or its last
    // row's date when it printed none -- the same rule as BalanceCoverage.asOf. The payments counted
    // "after" are the ones on top of the figure: dated after it, and on the account since it was set
    // or typed (see BalanceFacts). Native because the counts need FILTER and LATERAL, so the deleted
    // rows @SQLRestriction would hide are left out by hand.
    @Query(value = """
           SELECT a.id AS "accountId",
                  anchor.day AS "statementDay",
                  reach.day AS "statementsReach",
                  CAST(paid.after_statement AS integer) AS "afterStatement",
                  CAST(paid.after_typed AS integer) AS "afterTyped",
                  CAST(paid.hand_typed AS integer) AS "handTyped"
             FROM accounts a
             LEFT JOIN LATERAL (
                  SELECT s.id, s.imported_at, COALESCE(s.statement_period_end,
                         (SELECT MAX(r.txn_date) FROM transactions r
                           WHERE r.statement_import_id = s.id AND r.deleted_at IS NULL)) AS day
                    FROM statement_imports s
                   WHERE s.id = a.last_absolute_set_statement_id AND s.deleted_at IS NULL) anchor ON true
             LEFT JOIN LATERAL (
                  SELECT MAX(COALESCE(s.statement_period_end,
                         (SELECT MAX(r.txn_date) FROM transactions r
                           WHERE r.statement_import_id = s.id AND r.deleted_at IS NULL))) AS day
                    FROM statement_imports s
                   WHERE s.user_id = a.user_id AND s.account_id = a.id
                     AND s.deleted_at IS NULL AND s.superseded_by IS NULL) reach ON true
             LEFT JOIN LATERAL (
                  SELECT COUNT(*) FILTER (WHERE t.source <> 'ACCOUNT_AGGREGATOR'
                                            AND t.txn_date > anchor.day
                                            AND t.created_at >= anchor.imported_at
                                            AND t.statement_import_id IS DISTINCT FROM anchor.id) AS after_statement,
                         COUNT(*) FILTER (WHERE t.source <> 'ACCOUNT_AGGREGATOR'
                                            AND t.txn_date > a.balance_baseline_date
                                            AND t.created_at > a.balance_typed_at) AS after_typed,
                         COUNT(*) FILTER (WHERE t.source = 'MANUAL') AS hand_typed
                    FROM transactions t
                   WHERE t.user_id = a.user_id AND t.account_id = a.id AND t.deleted_at IS NULL
                     AND t.reconciliation_status NOT IN ('DUPLICATE', 'SUPERSEDED')) paid ON true
            WHERE a.user_id = :userId AND a.deleted_at IS NULL
           """, nativeQuery = true)
    List<BalanceEvidence> findBalanceEvidence(@Param("userId") UUID userId);
}
