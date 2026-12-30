import { useState } from 'react';
import { Download, Search } from 'lucide-react';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { fullName, matches, money, newestFirst, rowLabel, rowName, transactionCount } from '../../lib/statementRows';
import { spokenStatementTitle } from '../../lib/statementName';
import { spanText } from '../../lib/statementTimeline';
import type { AccountStatementGroup, StatementSummary } from '../../types';
import type { StatementDates } from './useStatementPage';

const FIRST = 4;
const DAY_MS = 86_400_000;

/** Mirrors the backend's 7 days (StatementImportService.DELETED_ACCOUNT_RETENTION); the backend is what removes it. */
function leavesIn(deletedAt: string | null): string {
  if (!deletedAt) return 'Deleted';
  const days = Math.max(0, Math.ceil((new Date(deletedAt).getTime() + 7 * DAY_MS - Date.now()) / DAY_MS));
  return days === 0 ? 'Deleted. Leaves this page today' : `Deleted. Leaves this page in ${days} day${days === 1 ? '' : 's'}`;
}

/** What the statement printed as its result: a card's total due, otherwise the closing balance. */
function result(s: StatementSummary): { label: string; amount: number } | null {
  if (s.totalAmountDue !== null) return { label: 'Total due', amount: s.totalAmountDue };
  if (s.closingBalance !== null) return { label: 'Closing balance', amount: s.closingBalance };
  return null;
}

/** Every account with its statements, a search over all of them, and each original one press away. */
export function StatementList({ groups, dates, chosenId, startAccount = '', onChoose, onDownload, downloadError }: {
  groups: AccountStatementGroup[]; dates: StatementDates; chosenId: string | null;
  /** The account to show first; the person can change it. */
  startAccount?: string;
  onChoose: (id: string) => void; onDownload: (s: StatementSummary) => void;
  downloadError: { statementId: string; message: string } | null;
}) {
  const [search, setSearch] = useState('');
  const [account, setAccount] = useState(startAccount);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const clear = () => { setSearch(''); setAccount(''); };

  const only = groups.some((g) => g.accountId === account) ? account : '';
  const found = (g: AccountStatementGroup, s: StatementSummary) => (!only || g.accountId === only) && matches(s, g, search, dates.get(s.id) ?? null);

  // A statement opened from the timeline, the address or the details shows its own row, whatever was searched for before.
  const [shown, setShown] = useState<string | null>(null);
  if (chosenId !== shown) {
    setShown(chosenId);
    const group = groups.find((g) => g.statements.some((s) => s.id === chosenId));
    const statement = group?.statements.find((s) => s.id === chosenId);
    if (group && statement && !found(group, statement)) clear();
  }

  const panels = groups.map((g) => ({ group: g, list: newestFirst(g.statements.filter((s) => found(g, s)), (s) => dates.get(s.id) ?? null) }))
    .filter((p) => p.list.length > 0);

  return (
    <div className="min-w-0">
      <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
        <label className="relative min-w-0 flex-1 basis-60 sm:max-w-[360px]">
          <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Month, bank or file name" aria-label="Search statements"
            className="cover-field w-full pl-10 pr-3"
          />
        </label>
        {groups.length > 1 && (
          <select value={only} onChange={(e) => setAccount(e.target.value)} aria-label="Account" className="cover-field min-w-0 flex-1 basis-40 px-3 sm:max-w-[220px]">
            <option value="">All accounts</option>
            {groups.map((g) => <option key={g.accountId} value={g.accountId}>{g.accountName}</option>)}
          </select>
        )}
      </div>

      {panels.length === 0 && (
        <GlassPanel className="py-10 text-center">
          <h2 className="font-display text-base font-semibold text-ink">{search.trim() ? `Nothing matches "${search.trim()}"` : 'No statements here'}</h2>
          <p className="mt-1.5 text-sm text-muted">Search looks at the month, bank, account and file name.</p>
          <button type="button" onClick={clear} className="dash-button mt-4 min-h-[44px]">Clear search</button>
        </GlassPanel>
      )}

      <div className="grid gap-[18px]">
        {panels.map(({ group, list }) => {
          const all = expanded.has(group.accountId) || search.trim() !== '';
          const upTo = all ? list.length : Math.max(FIRST, list.findIndex((s) => s.id === chosenId) + 1);
          const title = list[0].displayTitle?.trim();
          return (
            <GlassPanel key={group.accountId} aria-label={group.accountName} className="!px-3 !pb-2.5 !pt-[18px] max-sm:!px-1.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-3">
                <BankLogo bank={group.bank} size={34} />
                <div className="min-w-0 flex-1 basis-40">
                  <h2 className="truncate text-sm font-semibold text-ink" title={group.accountName}>{group.accountName}</h2>
                  {title && title !== group.accountName && (
                    <p className="truncate text-[13px] text-muted"><span aria-hidden="true">{title}</span><span className="sr-only">{spokenStatementTitle(title)}</span></p>
                  )}
                </div>
                {group.deleted && <span className="cover-pill">{leavesIn(group.deletedAt)}</span>}
                {group.primarySource === 'ACCOUNT_AGGREGATOR' && <span className="cover-pill">Bank Sync active</span>}
              </div>
              <ul>
                {list.slice(0, upTo).map((s) => {
                  const own = dates.get(s.id);
                  const label = rowLabel(s);
                  const isWarning = label?.includes('duplicate');
                  const end = result(s);
                  const open = s.id === chosenId;
                  return (
                    <li key={s.id} className={`cover-item${open ? ' is-open' : ''}`}>
                      <button type="button" aria-current={open || undefined} onClick={() => onChoose(s.id)} className="cover-open">
                        <span className="min-w-0">
                          <span className={`block text-sm [overflow-wrap:anywhere] ${s.supersededBy ? 'font-medium text-muted' : 'font-semibold text-ink'}`}>{rowName(s)}</span>
                          <span className="block text-[13px] text-muted">{own ? `${own.approximate ? 'About ' : ''}${spanText(own.start, own.end)}` : 'No dates printed'}</span>
                        </span>
                        <span className="min-w-0 text-[13px] text-ink">
                          {transactionCount(s.transactionsImported)}
                          {label && <span className={`block ${isWarning ? 'font-medium text-warning' : 'text-muted'}`}>{label}</span>}
                        </span>
                        <span className="text-right">
                          {end && (
                            <>
                              <span className="block text-[13px] text-muted">{end.label}</span>
                              <span className={`block text-sm tabular-nums ${s.supersededBy ? 'font-medium text-muted' : 'font-semibold text-ink'}`}>{money(end.amount)}</span>
                            </>
                          )}
                        </span>
                      </button>
                      <button type="button" onClick={() => onDownload(s)} aria-label={`Download the original of ${fullName(s, group)}`} title="Download original" className="cover-icon">
                        <Download size={18} aria-hidden="true" />
                      </button>
                      {downloadError?.statementId === s.id && <p role="alert" className="col-span-2 px-3 pb-3 text-[13px] text-danger">{downloadError.message}</p>}
                    </li>
                  );
                })}
              </ul>
              {upTo < list.length && (
                <button type="button" onClick={() => setExpanded((now) => new Set(now).add(group.accountId))} className="dash-link mx-3 my-1.5 !min-h-[44px] min-h-[44px]">
                  Show {list.length - upTo} more <span className="sr-only">from {group.accountName}</span>
                </button>
              )}
            </GlassPanel>
          );
        })}
      </div>
    </div>
  );
}
