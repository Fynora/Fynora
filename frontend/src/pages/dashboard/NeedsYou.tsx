import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { statementRefreshApi, transactionsApi } from '../../api/endpoints';
import { REFRESH_OVERVIEW_KEY, StatementRefreshBanner } from '../../components/statementRefresh/StatementRefreshBanner';
import { useLeaving } from '../../hooks/useLeaving';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { dayMonth } from '../../lib/people';
import { rowTitle } from '../../lib/rowTitle';
import { trackNavigation } from '../../lib/trackNavigation';
import type { DetectedDuplicate, NeedsYouAction, NeedsYouKind } from '../../types';
import { goToSection } from './goToSection';
import { rupees, signedRupees } from './rupees';
import { SectionCard } from './SectionCard';

interface Row { title: string; detail?: string; action: string; to?: string; destination?: string }

const over = (amount: number | null) => (amount !== null && Math.round(amount) > 0 ? `${rupees(amount)} over its limit` : null);

/** The account itself when the row is about one, else the list of them. */
const accountLink = (a: NeedsYouAction) => (a.count === 1 && a.targetId ? `/app/accounts?account=${a.targetId}` : '/app/accounts');

/** What each kind says, and where its action leads. Duplicates have no page: they open in place. */
const ROWS: Record<NeedsYouKind, (a: NeedsYouAction) => Row> = {
  CARD_BILL: (a) => {
    const owed = a.amount === null ? null : `${rupees(a.amount)} owed`;
    const due = a.date ? dayMonth(a.date) : '';
    return {
      title: a.count === 1 ? `${a.name ?? 'Card'} bill due ${due}` : `${a.count} card bills due, first on ${due}`,
      detail: (a.count === 1 ? [owed] : [a.name, owed]).filter(Boolean).join(', '),
      action: a.count === 1 ? 'Open card' : 'Open cards', to: accountLink(a), destination: 'accounts',
    };
  },
  LOW_BALANCE: (a) => ({
    title: a.count === 1 ? `${a.name ?? 'An account'} is running low` : `${a.count} accounts are running low`,
    detail: a.amount === null ? undefined
      : a.count === 1 ? `${signedRupees(a.amount)} left` : `Lowest: ${a.name}, ${signedRupees(a.amount)}`,
    action: a.count === 1 ? 'Open account' : 'Open accounts', to: accountLink(a), destination: 'accounts',
  }),
  BUDGET_REACHED: (a) => ({
    title: a.count === 1 ? `${a.name ?? 'A'} budget reached` : `${a.count} budgets reached`,
    detail: (a.count === 1 ? [over(a.amount)] : [a.name, over(a.amount)]).filter(Boolean).join(', '),
    action: a.count === 1 ? 'View budget' : 'View budgets', to: '/app/budgets', destination: 'budgets',
  }),
  PAYMENTS_TO_SORT: (a) => ({
    title: a.count === 1 ? '1 payment needs a category' : `${a.count} payments need a category`,
    action: a.count === 1 ? 'Sort it' : 'Sort them', to: '/app/transactions?sort=1', destination: 'transactions',
  }),
  DUPLICATES: (a) => ({
    title: a.count === 1 ? '1 possible duplicate' : `${a.count} possible duplicates`,
    detail: 'Left out of your totals', action: 'Review',
  }),
  STATEMENT: (a) => {
    const stops = a.name && a.date ? dayMonth(a.date) : null;
    return {
      title: !stops ? 'A statement is missing'
        : a.count === 1 ? `${a.name} statements stop on ${stops}` : `${a.count} accounts need a newer statement`,
      detail: stops && a.count > 1 ? `${a.name} stops on ${stops}` : undefined,
      action: 'Import', to: '/app/import', destination: 'import-statement',
    };
  },
};

/** What is waiting, and how many rows that is. `rows` is null when the server did not say. */
export function useNeedsYou(actions: NeedsYouAction[] | undefined): { rows: NeedsYouAction[] | null; count: number } {
  const { data: refresh } = useQuery({ queryKey: REFRESH_OVERVIEW_KEY, queryFn: statementRefreshApi.overview, retry: false });
  const refreshOffered = !!refresh?.enabled && refresh.updatable.length + refresh.needsPassword.length > 0;
  // A kind this version has no words for is left out rather than shown blank.
  const rows = actions?.filter((a) => a.kind in ROWS) ?? null;
  // The offer to read old statements again belongs with the statement row, so the two count once.
  const ownRow = refreshOffered && !rows?.some((a) => a.kind === 'STATEMENT');
  return { rows, count: (rows?.length ?? 0) + (ownRow ? 1 : 0) };
}

