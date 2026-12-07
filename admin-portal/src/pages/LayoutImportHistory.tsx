import { useQuery } from '@tanstack/react-query';
import { adminLayoutsApi } from '../api/endpoints';
import { EntityDrawer } from '../components/EntityDrawer';
import { formatIst } from '../lib/istTime';
import { importDuration } from '../lib/importDuration';
import type { LayoutTimelinePoint } from '../types';

/** What one list has that the other does not, both sorted as the server sends them. */
function difference(now: string[], before: string[]): { started: string[]; stopped: string[] } {
  return {
    started: now.filter((c) => !before.includes(c)),
    stopped: before.filter((c) => !now.includes(c)),
  };
}

/** Long upper-case names have no spaces to break at; they wrap anywhere rather than widen the drawer. */
const NAMES = 'font-mono text-[11px] [overflow-wrap:anywhere]';

function Names({ label, names, tone }: { label: string; names: string[]; tone: string }) {
  if (names.length === 0) return null;
  return (
    <p className="text-xs">
      <span className="text-muted">{label} </span>
      <span className={`${NAMES} ${tone}`}>{names.join(', ')}</span>
    </p>
  );
}

function ImportEntry({ point, previous }: { point: LayoutTimelinePoint; previous: LayoutTimelinePoint | null }) {
  const capabilities = previous ? difference(point.capabilities, previous.capabilities) : null;
  const headers = previous ? difference(point.unknownHeaders, previous.unknownHeaders) : null;
  return (
    <li className="border border-border rounded-lg p-3 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-ink">{formatIst(point.importedAt)}</p>
        {/* Not "first import": a deleted statement takes its import off this list, so the oldest
            one shown may not be the layout's first. */}
        {previous === null ? (
          <span className="text-[11px] text-muted">Oldest kept</span>
        ) : point.changedFromPrevious ? (
          <span className="text-[11px] font-medium text-warning">Changed</span>
        ) : (
          <span className="text-[11px] text-muted">Same as before</span>
        )}
      </div>
      <p className="text-xs text-muted">
        {point.rowsImported} imported · {point.rowsSkipped} left out at review · {importDuration(point.durationMs)}
      </p>
      {capabilities && (
        <>
          <Names label="Started:" names={capabilities.started} tone="text-warning" />
          <Names label="Stopped:" names={capabilities.stopped} tone="text-ink" />
        </>
      )}
      {headers && (
        <>
          <Names label="New unknown headers:" names={headers.started} tone="text-warning" />
          <Names label="Unknown headers gone:" names={headers.stopped} tone="text-ink" />
        </>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted">
          All capabilities ({point.capabilities.length})
          {point.unknownHeaders.length > 0 && ` and unknown headers (${point.unknownHeaders.length})`}
        </summary>
        <div className="mt-1 space-y-1">
          {point.capabilities.length === 0
            ? <p className="text-muted">None recorded.</p>
            : <p className={`${NAMES} text-ink`}>{point.capabilities.join(', ')}</p>}
          {point.unknownHeaders.length > 0 && (
            <p className="text-ink">
              <span className="text-muted">Unknown headers: </span>
              {point.unknownHeaders.join(', ')}
            </p>
          )}
        </div>
      </details>
    </li>
  );
}

function History({ fingerprint }: { fingerprint: string }) {
  const q = useQuery({
    queryKey: ['layout-timeline', fingerprint],
    queryFn: () => adminLayoutsApi.timeline(fingerprint),
  });
  if (q.isLoading) return <p className="text-sm text-muted">Loading…</p>;
  if (!q.data) return <p role="alert" className="text-sm text-danger">Couldn't load this layout's imports.</p>;
  const points = q.data;
  if (points.length === 0) {
    return (
      <p className="text-sm text-muted">
        No import of this layout remains. Its statements have been deleted, so there is no history to show.
      </p>
    );
  }
  const changes = points.filter((p) => p.changedFromPrevious).length;
  // The server sends oldest first, which is what "changed" is measured against; newest is shown on
  // top because the latest import is the one the Drifting tab is about.
  const newestFirst = points.map((point, i) => ({ point, previous: i > 0 ? points[i - 1] : null })).reverse();
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {points.length === 1 ? '1 import.' : `${points.length} imports, newest first.`}{' '}
        {points.length > 1 && (changes === 0
          ? 'Every import had the same capabilities and unknown headers as the one before it.'
          : `${changes === 1 ? '1 import differs' : `${changes} imports differ`} from the one before it.`)}
        {' '}Only imports whose statements are still kept are listed, and each is compared with the one
        listed before it. A difference says the document changed, not that it was read wrongly. Rows left out at review
        were read but not imported: unticked, skipped as a possible duplicate, or outside the latest month
        when only that month was imported.
      </p>
      <ol className="space-y-2">
        {newestFirst.map(({ point, previous }, i) => (
          <ImportEntry key={`${point.importedAt}-${i}`} point={point} previous={previous} />
        ))}
      </ol>
    </div>
  );
}

/** One layout's imports, from the timeline endpoint no page read before: what each import
 *  recognised, how many rows it brought in or left out, and where it differed from the one before. */
export function LayoutImportHistory({ fingerprint, onClose }: { fingerprint: string | null; onClose: () => void }) {
  return (
    <EntityDrawer
      open={fingerprint !== null}
      onClose={onClose}
      title={fingerprint ?? ''}
      subtitle="Import history"
      tabs={[{ id: 'history', label: 'Imports', content: fingerprint && <History fingerprint={fingerprint} /> }]}
    />
  );
}
