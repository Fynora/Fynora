import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { NavigationType, useNavigationType } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accountsApi, onboardingApi, peopleApi, transactionsApi } from '../api/endpoints';
import { FriendBillsNote } from '../components/people/FriendBillsNote';
import { CategoryMenu } from '../components/transactions/CategoryMenu';
import { ChangeNote, type Change } from '../components/transactions/ChangeNote';
import { FilterBar } from '../components/transactions/FilterBar';
import { PeriodPicker } from '../components/transactions/PeriodPicker';
import { QuickSortPanel } from '../components/transactions/QuickSortPanel';
import { StatementReach } from '../components/transactions/StatementReach';
import { SummaryCard } from '../components/transactions/SummaryCard';
import { totalsQuery } from '../components/transactions/totalsQuery';
import { TransactionList } from '../components/transactions/TransactionList';
import { TransactionPanel } from '../components/transactions/TransactionPanel';
import { useLedgerAddress } from '../components/transactions/useLedgerAddress';
import { useOpenPayment } from '../components/transactions/useOpenPayment';
import { usePayeeName } from '../components/transactions/usePayeeName';
import { useTransactionPages } from '../components/transactions/useTransactionPages';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { MONEY_FIGURE_KEYS } from '../lib/invalidateMoneyFigures';
import { barsDates, datesOf, narrows } from '../lib/ledgerAddress';
import { readPayment } from '../lib/readPayment';
import type { Transaction } from '../types';

const NONE: never[] = [];

