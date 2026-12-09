-- Security review FYN-21.
--
-- Deleting an account makes the users row anonymous (status DELETED); it does not delete the row.
-- Two tables were written on the understanding that the database would clear them when the user
-- row went, so the purge had no line for them and they kept a deleted customer's rows:
--
--   v118_dropped_budgets   the monthly limits V118 dropped, with the customer's id beside each
--   custom_push_daily_cap  which days a customer was sent a campaign push (no foreign key at all)
--
-- The purge clears both from this release on (AccountPurgeLooseTables). This removes what earlier
-- deletions left behind. Only accounts whose deletion has finished are touched: an account still
-- at PENDING_DELETION is purged by the sweep, which now clears these tables itself.
--
-- Safe to run again: a second run finds nothing.

DELETE FROM v118_dropped_budgets d
 USING users u
 WHERE u.id = d.user_id
   AND u.status = 'DELETED';

DELETE FROM custom_push_daily_cap c
 USING users u
 WHERE u.id = c.user_id
   AND u.status = 'DELETED';
