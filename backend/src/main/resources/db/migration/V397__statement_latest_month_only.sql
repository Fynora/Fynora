-- Whether a statement was imported as only its latest month: the Free plan's "import only the latest
-- month" (Sid, 2026-11-17). Re-import and statement refresh re-read the whole stored file, so without
-- this a Free customer could turn one month into the whole statement (found 2026-12-27). Until now only
-- the upload record said so (statement_analysis_sessions.latest_month_imported_at, V328), and nothing
-- there names the statement it became.
ALTER TABLE statement_imports ADD COLUMN latest_month_only BOOLEAN NOT NULL DEFAULT FALSE;

-- Statements already imported that way, matched to their upload record: the same person and file, a
-- period of exactly one calendar month (what such an import records), imported in the minutes before
-- the upload record was stamped (it is stamped right after the import commits). One that has since
-- gained another month's transactions is left unmarked, so nothing changes for it. Only this new column
-- is written: no transaction, balance or period changes.
UPDATE statement_imports si
SET latest_month_only = TRUE
FROM statement_analysis_sessions s
WHERE s.latest_month_imported_at IS NOT NULL
  AND s.user_id = si.user_id
  AND s.content_hash = si.content_hash
  AND si.deleted_at IS NULL
  AND si.imported_at <= s.latest_month_imported_at
  AND si.imported_at > s.latest_month_imported_at - INTERVAL '10 minutes'
  AND si.statement_period_start = date_trunc('month', si.statement_period_start)::date
  AND si.statement_period_end = (si.statement_period_start + INTERVAL '1 month' - INTERVAL '1 day')::date
  AND NOT EXISTS (
      SELECT 1 FROM transactions t
      WHERE t.statement_import_id = si.id
        AND t.deleted_at IS NULL
        AND (t.txn_date < si.statement_period_start OR t.txn_date > si.statement_period_end));
