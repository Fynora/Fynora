import { useState } from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { statementImportsApi } from '../../api/endpoints';
import { ConfirmDialog } from '../../design-system';
import type { ImportSummary, SupersedeResult } from '../../types';

// A statement's warnings (Phase 2's gap/duplicate-period notices) plus, when this confirm's own
// period exactly duplicated an existing statement (summary.duplicateOfStatementId), the Phase 4
// (§0.3/§0.23) "Import this one as a replacement?" action that supersedes it. Shared between
// ImportSummaryScreen and each per-account card in MultiImportSummaryScreen -- each `summary` is
// its own independent ImportSummary (one per confirmed section), so one instance of this per
// summary, with its own local state, is exactly right: nothing here needs to be shared or merged
// across accounts.
export function StatementWarnings({ summary }: { summary: ImportSummary }) {
  const [confirmingSupersede, setConfirmingSupersede] = useState(false);
  const [supersedeStatus, setSupersedeStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [supersedeResult, setSupersedeResult] = useState<SupersedeResult | null>(null);
  const [supersedeError, setSupersedeError] = useState<string | null>(null);

  async function confirmSupersede() {
    if (!summary.duplicateOfStatementId) return;
    setConfirmingSupersede(false);
    setSupersedeStatus('loading');
    setSupersedeError(null);
    try {
      const result = await statementImportsApi.supersede(summary.duplicateOfStatementId, summary.statementImportId);
      setSupersedeResult(result);
      setSupersedeStatus('idle');
    } catch (e: any) {
      setSupersedeStatus('error');
      setSupersedeError(e.response?.data?.message ?? "We couldn't replace the existing statement. Please try again.");
    }
  }

  if (summary.warnings.length === 0) return null;

  return (
    <>
      <div className="bg-warning-bg border border-warning rounded-lg p-3 mb-4">
        {summary.warnings.map((w, i) => (
          <p key={i} className="text-xs text-ink flex items-start gap-2">
            <AlertTriangle size={13} className="text-warning flex-shrink-0 mt-0.5" /> {w}
          </p>
        ))}
        {summary.duplicateOfStatementId && !supersedeResult && (
          <button
            onClick={() => setConfirmingSupersede(true)}
            disabled={supersedeStatus === 'loading'}
            className="mt-2 text-xs font-semibold text-warning underline disabled:opacity-50"
          >
            {supersedeStatus === 'loading' ? 'Replacing…' : 'Import this one as a replacement?'}
          </button>
        )}
        {supersedeError && (
          <p className="text-xs text-danger mt-2">{supersedeError}</p>
        )}
        {supersedeResult && (
          <p className="text-xs text-ink mt-2 flex items-start gap-2">
            <CheckCircle2 size={13} className="text-success flex-shrink-0 mt-0.5" />
            <span>
              The existing statement has been replaced.
              {supersedeResult.warning && ` ${supersedeResult.warning}`}
            </span>
          </p>
        )}
      </div>

      {confirmingSupersede && (
        <ConfirmDialog
          title="Import this one as a replacement?"
          message="The existing statement for this period will stop counting toward your balance, coverage, and insights. It stays in your Statement History; nothing is deleted."
          confirmLabel="Replace"
          onConfirm={confirmSupersede}
          onCancel={() => setConfirmingSupersede(false)}
        />
      )}
    </>
  );
}
