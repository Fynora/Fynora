import { AlertTriangle } from 'lucide-react';
import type { UnparseableRow } from '../../types';

// "Never lose information" (see the engineering principles doc): rows the backend saw but could
// not parse into a transaction. Never confirmable -- purely so the user can see what was skipped
// instead of a row silently vanishing from the count.
//
// Deliberately just a count, not the raw per-row reason/field dump this used to show (e.g. "Date
// value 'DISCLAIMER' didn't match any known date format" plus the raw extracted cell text) --
// that level of parser-internals detail is diagnostic information for support/engineering to
// debug an extraction gap, not something a person importing their own bank statement needs to
// see or can act on. The raw detail isn't persisted anywhere yet (see Sprint tracking for the
// admin-portal viewer this could feed later); today it's simply not surfaced to the end user.
export function UnparseableRowsPanel({ rows }: { rows: UnparseableRow[] }) {
  if (rows.length === 0) return null;

  return (
    <div className="bg-warning-bg border border-warning rounded-lg p-3 mb-4 text-xs font-semibold text-ink flex items-center gap-2">
      <AlertTriangle size={13} className="text-warning flex-shrink-0" />
      {rows.length} line{rows.length === 1 ? " wasn't" : "s weren't"} recognized as {rows.length === 1 ? 'a transaction' : 'transactions'} and won&apos;t be imported. They may be notes or balance summaries from the statement.
    </div>
  );
}
