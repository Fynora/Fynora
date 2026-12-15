import { useEffect, useState } from 'react';
import { analyticsApi, type ImportStatistics, type SignInMethod } from '../../api/endpoints';
import { ExportDataModal } from '../../components/ExportDataModal';
import { formatDayMonthYear, MetricTile } from '../../components/AccountUI';
import { Button } from '../../design-system/Button';
import { FinoraCard } from '../../design-system/FinoraCard';
import { SectionHeader } from '../../design-system/SectionHeader';
import { SavedStatementPasswordsSection } from './SavedStatementPasswordsSection';
import { AiFeaturesSection } from './AiFeaturesSection';

export function DataPane({
  loading, loadError, signInMethod,
}: {
  loading: boolean; loadError: boolean; signInMethod: SignInMethod;
}) {
  const [importStats, setImportStats] = useState<ImportStatistics | null>(null);
  const [importStatsFailed, setImportStatsFailed] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    // Best-effort -- shows "—" for any stat that doesn't load rather than blocking the rest of
    // the pane on it. "—" for a failed request is distinguished from "—" for a genuinely empty
    // account via importStatsFailed, which flags the difference below.
    analyticsApi.importStatistics().then(setImportStats).catch(() => setImportStatsFailed(true));
  }, []);

  return (
    <FinoraCard>
      <SectionHeader title="Data" />
      <p className="text-sm text-muted -mt-3 mb-5">Your imported statements and transaction history</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <MetricTile label="Statements Imported" value={importStats ? importStats.totalStatements.toLocaleString('en-IN') : '—'} />
        <MetricTile label="Transactions" value={importStats ? importStats.totalTransactionsImported.toLocaleString('en-IN') : '—'} />
        <MetricTile label="Rows Skipped" value={importStats ? importStats.totalTransactionsSkipped.toLocaleString('en-IN') : '—'} />
        <MetricTile label="Last Import" value={formatDayMonthYear(importStats?.lastImportedAt)} />
      </div>
      {importStatsFailed && (
        <p className="text-xs text-warning mt-3">
          Couldn't load these statistics just now — they're unavailable, not zero.
        </p>
      )}
      <div className="pt-4 mt-4 border-t border-border">
        <p className="text-ink font-medium text-sm">Export My Data</p>
        <p className="text-muted text-2xs mt-1 mb-3">
          Download a ZIP of your account data, including your original statement files, with a list of exactly what's included.
        </p>
        <Button
          variant="secondary"
          size="sm"
          disabled={loading || loadError}
          title={loadError ? "We couldn't load your account details. Please try again." : undefined}
          onClick={() => setExportOpen(true)}
        >
          Export My Data
        </Button>
      </div>

      <AiFeaturesSection />

      <SavedStatementPasswordsSection />

      {exportOpen && <ExportDataModal onClose={() => setExportOpen(false)} signInMethod={signInMethod} />}
    </FinoraCard>
  );
}
