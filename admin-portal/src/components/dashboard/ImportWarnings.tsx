import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { adminImportHealthApi, adminLayoutsApi } from '../../api/endpoints';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { istStartOfDayIso } from '../../lib/istTime';
import { describeFailure } from '../../pages/layoutStudioTerms';

const TOP_REASONS = 3;

/**
 * Admin home "Imports and system" warnings (admin home redesign PR 2): this week's top import
 * failure reasons, and whether a bank changed its statement format. Both measure the statement
 * reader, so they count every import, staff ones included -- a staff test import that fails shows a
 * real reader bug. Counts, failure codes and banks only; no customer or file is named. Shown only
 * with PLATFORM_DIAGNOSTICS_VIEW, the permission all three endpoints need.
 */
export function ImportWarnings() {
  const { hasPermission } = useAdminAuth();
  const canSee = hasPermission('PLATFORM_DIAGNOSTICS_VIEW');
  // "This week" is the last 7 days including today, in India time. Fixed for the page's life so
  // the query key does not change on every render.
  const since = istStartOfDayIso(6);
  const failures = useQuery({
    queryKey: ['home-import-failures', since],
    queryFn: () => adminImportHealthApi.failures(since),
    enabled: canSee,
  });
  const drifting = useQuery({
    queryKey: ['home-layouts-drifting'],
    queryFn: () => adminLayoutsApi.drifting(),
    enabled: canSee,
  });
  const unknownHeaders = useQuery({
    queryKey: ['home-layouts-unknown-headers'],
    queryFn: () => adminLayoutsApi.unknownHeaders(),
    enabled: canSee,
  });
  if (!canSee) return null;

  const driftCount = drifting.data?.length ?? 0;
  // A header in more than one layout is a gap in the reader's hint lists, not one bank's quirk.
  const spreadHeaders = unknownHeaders.data?.filter((h) => h.layoutCount > 1).length ?? 0;
  const layoutsFailed = (drifting.isError && !drifting.data) || (unknownHeaders.isError && !unknownHeaders.data);

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-semibold text-muted uppercase tracking-wide">Import failures this week</h3>
          <Link to="/import-health" className="text-xs text-primary font-medium">Import Health →</Link>
        </div>
        <div className="bg-card border border-border rounded-xl2 shadow-card divide-y divide-border">
          {failures.isError && !failures.data && (
            <p className="text-sm text-muted px-4 py-3">Couldn't load import failure reasons.</p>
          )}
          {failures.data && failures.data.length === 0 && (
            <p className="text-sm text-muted px-4 py-3">No failed imports this week.</p>
          )}
          {failures.data?.slice(0, TOP_REASONS).map((f) => (
            <div key={`${f.failureCode}-${f.bank}`} className="flex items-center gap-3 px-4 py-3">
              <span className="text-sm text-ink flex-1 truncate" title={describeFailure(f.failureCode).meaning}>
                {describeFailure(f.failureCode).label}
              </span>
              <span className="text-xs text-muted">{f.bank ?? 'Unknown bank'}</span>
              <span className="text-sm font-mono font-semibold text-ink">{f.count}</span>
            </div>
          ))}
        </div>
      </div>
      {layoutsFailed && <p className="text-sm text-muted">Couldn't load layout changes.</p>}
      {!layoutsFailed && (driftCount > 0 || spreadHeaders > 0) && (
        <div className="flex items-center justify-between gap-3 bg-warning-bg rounded-lg px-3.5 py-2.5">
          <p className="text-sm text-warning">
            {`${driftCount} ${driftCount === 1 ? 'layout' : 'layouts'} drifting · ${spreadHeaders} unknown ${spreadHeaders === 1 ? 'header' : 'headers'} in several layouts`}
          </p>
          <Link to={driftCount > 0 ? '/layout-intelligence?tab=drifting' : '/layout-intelligence?tab=headers'} className="text-xs text-warning font-medium underline underline-offset-2 flex-shrink-0">
            Layout Intelligence →
          </Link>
        </div>
      )}
    </div>
  );
}
