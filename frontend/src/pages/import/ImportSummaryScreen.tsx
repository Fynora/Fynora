import { useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { BankLogo } from '../../components/BankLogo';
import { MaskedAccountNumber } from '../../components/MaskedAccountNumber';
import { Button } from '../../design-system';
import { QuickSortCta } from '../../components/QuickSortCta';
import { ImportMoneyInCard } from '../../components/inflow/ImportMoneyInCard';
import { AiSortCard } from '../../components/AiSortCard';
import { InviteFriendCard } from '../../components/InviteFriendCard';
import type { ImportSummary } from '../../types';
import { formatDate } from '../../utils/date';
import { StatementWarnings } from './StatementWarnings';
import { fmt, productLabel } from './importText';

/**
 * "1 Savings Account, 1 Fixed Deposit" rather than a bare list of account names.
 *
 * A combined statement used to report "3 accounts created", which was both less informative and
 * wrong -- two of those three were deposits, which are not accounts. Falls back to the account
 * names when the server hasn't sent product counts (an older response), so the summary never goes
 * blank on a shape it doesn't recognise.
 */
function formatProductsCreated(summary: { accountsCreated: string[]; productsCreated?: Record<string, number> }): string {
  const counts = Object.entries(summary.productsCreated ?? {});
  if (counts.length === 0) return summary.accountsCreated.join(', ');
  return counts.map(([product, n]) => `${n} ${productLabel(product)}${n > 1 ? 's' : ''}`).join(', ');
}

export function ImportSummaryScreen({
  summary,
  onDone,
  onImportAnother,
}: {
  summary: ImportSummary;
  onDone: () => void;
  onImportAnother: () => void;
}) {
  const categoryEntries = Object.entries(summary.categoriesAssigned).sort((a, b) => b[1] - a[1]);
  // The categories below are as the import filed them; AI sorting on this screen files some after.
  const [aiSorted, setAiSorted] = useState(0);
  const account = summary.account;
  const periodStart = summary.statementPeriodStart ? formatDate(summary.statementPeriodStart) : null;
  const periodEnd = summary.statementPeriodEnd ? formatDate(summary.statementPeriodEnd) : null;
  const durationLabel = summary.importDurationMs < 1000 ? `${summary.importDurationMs} ms` : `${(summary.importDurationMs / 1000).toFixed(1)} s`;

  return (
    <div className="bg-card rounded-xl2 shadow-card border border-border p-6 max-w-xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-full bg-success-bg flex items-center justify-center flex-shrink-0">
          <CheckCircle2 size={20} className="text-success" />
        </div>
        <div>
          <h2 className="font-semibold text-ink">Import complete</h2>
          <p className="text-xs text-muted">Your imported transactions now show in Dashboard, Accounts and Transactions.</p>
        </div>
      </div>

      {/* Professional import summary (PRD's "Import Experience") -- everything about which
          account this went into, at a glance, without a second trip to the Accounts page. */}
      {account && (
        <div className="bg-bg border border-border rounded-xl p-4 mb-5">
          <div className="flex items-center gap-3 mb-3">
            <BankLogo bank={account.bank} size={36} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{account.bank.officialName ?? account.name}</p>
              <p className="text-xs text-muted truncate">
                {account.name}
                {account.accountHolderName ? ` • ${account.accountHolderName}` : ''}
                {/* Was a hard-coded "•••• ••••" with no way to see the number at all -- the exact
                    opposite failure to the detected-account field above, on the same page. */}
                {account.accountNumberMasked && (
                  <>
                    {' • '}
                    <MaskedAccountNumber value={account.accountNumberMasked} />
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {(periodStart || periodEnd) && (
              <p className="text-muted">Statement period: <span className="text-ink font-medium">{periodStart ?? '—'} – {periodEnd ?? '—'}</span></p>
            )}
            {summary.statementOpeningBalance !== null && (
              <p className="text-muted">Opening balance: <span className="text-ink font-medium">{fmt(summary.statementOpeningBalance)}</span></p>
            )}
            {summary.statementClosingBalance !== null && (
              <p className="text-muted">Closing balance: <span className="text-ink font-medium">{fmt(summary.statementClosingBalance)}</span></p>
            )}
            <p className="text-muted">Total credits: <span className="text-success font-medium">{fmt(summary.totalCredits)}</span></p>
            <p className="text-muted">Total debits: <span className="text-danger font-medium">{fmt(summary.totalDebits)}</span></p>
            <p className="text-muted flex items-center gap-1"><Clock size={11} /> {durationLabel} • {summary.source} import</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 mb-5">
        <SummaryStat label="Transactions imported" value={summary.imported} />
        <SummaryStat label="Skipped" value={summary.skipped} />
        <SummaryStat label="Duplicates detected" value={summary.duplicatesDetected} />
        <SummaryStat label="Transfers identified" value={summary.transfersIdentified} />
        <SummaryStat label="New merchants learned" value={summary.newMerchantsLearned} />
        <SummaryStat label="Accounts created" value={summary.accountsCreated.length} />
      </div>

      {summary.accountsCreated.length > 0 && (
        <p className="text-xs text-muted mb-3">
          Created: <span className="text-ink font-medium">{formatProductsCreated(summary)}</span>
        </p>
      )}

      {categoryEntries.length > 0 && (
        <div className="mb-4">
          <p className="text-xs uppercase text-muted mb-2">Categories assigned</p>
          <div className="space-y-1">
            {categoryEntries.map(([name, count]) => (
              <div key={name} className="flex justify-between text-sm">
                <span className="text-ink">{name}</span>
                <span className="text-muted">{count}</span>
              </div>
            ))}
          </div>
          {aiSorted > 0 && (
            <p className="text-xs text-muted mt-2" data-testid="ai-sorted-since">
              AI has since sorted {aiSorted} of these. Check them in Quick sort.
            </p>
          )}
        </div>
      )}

      <StatementWarnings summary={summary} />

      {/* Above Quick sort: these answers change the headline Income figure. */}
      <ImportMoneyInCard statementImportIds={summary.statementImportId ? [summary.statementImportId] : []} />

      {/* AI sorting for the shop payments this import left unsorted; the server decides who sees it. */}
      <AiSortCard statementImportIds={summary.statementImportId ? [summary.statementImportId] : []}
        onSorted={setAiSorted} />

      {/* Shown once per person, on an import that saved rows; the server decides (InvitePromptService).
          Not under warnings (rows left out, a missing period): "Fynora sorted your statement" would
          clash with them, and the one showing waits for a clean import instead (Sid, 2026-11-13). */}
      {summary.warnings.length === 0 && (
        <InviteFriendCard statementImportIds={summary.statementImportId ? [summary.statementImportId] : []} />
      )}

      <div className="flex flex-wrap gap-3">
        <QuickSortCta />
        <Button variant="secondary" onClick={onDone}>Go to Dashboard</Button>
        <Button variant="secondary" onClick={onImportAnother}>Import another statement</Button>
      </div>
    </div>
  );
}

// Multi-account counterpart to ImportSummaryScreen -- one compact card per account confirmed
// together from a single multi-section PDF upload (see confirmMultiImport), plus one shared
// footer instead of duplicating the full single-account summary layout N times.
export function MultiImportSummaryScreen({
  summaries,
  onDone,
  onImportAnother,
}: {
  summaries: ImportSummary[];
  onDone: () => void;
  onImportAnother: () => void;
}) {
  const totalImported = summaries.reduce((sum, s) => sum + s.imported, 0);
  const totalSkipped = summaries.reduce((sum, s) => sum + s.skipped, 0);
  const accountsCreated = summaries.flatMap((s) => s.accountsCreated);

  return (
    <div className="bg-card rounded-xl2 shadow-card border border-border p-6 max-w-xl">
      <div className="flex items-center gap-3 mb-5">
        <div className="w-10 h-10 rounded-full bg-success-bg flex items-center justify-center flex-shrink-0">
          <CheckCircle2 size={20} className="text-success" />
        </div>
        <div>
          <h2 className="font-semibold text-ink">Import complete — {summaries.length} accounts</h2>
          <p className="text-xs text-muted">Your imported transactions now show in Dashboard, Accounts and Transactions.</p>
        </div>
      </div>

      <div className="space-y-3 mb-5">
        {summaries.map((summary, i) => {
          const account = summary.account;
          return (
            <div key={i} data-testid={`summary-account-${i}`} className="bg-bg border border-border rounded-xl p-4">
              {account && (
                <div className="flex items-center gap-3 mb-3">
                  <BankLogo bank={account.bank} size={32} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">{account.bank.officialName ?? account.name}</p>
                    <p className="text-xs text-muted truncate">
                      {account.name}
                      {account.accountHolderName ? ` • ${account.accountHolderName}` : ''}
                    </p>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2 text-xs mb-3">
                <p className="text-muted">Imported: <span className="text-ink font-medium">{summary.imported}</span></p>
                <p className="text-muted">Skipped: <span className="text-ink font-medium">{summary.skipped}</span></p>
                {summary.statementClosingBalance !== null && (
                  <p className="text-muted">Closing balance: <span className="text-ink font-medium">{fmt(summary.statementClosingBalance)}</span></p>
                )}
                <p className="text-muted">Total credits: <span className="text-success font-medium">{fmt(summary.totalCredits)}</span></p>
                <p className="text-muted">Total debits: <span className="text-danger font-medium">{fmt(summary.totalDebits)}</span></p>
              </div>
              {/* Each account's own ImportSummary carries its own warnings and, as of Phase 4, its
                  own duplicateOfStatementId -- a composite statement's savings section can
                  duplicate an existing period while its credit-card section does not, so this has
                  to render (and offer to supersede) per account, not once for the whole file. */}
              <StatementWarnings summary={summary} />
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3 mb-5">
        <SummaryStat label="Total transactions imported" value={totalImported} />
        <SummaryStat label="Total skipped" value={totalSkipped} />
      </div>

      {accountsCreated.length > 0 && (
        <p className="text-xs text-muted mb-5">
          Created: <span className="text-ink font-medium">{accountsCreated.join(', ')}</span>
        </p>
      )}

      <ImportMoneyInCard statementImportIds={summaries.map((s) => s.statementImportId).filter(Boolean)} />
      <AiSortCard statementImportIds={summaries.map((s) => s.statementImportId).filter(Boolean)} />

      {/* Not when any account's summary has warnings -- see ImportSummaryScreen. */}
      {summaries.every((s) => s.warnings.length === 0) && (
        <InviteFriendCard statementImportIds={summaries.map((s) => s.statementImportId).filter(Boolean)} />
      )}

      <div className="flex flex-wrap gap-3">
        <QuickSortCta />
        <Button variant="secondary" onClick={onDone}>Go to Dashboard</Button>
        <Button variant="secondary" onClick={onImportAnother}>Import another statement</Button>
      </div>
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-bg rounded-lg p-3">
      <p className="text-lg font-bold text-ink">{value}</p>
      <p className="text-2xs text-muted">{label}</p>
    </div>
  );
}
