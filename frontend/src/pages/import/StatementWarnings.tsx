import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { statementImportsApi } from '../../api/endpoints';
import { GlassPanel } from '../../components/GlassPanel';
import { ConfirmDialog } from '../../design-system';
import type { ImportSummary, SupersedeResult } from '../../types';
import { refreshAfterImport } from './refreshAfterImport';

/**
 * A statement's warnings, such as a gap before it or a period already added, and, when its period is
 * exactly that of a statement already here, the offer to replace that one. Each account of a file has
 * its own, with its own answer.
 */
export function StatementWarnings({ summary, name }: { summary: ImportSummary; /** The account, where a file holds several. */ name?: string }) {
  const queryClient = useQueryClient();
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
      refreshAfterImport(queryClient);
      setSupersedeStatus('idle');
    } catch (e: any) {
      setSupersedeStatus('error');
      setSupersedeError(e.response?.data?.message ?? "We couldn't replace the existing statement. Please try again.");
    }
  }

  if (summary.warnings.length === 0) return null;

  return (
    <>
      <GlassPanel aria-label={name ? `Look at this, ${name}` : 'Look at this'}>
        {name && <h3 className="mb-1 text-sm font-semibold text-ink">{name}</h3>}
        {summary.warnings.map((w, i) => (
          <p key={i} className="text-sm text-ink flex items-start gap-2">
            <AlertTriangle size={13} className="text-warning flex-shrink-0 mt-0.5" /> {w}
          </p>
        ))}
        {summary.duplicateOfStatementId && !supersedeResult && (
          <button
            type="button"
            onClick={() => setConfirmingSupersede(true)}
            disabled={supersedeStatus === 'loading'}
            className="dash-link tap disabled:opacity-50"
          >
            {supersedeStatus === 'loading' ? 'Replacing…' : 'Import this one as a replacement?'}
          </button>
        )}
        {supersedeError && (
          <p className="text-sm text-danger mt-2">{supersedeError}</p>
        )}
        {supersedeResult && (
          <p className="text-sm text-ink mt-2 flex items-start gap-2">
            <CheckCircle2 size={13} className="text-success flex-shrink-0 mt-0.5" />
            <span>
              The existing statement has been replaced.
              {supersedeResult.warning && ` ${supersedeResult.warning}`}
            </span>
          </p>
        )}
      </GlassPanel>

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
