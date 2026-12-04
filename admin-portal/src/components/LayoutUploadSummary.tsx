import type { LayoutUploadSummary } from '../types';
import { describeClient } from '../lib/clientLabel';

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "47 s", "12 min", "5 h", "3 days": how long the uploads went on, to the nearest whole unit. */
export function spanWords(fromIso: string | null, toIso: string | null): string | null {
  if (!fromIso || !toIso) return null;
  const seconds = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 1000));
  if (Number.isNaN(seconds)) return null;
  if (seconds < 90) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return plural(Math.round(hours / 24), 'day');
}

/** What the summary says, as lines and flags, so the words can be tested apart from the markup. */
export function uploadSummaryWords(s: LayoutUploadSummary): {
  headline: string; who: string | null; failed: string | null; flags: string[]; offer: string | null;
} {
  if (s.uploads === 0) {
    return { headline: 'No customer uploads recorded since flagged', who: null, failed: null, flags: [], offer: null };
  }
  const span = s.uploads > 1 ? spanWords(s.firstUpload, s.lastUpload) : null;
  const headline = `${plural(s.uploads, 'upload')} since flagged${span ? `, over ${span}` : ''}`;

  const who = [
    plural(s.customers, 'customer'),
    plural(s.files, 'file'),
    s.fromDeletedAccounts > 0 ? `${s.fromDeletedAccounts} from deleted accounts` : null,
  ].filter(Boolean).join(' · ');

  const failed = s.failed > 0 ? `${s.failed} of ${s.uploads} failed to read` : null;

  const flags: string[] = [];
  if (s.newAccounts > 0) {
    flags.push(s.customers === 1 ? 'New account' : `${plural(s.newAccounts, 'new account')}`);
  }
  if (s.customers === 1) {
    flags.push(s.importedSince > 0 ? 'Imported since' : 'Nothing imported since');
  } else if (s.customers > 1) {
    flags.push(`${s.importedSince} of ${s.customers} imported since`);
  }

  let offer: string | null = null;
  if (s.offersMade > 0) {
    const builds = s.offerClients.map((c) => describeClient(c)).filter(Boolean).join(', ');
    offer = `Send-to-team offer: made ${s.offersMade}, taken ${s.offersTaken}${builds ? ` · ${builds}` : ''}`;
  }
  return { headline, who, failed, flags, offer };
}

/**
 * Who has run into a flagged layout since its flag, on its review-queue row: whether it is one
 * customer retrying one file or many customers on a changed layout. Counts and flags only.
 */
export function LayoutUploadSummaryNote({ summary }: { summary: LayoutUploadSummary }) {
  const w = uploadSummaryWords(summary);
  // A flag that needs attention: a customer still stuck (nothing imported), not merely informative.
  const stuck = (flag: string) => flag === 'Nothing imported since' || flag.startsWith('0 of ');
  return (
    <div className="mt-2 min-w-[180px] max-w-[260px] space-y-1 text-xs" aria-label="Uploads since flagged">
      <p className="text-ink">{w.headline}</p>
      {w.who && <p className="text-muted">{w.who}</p>}
      {w.failed && <p className="text-muted">{w.failed}</p>}
      {w.flags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {w.flags.map((flag) => (
            <span key={flag} className={`text-[11px] px-1.5 py-0.5 rounded ${
              stuck(flag) ? 'bg-warning-bg text-warning' : 'bg-bg text-ink border border-border'}`}>
              {flag}
            </span>
          ))}
        </div>
      )}
      {w.offer && <p className="text-muted">{w.offer}</p>}
    </div>
  );
}