/** Every payment, what they add up to, and one payment's details. What is shown is in the address and nowhere else. */
export default function Ledger() {
  const { view, filters, categories = NONE, setPeriod, setFilter, setSearch, clearFilters, showEverything } = useLedgerAddress();
  const { data: accounts = NONE } = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const list = useTransactionPages(filters);
  const { payment, open, close, step, canStep, update, removed } = useOpenPayment(list.rows);
  const wide = useMediaQuery('(min-width: 1180px)');
  const payee = usePayeeName(view);
  const [menu, setMenu] = useState<{ transaction: Transaction; anchor: HTMLElement; confirm?: true } | null>(null);
  const [said, setSaid] = useState<Change | null>(null);
  useReviewed();
  useTopOf(`${view.payeeOf ?? view.personOf ?? ''} ${view.q}`);

  // The totals of what is listed; the same over the dates the bars cover; and without the category, for its menu.
  const { by, ...covered } = barsDates(view.period);
  const known = { enabled: filters !== null };
  const figures = useQuery({ ...totalsQuery(by, filters ?? {}), ...known });
  const { dateFrom: _from, dateTo: _to, ...rest } = filters ?? {};
  const bars = useQuery({ ...totalsQuery(by, { ...rest, ...covered }), ...known });
  const { categoryId: _category, ...others } = filters ?? {};
  const counts = useQuery({ ...totalsQuery(by, others), ...known });
  const everything = useQuery(totalsQuery('month', {}));
  // Not asked for yet, they could still be read from another request's answer: with no dates, everyone's totals.
  const ready = <T,>(q: { data: T | undefined }) => (filters ? q.data : undefined);
  const months = useMemo(() => (everything.data?.buckets ?? []).map((b) => b.period).sort().reverse(), [everything.data]);
  // No payments at all: every payment is asked for, and there is none. An empty list under a filter is not that.
  const none = everything.data ? everything.data.count === 0 : !narrows(view) && view.period.kind === 'all' && !view.q;
  const hasAny = !none || list.rows.length > 0 || list.loading || list.failed;

  const { data: adjustments } = useQuery({ queryKey: ['people', 'spending-adjustments'], queryFn: () => peopleApi.spendingAdjustments(), retry: false });
  const othersPart = payment && adjustments?.sharedByBill?.[payment.id];

  // Under the payments' key, so an answer counts again.
  const { data: questions } = useQuery({
    queryKey: ['transactions', 'quick-sort-waiting'], queryFn: () => transactionsApi.quickSort(true), enabled: !payee, retry: false,
  });
  const waiting = questions && questions.questions.length + questions.rest.questions;

  const queryClient = useQueryClient();
  const changed = useCallback((latest?: Transaction) => {
    for (const key of [...MONEY_FIGURE_KEYS, 'accounts', 'goals']) void queryClient.invalidateQueries({ queryKey: [key] });
    if (latest) update(latest);
    // It may not be in the list, or be about to leave it, so the list cannot be what brings the open one up to date.
    else if (payment) void readPayment(payment.id, payment.date).then((t) => t && update(t), () => {});
  }, [queryClient, payment, update]);

  const openMenu = useCallback((transaction: Transaction, anchor: HTMLElement, confirm?: true) => setMenu({ transaction, anchor, confirm }), []);
  const { dateFrom, dateTo } = datesOf(view.period);

  return (
    <div>
      <header className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="break-words font-display text-2xl font-bold text-ink md:text-[1.75rem]">
            {payee ? payee.title : view.q ? `Search results for “${view.q}”` : 'Transactions'}
          </h1>
          {payee && view.q && <p className="text-sm text-muted">Search: “{view.q}”</p>}
          {(payee || view.q) && (
            <p className="mt-0.5 flex flex-wrap gap-x-5">
              {payee && <button type="button" onClick={() => setFilter({ payeeOf: undefined, personOf: undefined })} className="dash-link">Show everyone&apos;s payments</button>}
              {view.q && <button type="button" onClick={() => setSearch('')} className="dash-link">Clear search</button>}
            </p>
          )}
        </div>
        {hasAny && <PeriodPicker period={view.period} months={months} onPeriod={setPeriod} />}
      </header>
      {hasAny && (
        <>
          <StatementReach period={view.period} accounts={accounts} accountId={view.accountId} />
          <SummaryCard
            view={view} figures={ready(figures)} bars={ready(bars)} categories={categories} payeeName={payee?.name}
            accountName={accounts.filter((a) => a.id === view.accountId).map((a) => a.name || a.bank.shortName)[0]}
            onPeriod={setPeriod} onCategory={(categoryId) => setFilter({ categoryId })} onClearFilters={clearFilters}
            failed={(figures.isError && !figures.data) || (bars.isError && !bars.data)}
            onRetry={() => { for (const q of [figures, bars, counts, everything]) if (q.isError) void q.refetch(); }}
          />
          {filters && <FriendBillsNote categoryId={view.categoryId} from={dateFrom} to={dateTo} />}
          <div className="my-4">
            <FilterBar
              view={view} categories={categories} counts={ready(counts)?.categories ?? NONE} accounts={accounts} waiting={waiting ?? 0} payeeName={payee?.name}
              onFilter={setFilter} onClear={clearFilters}
            />
          </div>
          {view.sortOpen && !payee && (
            <div className="mb-4">
              <QuickSortPanel
                waiting={waiting}
                onClose={() => {
                  setFilter({ sortOpen: false });
                  (document.querySelector<HTMLElement>('[data-quick-sort]') ?? document.querySelector<HTMLElement>('[aria-label="Filters"]'))?.focus();
                }}
              />
            </div>
          )}
        </>
      )}

      <div className={`tx-two ${payment && wide ? 'has-details' : ''}`}>
        <TransactionList
          list={list} view={view} filters={filters} accounts={accounts} categories={categories} selectedId={payment?.id ?? null} hasAny={hasAny}
          onOpen={open} onCategory={openMenu} onClearSearch={() => setSearch('')} onShowEverything={showEverything}
        />
        <TransactionPanel
          transaction={payment} wide={wide} accounts={accounts} categories={categories} share={payment && othersPart ? Math.max(0, payment.amount - othersPart) : undefined}
          onClose={close} onStep={step} canStep={canStep} onOpen={open} onCategory={openMenu}
          onChanged={(latest, words) => { changed(latest); if (words) setSaid(words); }} onDeleted={(t) => {
            // Off the screen before everything is read again, or its own details would be asked for once more.
            flushSync(() => removed(t.id));
            changed(t);
          }}
        />
      </div>
      {menu && (
        <CategoryMenu
          key={menu.transaction.id} {...menu} categories={categories} onClose={() => setMenu(null)}
          onSaved={(change) => { setSaid(change); changed(); }}
        />
      )}
      <ChangeNote change={said} onUndone={changed} onClose={() => setSaid(null)} />
    </div>
  );
}

/** Someone else's payments, or another search, start at the top. Back is left to the browser, which returns to
 *  where the person was; a filter keeps its place. */
function useTopOf(what: string) {
  const how = useNavigationType();
  const shown = useRef(what);
  useEffect(() => {
    if (shown.current === what) return;
    shown.current = what;
    if (how !== NavigationType.Pop) window.scrollTo(0, 0);
  }, [what, how]);
}

/** "Review transactions" in getting started is done after a moment here, not on arrival: someone who leaves at
 *  once never looked. */
function useReviewed() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['onboarding', 'checklist'], queryFn: onboardingApi.getChecklist });
  const waiting = data?.items.some((i) => i.key === 'REVIEW_TRANSACTIONS' && !i.completed);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      onboardingApi.completeChecklistItem('REVIEW_TRANSACTIONS')
        .then(() => queryClient.invalidateQueries({ queryKey: ['onboarding'] }))
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [waiting, queryClient]);
}