/** "4 need you" at the top of the page. */
export function NeedsYouButton({ count, sectionId }: { count: number; sectionId: string }) {
  return (
    <button type="button" onClick={() => goToSection(sectionId)} className={`dash-button ${count > 0 ? 'text-warning' : ''}`}>
      {count === 0 ? 'All clear' : count === 1 ? '1 needs you' : `${count} need you`}
    </button>
  );
}

/** Everything waiting on the customer, in the server's order, all of it. */
export function NeedsYou({ rows, count, duplicates, duplicateCount, id }: {
  rows: NeedsYouAction[] | null; count: number; duplicates: DetectedDuplicate[]; duplicateCount: number; id: string;
}) {
  const shown = useLeaving(rows ?? [], (a) => a.kind);
  if (rows === null && count === 0) return null;
  return (
    <SectionCard id={id} title="Needs you">
      {shown.length > 0 && (
        <ul aria-label="Needs you">
          {shown.map(({ item: a, leaving }) => a.kind === 'DUPLICATES'
            ? <DuplicatesRow key={a.kind} leaving={leaving} row={ROWS.DUPLICATES(a)} duplicates={duplicates} total={duplicateCount} />
            : <ActionRow key={a.kind} leaving={leaving} kind={a.kind} row={ROWS[a.kind](a)} />)}
        </ul>
      )}
      {/* Always here, below the statement row that comes last, so its pop-ups outlive the row. */}
      <StatementRefreshBanner plain />
      {count === 0 && shown.length === 0 && <p className="py-4 text-sm text-muted">Nothing needs you right now.</p>}
    </SectionCard>
  );
}

function RowText({ row }: { row: Row }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{row.title}</p>
      {row.detail && <p className="text-xs text-muted [overflow-wrap:anywhere]">{row.detail}</p>}
    </div>
  );
}

function ActionRow({ kind, row, leaving }: { kind: NeedsYouKind; row: Row; leaving: boolean }) {
  return (
    <li data-kind={kind} inert={leaving} className={`dash-row ${leaving ? 'is-leaving' : ''}`}>
      <RowText row={row} />
      <Link to={row.to!} onClick={() => trackNavigation(row.destination!, 'contextual')} className="dash-link flex-shrink-0">{row.action}</Link>
    </li>
  );
}

function DuplicatesRow({ row, duplicates, total, leaving }: { row: Row; duplicates: DetectedDuplicate[]; total: number; leaving: boolean }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <li data-kind="DUPLICATES" inert={leaving} className={`border-b border-ink/[0.07] py-3 ${leaving ? 'is-leaving' : ''}`}>
      <div className="flex items-center gap-3.5">
        <RowText row={row} />
        <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)} className="dash-link flex-shrink-0">
          {open ? 'Close' : row.action}
        </button>
      </div>
      <div id={listId} hidden={!open}>{open && <Duplicates items={duplicates} total={total} />}</div>
    </li>
  );
}

function Duplicates({ items, total }: { items: DetectedDuplicate[]; total: number }) {
  const invalidateMoney = useInvalidateMoneyFigures();
  const [saving, setSaving] = useState<string | null>(null);
  const [counted, setCounted] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  async function notADuplicate(id: string) {
    setSaving(id);
    setFailed(false);
    try {
      await transactionsApi.confirmNotDuplicate(id);
      // The row stays until the new figures arrive, so it must not ask again meanwhile.
      setCounted((ids) => [...ids, id]);
      invalidateMoney();
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  }

  return (
    <>
      {failed && <p role="alert" className="pt-2 text-xs text-danger">We couldn't update this transaction. Please try again.</p>}
      <ul className="pt-1">
        {items.map((d) => {
          const name = rowTitle({ merchant: d.merchant });
          const done = counted.includes(d.transactionId);
          const answer = done ? 'Counted' : 'Not a duplicate';
          return (
            <li key={d.transactionId} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink">{name}</p>
                <p className="text-xs text-muted">{dayMonth(d.date)}, {rupees(d.amount)}</p>
              </div>
              <button type="button" disabled={done || saving !== null} onClick={() => void notADuplicate(d.transactionId)}
                aria-label={`${answer}: ${name}, ${rupees(d.amount)}`} className="dash-link flex-shrink-0 disabled:opacity-50">
                {saving === d.transactionId ? 'Saving…' : answer}
              </button>
            </li>
          );
        })}
      </ul>
      {total > items.length && <p className="pb-1 text-xs text-muted">and {total - items.length} more</p>}
    </>
  );
}
