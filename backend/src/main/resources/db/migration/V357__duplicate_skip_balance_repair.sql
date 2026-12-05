-- Account.balance for statements imported while skipped duplicate rows blocked the closing balance.
-- Written on the repository owner's explicit instruction (2026-12-05), after #2736.
--
-- Until #2736, ClosingBalanceGuard treated every row left unticked on the review screen as missing
-- from the account. A statement that overlapped one already imported, with its repeated rows
-- unticked, so never had its stated closing balance applied: the import was recorded ADDITIVE and
-- the balance moved only by the imported rows dated after the earlier statement's coverage
-- (BalanceCoverage). Rows the newer statement adds inside the earlier statement's dates never
-- reached the balance, so the balance did not match the bank's closing figure even though the
-- ledger did. #2736 counts those rows as present, so a new import of the same shape is applied
-- ABSOLUTE. This migration gives the imports that came before it the state the fixed import would
-- have left: the same writes ImportService makes when the closing balance is authoritative.
--
-- An import is repaired only when every one of these holds; otherwise it is left as it is.
--   1. The import is live, not superseded, ADDITIVE, has skipped rows, and states a period, an
--      opening and a closing balance. The account is live and holds money (SAVINGS, WALLET,
--      INVESTMENT): a card's place in net worth depends on AmountOwedRule, which SQL cannot apply.
--   2. The account's balance anchor (last_absolute_set_statement_id) is an earlier, live, ABSOLUTE
--      statement whose period overlaps the import's.
--   3. Nothing newer: no other live statement on the account was imported later or ends later,
--      and no live row on the account is dated after the import's period.
--   4. The ledger agrees with the bank: the import's opening balance plus every counted row on the
--      account in its period equals its closing balance, exactly.
--   5. Nothing has moved the balance since: it equals the anchor's closing balance plus the
--      import's own rows that moved it (those after its balance_covered_through), exactly, and
--      no balance was typed after the import.
--   6. No duplicate marks on the account, live or held by an anchor: V228's territory, not this.
--
-- What changes, per repaired import:
--   statement_imports    ABSOLUTE, with the pre-set snapshot and previous anchor that
--                        StatementImportService.reverseAbsoluteContribution reads, so deleting the
--                        import later returns the balance to the earlier statement's closing, as
--                        deleting it today would. balance_covered_through is cleared: an ABSOLUTE
--                        import never carries it.
--   accounts             balance = the import's closing balance; the import becomes the anchor.
--   both                 version + 1: ChangeStampService sums version, so the phone app refetches.
--   net_worth_snapshots  every snapshot from the import's local day on, moved by the same amount.
--                        They were written from the wrong balance (rule 5 says it has not changed
--                        since). A snapshot written on the import day BEFORE the import, and never
--                        rewritten that day, would be moved too; nothing in the table tells it apart.
--   timeline_events      a NET_WORTH_10K / NET_WORTH_100K milestone recorded after the import is
--                        removed when no corrected snapshot reaches its threshold: the wrong
--                        balance produced it.
--   audit_logs           one DUPLICATE_SKIP_BALANCE_REPAIR row per repaired account.
-- Health-score months already saved are left alone (owner's decision); the current month is
-- recomputed on the next dashboard load.
--
-- Amounts are stored unsigned; abs() guards a defensively-signed value, as in V228. The balance
-- convention is the asset one (AccountBalanceConvention.balanceDelta): INCOME adds, EXPENSE takes off.
--
-- DuplicateSkipBalanceRepairIT executes this file a second time against service-built fixtures.
-- A second run finds nothing: a repaired import is ABSOLUTE, which rule 1 excludes.

CREATE TEMP TABLE dup_skip_balance_repair AS
WITH candidate AS (
    SELECT si.id AS import_id,
           si.user_id,
           si.account_id,
           si.imported_at,
           si.statement_period_start AS period_start,
           si.statement_period_end AS period_end,
           si.opening_balance,
           si.closing_balance,
           si.balance_covered_through,
           a.balance AS old_balance,
           an.id AS anchor_id,
           an.closing_balance AS anchor_closing
    FROM statement_imports si
    JOIN accounts a ON a.id = si.account_id AND a.user_id = si.user_id AND a.deleted_at IS NULL
    JOIN statement_imports an ON an.id = a.last_absolute_set_statement_id
    WHERE si.deleted_at IS NULL
      AND si.superseded_by IS NULL
      AND si.balance_application_mode = 'ADDITIVE'
      AND si.transactions_skipped > 0
      AND si.statement_period_start IS NOT NULL
      AND si.statement_period_end IS NOT NULL
      AND si.opening_balance IS NOT NULL
      AND si.closing_balance IS NOT NULL
      AND a.account_type IN ('SAVINGS', 'WALLET', 'INVESTMENT')
      AND (a.balance_typed_at IS NULL OR a.balance_typed_at < si.imported_at)
      -- 2
      AND an.id <> si.id
      AND an.deleted_at IS NULL
      AND an.superseded_by IS NULL
      AND an.balance_application_mode = 'ABSOLUTE'
      AND an.imported_at < si.imported_at
      AND an.closing_balance IS NOT NULL
      AND an.statement_period_start <= si.statement_period_end
      AND an.statement_period_end >= si.statement_period_start
      -- 3
      AND NOT EXISTS (
          SELECT 1 FROM statement_imports o
          WHERE o.account_id = si.account_id
            AND o.id <> si.id
            AND o.deleted_at IS NULL
            AND (o.imported_at > si.imported_at OR o.statement_period_end > si.statement_period_end))
      AND NOT EXISTS (
          SELECT 1 FROM transactions t
          WHERE t.account_id = si.account_id
            AND t.deleted_at IS NULL
            AND t.txn_date > si.statement_period_end)
      -- 6
      AND NOT EXISTS (
          SELECT 1 FROM transactions t
          WHERE t.account_id = si.account_id
            AND (t.duplicate_balance_anchor_id IS NOT NULL
                 OR (t.deleted_at IS NULL AND t.is_duplicate_of IS NOT NULL)))
),
sums AS (
    SELECT c.import_id,
           (SELECT COALESCE(SUM(CASE WHEN t.txn_type = 'INCOME' THEN abs(t.amount) ELSE -abs(t.amount) END), 0)
              FROM transactions t
             WHERE t.account_id = c.account_id
               AND t.deleted_at IS NULL
               AND t.is_duplicate_of IS NULL
               AND t.reconciliation_status NOT IN ('DUPLICATE', 'SUPERSEDED')
               AND t.txn_date BETWEEN c.period_start AND c.period_end) AS period_net,
           (SELECT COALESCE(SUM(CASE WHEN t.txn_type = 'INCOME' THEN abs(t.amount) ELSE -abs(t.amount) END), 0)
              FROM transactions t
             WHERE t.statement_import_id = c.import_id
               AND t.deleted_at IS NULL
               AND (c.balance_covered_through IS NULL
                    OR t.txn_date IS NULL
                    OR t.txn_date > c.balance_covered_through)) AS moved_net
    FROM candidate c
)
SELECT c.*,
       s.moved_net,
       c.closing_balance - c.old_balance AS correction,
       (c.imported_at AT TIME ZONE CASE
            WHEN u.timezone IN (SELECT name FROM pg_timezone_names) THEN u.timezone
            ELSE 'Asia/Kolkata' END)::date AS import_local_day
FROM candidate c
JOIN sums s ON s.import_id = c.import_id
JOIN users u ON u.id = c.user_id
-- 4
WHERE c.opening_balance + s.period_net = c.closing_balance
-- 5
  AND c.old_balance = c.anchor_closing + s.moved_net
  AND c.closing_balance <> c.old_balance;

UPDATE statement_imports si
SET balance_application_mode = 'ABSOLUTE',
    balance_before_absolute_set = r.old_balance - r.moved_net,
    previous_absolute_set_statement_id = r.anchor_id,
    balance_covered_through = NULL,
    version = si.version + 1,
    updated_at = now()
FROM dup_skip_balance_repair r
WHERE si.id = r.import_id;

UPDATE accounts a
SET balance = r.closing_balance,
    last_absolute_set_statement_id = r.import_id,
    version = a.version + 1,
    updated_at = now()
FROM dup_skip_balance_repair r
WHERE a.id = r.account_id;

CREATE TEMP TABLE dup_skip_balance_repair_snapshots AS
SELECT n.id, r.account_id
FROM net_worth_snapshots n
JOIN dup_skip_balance_repair r ON r.user_id = n.user_id AND n.snapshot_date >= r.import_local_day;

-- Summed per snapshot: one customer with two repaired accounts has one snapshot a day for both.
UPDATE net_worth_snapshots n
SET total_assets = n.total_assets + agg.correction,
    net_worth = n.net_worth + agg.correction
FROM (
    SELECT s.id, SUM(r.correction) AS correction
    FROM dup_skip_balance_repair_snapshots s
    JOIN dup_skip_balance_repair r ON r.account_id = s.account_id
    GROUP BY s.id
) agg
WHERE n.id = agg.id;

CREATE TEMP TABLE dup_skip_balance_repair_milestones AS
SELECT e.id, r.account_id
FROM timeline_events e
JOIN dup_skip_balance_repair r ON r.user_id = e.user_id AND e.created_at >= r.imported_at
WHERE (e.event_type = 'NET_WORTH_10K'
       AND NOT EXISTS (SELECT 1 FROM net_worth_snapshots n WHERE n.user_id = e.user_id AND n.net_worth >= 10000))
   OR (e.event_type = 'NET_WORTH_100K'
       AND NOT EXISTS (SELECT 1 FROM net_worth_snapshots n WHERE n.user_id = e.user_id AND n.net_worth >= 100000));

DELETE FROM timeline_events e
USING dup_skip_balance_repair_milestones m
WHERE e.id = m.id;

INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata)
SELECT r.user_id,
       'DUPLICATE_SKIP_BALANCE_REPAIR',
       'Account',
       r.account_id,
       jsonb_build_object(
           'migration', 'V357',
           'statementImportId', r.import_id,
           'previousAnchorId', r.anchor_id,
           'balanceMovedBy', r.correction,
           'snapshotsCorrected', (SELECT COUNT(*) FROM dup_skip_balance_repair_snapshots s WHERE s.account_id = r.account_id),
           'milestonesRemoved', (SELECT COUNT(*) FROM dup_skip_balance_repair_milestones m WHERE m.account_id = r.account_id)
       )
FROM dup_skip_balance_repair r;

DROP TABLE dup_skip_balance_repair_milestones;
DROP TABLE dup_skip_balance_repair_snapshots;
DROP TABLE dup_skip_balance_repair;
