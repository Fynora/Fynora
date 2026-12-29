import { ChevronDown } from 'lucide-react';
import { BankLogo } from '../../components/BankLogo';
import { MaskedAccountNumber } from '../../components/MaskedAccountNumber';
import { spanText } from '../../lib/statementTimeline';
import type { ImportSummary } from '../../types';
import { exact, productLabel } from './importText';

/** "1 Savings Account, 1 Fixed Deposit": a deposit is not an account. Names alone when the server sent no counts. */
function created({ accountsCreated, productsCreated }: ImportSummary): string {
  const counts = Object.entries(productsCreated ?? {});
  if (counts.length === 0) return accountsCreated.join(', ');
  return counts.map(([product, n]) => `${n} ${productLabel(product)}${n > 1 ? 's' : ''}`).join(', ');
}

function Fact({ label, value, className = 'text-ink' }: { label: string; value: string | number; className?: string }) {
  return (
    <div className="flex justify-between gap-3 border-t border-ink/10 py-2">
      <dt className="text-muted">{label}</dt><dd className={`font-medium tabular-nums ${className}`}>{value}</dd>
    </div>
  );
}

function OneAccount({ summary: s, several }: { summary: ImportSummary; several: boolean }) {
  const { account } = s;
  const categories = Object.entries(s.categoriesAssigned).sort((a, b) => b[1] - a[1]);
  return (
    <div data-testid="added-account" className="import-added mt-4">
      {account && (
        <div className="flex items-center gap-3 pb-3">
          <BankLogo bank={account.bank} size={34} />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{account.name}</h3>
            <p className="text-[13px] text-muted">
              {[account.bank.officialName, account.accountHolderName].filter(Boolean).join(', ')}{' '}
              {account.accountNumberMasked && <MaskedAccountNumber value={account.accountNumberMasked} />}
            </p>
          </div>
        </div>
      )}
      <dl className="grid gap-x-8 text-sm sm:grid-cols-2">
        {several && <Fact label="Payments added" value={s.imported} />}
        {several && <Fact label="Left out" value={s.skipped} />}
        {s.statementPeriodStart && s.statementPeriodEnd && <Fact label="Dates" value={spanText(s.statementPeriodStart, s.statementPeriodEnd)} />}
        {s.statementOpeningBalance !== null && <Fact label="Opening balance" value={exact(s.statementOpeningBalance)} />}
        {s.statementClosingBalance !== null && <Fact label="Closing balance" value={exact(s.statementClosingBalance)} />}
        <Fact label="Money in" value={exact(s.totalCredits)} className="text-success" />
        <Fact label="Money out" value={exact(s.totalDebits)} className="text-danger" />
        <Fact label="Possible duplicates found" value={s.duplicatesDetected} />
        <Fact label="Transfers found" value={s.transfersIdentified} />
        <Fact label="New shops" value={s.newMerchantsLearned} />
        {s.accountsCreated.length > 0 && <Fact label="Created" value={created(s)} />}
      </dl>
      {categories.length > 0 && (
        <>
          <h4 className="mt-4 text-sm font-semibold text-ink">Categories</h4>
          <dl className="mt-1 grid gap-x-8 text-sm sm:grid-cols-2">{categories.map(([name, n]) => <Fact key={name} label={name} value={n} />)}</dl>
        </>
      )}
    </div>
  );
}

/** "What was added": the details of a finished import, closed until asked for. One part for each account. */
export function WhatWasAdded({ summaries, aiSorted }: { summaries: ImportSummary[]; aiSorted: number }) {
  return (
    <details className="glass-panel import-added">
      <summary>What was added<ChevronDown size={18} aria-hidden="true" className="flex-shrink-0 text-muted" /></summary>
      {summaries.map((s, i) => <OneAccount key={s.statementImportId || i} summary={s} several={summaries.length > 1} />)}
      {aiSorted > 0 && (
        <p className="mt-3 text-[13px] text-muted" data-testid="ai-sorted-since">AI has since sorted {aiSorted} of these. Check them in Quick sort.</p>
      )}
    </details>
  );
}
