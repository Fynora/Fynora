import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { peopleApi, type CategoryOption, type SummaryFilters, type TransactionSummary } from '../../api/endpoints';
import { Skeleton } from '../../design-system';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { barsDates, datesOf, narrows, periodName, type LedgerView } from '../../lib/ledgerAddress';
import { dayHeading } from '../../lib/ledgerRow';
import { trackNavigation } from '../../lib/trackNavigation';
import { rupees, signedRupees } from '../../pages/dashboard/rupees';
import type { Account, Transaction } from '../../types';
import { formatDate } from '../../utils/date';
import { GlassPanel } from '../GlassPanel';
import { totalsQuery } from './totalsQuery';
import { TransactionRow } from './TransactionRow';
import type { TransactionPages } from './useTransactionPages';

const withoutDates = (filters: unknown) => JSON.stringify({ ...(filters as SummaryFilters), dateFrom: undefined, dateTo: undefined });

/** What each day on screen adds up to. Inside a month it is the request the bars are drawn from; over a
 *  longer time, one from the oldest day on screen to the newest. */
function useDayTotals(view: LedgerView, filters: SummaryFilters | null, rows: Transaction[], old: boolean) {
  const { by, ...covered } = barsDates(view.period);
  const range = by === 'day' ? covered : { dateFrom: rows[rows.length - 1]?.date, dateTo: rows[0]?.date };
  const asked = { ...filters, ...range };
  const { data } = useQuery({
    ...totalsQuery('day', asked),
    enabled: filters !== null && !old && rows.length > 0,
    // While more days load, the days already there keep theirs. Not over a change of filters: those are other sums.
    placeholderData: (before: TransactionSummary | undefined, query) => (query && withoutDates(query.queryKey[3]) === withoutDates(asked) ? before : undefined),
  });
  return useMemo(() => new Map(data?.buckets.map((b) => [b.period, b])), [data]);
}

export function TransactionList({ list, view, filters, accounts, categories, selectedId, hasAny, onOpen, onCategory, onClearSearch, onShowEverything }: {
  list: TransactionPages;
  view: LedgerView;
  /** The ones `list` was asked with. */
  filters: SummaryFilters | null;
  accounts: Account[];
  categories: CategoryOption[];
  selectedId: string | null;
  /** The person has payments at all, whatever is shown now. */
  hasAny: boolean;
  /** Both have to stay the same function between renders: a row is only drawn again when it changes. */
  onOpen: (t: Transaction, byKeyboard: boolean) => void;
  onCategory: (t: Transaction, button: HTMLElement) => void;
  onClearSearch: () => void;
  onShowEverything: () => void;
}) {
  const { rows } = list;
  const totals = useDayTotals(view, filters, rows, list.old);
  // An older server has no such call, and a failed one says nothing: the rows then show the amount alone.
  const { data: adjustments } = useQuery({ queryKey: ['people', 'spending-adjustments'], queryFn: () => peopleApi.spendingAdjustments(), retry: false });
  const others = adjustments?.sharedByBill ?? {};
  const slow = useDelayedLoading(list.loading);
  const categoriesById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a.name || a.bank.shortName])), [accounts]);

  const days = useMemo(() => {
    const grouped: { date: string; rows: Transaction[] }[] = [];
    for (const t of rows) {
      const last = grouped[grouped.length - 1];
      if (last?.date === t.date) last.rows.push(t); else grouped.push({ date: t.date, rows: [t] });
    }
    return grouped;
  }, [rows]);

  // Show more goes away or moves down, so focus goes to the first payment it brought.
  const root = useRef<HTMLElement>(null);
  const had = useRef<number | null>(null);
  useEffect(() => {
    if (had.current === null || rows.length <= had.current) return;
    root.current?.querySelector<HTMLElement>(`[data-payment="${rows[had.current].id}"]`)?.focus({ preventScroll: true });
    had.current = null;
  }, [rows]);
  function showMore() {
    had.current = rows.length;
    list.showMore();
  }

  function dayWords(date: string): string | null {
    const total = totals.get(date);
    if (!total) return null;
    return [
      view.type !== 'INCOME' && total.spending !== 0 && `${signedRupees(total.spending)} spent`,
      view.type !== 'EXPENSE' && total.received > 0 && `${rupees(total.received)} received`,
    ].filter(Boolean).join(', ') || null;
  }

  return (
    <GlassPanel ref={root} aria-label="Payments" aria-busy={list.loading || list.old} className={`tx-list ${list.old ? 'is-old' : ''}`}>
      {list.loading && slow && (
        <Skeleton.Region label="Loading payments">
          <div className="space-y-6 py-4">{Array.from({ length: 8 }, (_, i) => <Skeleton.Row key={i} />)}</div>
        </Skeleton.Region>
      )}
      {list.failed && <Said title="Couldn't load your payments" alert><button type="button" onClick={list.retry} className="dash-button">Try again</button></Said>}
      {!list.loading && !list.failed && rows.length === 0 && (
        <Nothing view={view} accounts={accounts} hasAny={hasAny} onClearSearch={onClearSearch} onShowEverything={onShowEverything} />
      )}

      {days.map(({ date, rows: inDay }) => (
        <section key={date} aria-label={dayHeading(date)} className="tx-day" style={{ containIntrinsicBlockSize: `auto ${46 + inDay.length * 57}px` }}>
          <header className="tx-day-head"><h2>{dayHeading(date)}</h2><p>{dayWords(date)}</p></header>
          <ul>
            {inDay.map((t) => (
              <TransactionRow
                key={t.id} transaction={t} category={categoriesById.get(t.categoryId)} accountName={accountsById.get(t.accountId)}
                share={others[t.id] ? Math.max(0, t.amount - others[t.id]) : undefined} selected={t.id === selectedId} onOpen={onOpen} onCategory={onCategory}
              />
            ))}
          </ul>
        </section>
      ))}

      {rows.length > 0 && list.hasMore && !list.old && (
        <div className="flex flex-wrap items-center justify-center gap-3 pb-1 pt-4 text-sm">
          {list.moreFailed && <p role="alert">Couldn&apos;t load more payments.</p>}
          <button type="button" aria-disabled={list.loadingMore} onClick={list.loadingMore ? undefined : showMore} className="dash-button">
            {list.loadingMore ? 'Loading…' : list.moreFailed ? 'Try again' : 'Show more'}
          </button>
        </div>
      )}
    </GlassPanel>
  );
}

function Said({ title, words, alert, children }: { title: string; words?: string; alert?: boolean; children: ReactNode }) {
  return (
    <div role={alert ? 'alert' : undefined} className="px-4 py-14 text-center">
      <h2 className="font-display text-lg font-semibold text-ink">{title}</h2>
      {words && <p className="mx-auto mt-1.5 max-w-md text-sm text-muted">{words}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

/** Why there is nothing here, and what to do about it. */
function Nothing({ view, accounts, hasAny, onClearSearch, onShowEverything }: {
  view: LedgerView; accounts: Account[]; hasAny: boolean; onClearSearch: () => void; onShowEverything: () => void;
}) {
  const toImport = <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className="dash-button">Import a statement</Link>;
  if (!hasAny) return <Said title="No payments yet" words="Import a bank or card statement and your payments appear here.">{toImport}</Said>;

  const dates = periodName(view.period);
  if (view.q) {
    return (
      <Said title={`Nothing found for “${view.q}”`} words={`Looked at ${view.period.kind === 'all' ? 'all dates' : dates}. Try a shorter word, the amount, or the bank reference.`}>
        <button type="button" onClick={onClearSearch} className="dash-button">Clear search</button>
      </Said>
    );
  }
  const ends = accounts.filter((a) => !view.accountId || a.id === view.accountId).flatMap((a) => a.lastStatementPeriodEnd ?? []).sort();
  const last = ends[ends.length - 1];
  const from = datesOf(view.period).dateFrom;
  if (last && from && from > last) {
    return <Said title={`No statement for ${dates}`} words={`The last one stops at ${formatDate(last)}. Import a newer one to see later payments.`}>{toImport}</Said>;
  }
  return (
    <Said title={narrows(view) ? 'No payments match these filters' : `No payments in ${dates}`} words={narrows(view) && view.period.kind !== 'all' ? `They may be outside ${dates}.` : undefined}>
      <button type="button" onClick={onShowEverything} className="dash-button">Show everything</button>
    </Said>
  );
}
