import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { accountsApi, budgetsApi, goalsApi } from '../../api/endpoints';
import { AddAmountOwedDialog, BalanceNotKnown } from '../../components/AddAmountOwedDialog';
import { BankLogo } from '../../components/BankLogo';
import { Skeleton } from '../../design-system';
import { isBalanceUnknown, leftOutNote } from '../../lib/amountOwed';
import { closestToLimit, wholePercent } from '../../lib/budgetPace';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account, DashboardSummary } from '../../types';
import { HealthLine } from './HealthLine';
import { rupees, signedRupees } from './rupees';
import { SectionCard, SectionFailed } from './SectionCard';

export const TODAY_ID = 'today';

const monthName = (date: Date) => date.toLocaleDateString('en-IN', { month: 'long' });

/**
 * Where the customer stands now: net worth, accounts, budgets, goals and health. It takes no month,
 * so nothing the month above changes to can move it.
 */
export function TodayPart({ summary, failed = false, hasTransactions, needsYou }: {
  /** Null until it has loaded, and when it failed: the accounts, budgets and goals come on their own. */
  summary: DashboardSummary | null; failed?: boolean; hasTransactions: boolean; needsYou: ReactNode;
}) {
  const now = new Date();
  return (
    <section id={TODAY_ID} tabIndex={-1} aria-labelledby={`${TODAY_ID}-title`} className="dash-today">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 id={`${TODAY_ID}-title`} className="font-display text-xl font-semibold tracking-[-0.02em] text-ink">Where you stand today</h2>
        <p className="text-sm text-muted">{now.getDate()} {monthName(now)} {now.getFullYear()}. Doesn't change with the month above.</p>
      </div>
      <div className="dash-columns">
        <div><NetWorth summary={summary} failed={failed} /><BudgetsAndGoals month={monthName(now)} /></div>
        <div>{needsYou}{summary && hasTransactions && <HealthLine summary={summary} />}</div>
      </div>
    </section>
  );
}

/** A section's rows, or what stands in for them while they load, when they fail and when there are none. */
function Rows<T>({ query, what, empty, children }: {
  query: { data: T[] | undefined; isError: boolean; refetch: () => unknown }; what: string; empty: ReactNode; children: (rows: T[]) => ReactNode;
}) {
  if (query.data) return <>{query.data.length === 0 ? empty : children(query.data)}</>;
  if (query.isError) return <SectionFailed text={`We couldn't load your ${what}.`} onRetry={() => void query.refetch()} />;
  return (
    <Skeleton.Region label={`Loading ${what}`}>
      <div className="space-y-4 py-4">{[0, 1].map((i) => <Skeleton.Block key={i} className="h-8 w-full" />)}</div>
    </Skeleton.Region>
  );
}

function NetWorth({ summary, failed }: { summary: DashboardSummary | null; failed: boolean }) {
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const queryClient = useQueryClient();
  const invalidateMoney = useInvalidateMoneyFigures();
  const [adding, setAdding] = useState<Account | null>(null);
  const owed = (accounts.data ?? [])
    .filter((a) => a.accountType === 'CREDIT_CARD' && !isBalanceUnknown(a) && a.balance > 0)
    .reduce((sum, a) => sum + a.balance, 0);
  const note = summary && leftOutNote(summary.accountsWithUnknownBalance, summary.cardsWithUnknownAmountOwed);

  return (
    <SectionCard title={failed && !summary ? 'Accounts' : 'Net worth'} aside={
      <Link to="/app/accounts" onClick={() => trackNavigation('accounts', 'contextual')} className="dash-link">See all</Link>
    }>
      {summary ? (
        <div className="py-3">
          <p className="font-display text-[1.75rem] font-semibold tracking-[-0.02em] text-ink tabular-nums">{signedRupees(summary.netWorth)}</p>
          {Math.round(owed) > 0 && <p className="text-sm text-muted">After {rupees(owed)} owed on cards</p>}
          {note && <p className="text-sm text-muted">{note}</p>}
        </div>
      ) : !failed && <Skeleton.Block className="my-4 h-8 w-40" />}
      <Rows query={{ ...accounts, data: accounts.data?.filter((a) => a.accountType !== 'INVESTMENT').slice(0, 4) }} what="accounts"
        empty={<p className="pb-3 text-sm text-muted">No bank accounts or cards yet.</p>}>
        {(rows) => (
          <ul className="border-t border-ink/[0.07]">
            {rows.map((a) => (
              <li key={a.id} className="dash-row flex-wrap">
                <BankLogo bank={a.bank} size={36} />
                <span className="min-w-[7rem] flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{a.name}</span>
                  <span className="block truncate text-xs text-muted">{a.accountNumberMasked || a.accountType.replace('_', ' ')}</span>
                </span>
                {isBalanceUnknown(a)
                  ? <BalanceNotKnown accountType={a.accountType} className="text-xs" onAdd={() => setAdding(a)} />
                  : (
                    <span className="text-right text-sm font-semibold tabular-nums text-ink">
                      {signedRupees(a.balance)}{a.accountType === 'CREDIT_CARD' && a.balance > 0 && <span className="font-normal text-muted"> owed</span>}
                    </span>
                  )}
              </li>
            ))}
          </ul>
        )}
      </Rows>
      {adding && (
        <AddAmountOwedDialog account={adding} onClose={() => setAdding(null)} onSaved={() => {
          setAdding(null);
          invalidateMoney();
          void queryClient.invalidateQueries({ queryKey: ['accounts'] });
        }} />
      )}
    </SectionCard>
  );
}

function BudgetsAndGoals({ month }: { month: string }) {
  const budgets = useQuery({ queryKey: ['budgets'], queryFn: () => budgetsApi.list() });
  const goals = useQuery({ queryKey: ['goals'], queryFn: () => goalsApi.list() });
  // They fill once, as they arrive. Coming back to figures already here, they are simply full.
  const [fill] = useState(budgets.data === undefined);
  return (
    <SectionCard title={`${month}'s budgets, and goals`}>
      <Rows query={{ ...budgets, data: budgets.data && closestToLimit(budgets.data).slice(0, 3) }} what="budgets" empty={<p className="pt-3 text-sm text-muted">No budgets yet.</p>}>
        {(rows) => <ul>{rows.map((b) => <Meter key={b.id} name={b.categoryName} now={b.spentThisMonth} target={b.monthlyLimit} limit fill={fill} />)}</ul>}
      </Rows>
      <Link to="/app/budgets" onClick={() => trackNavigation('budgets', 'contextual')} className="dash-link">
        {budgets.data?.length === 0 ? 'Set a budget' : 'See budgets'}
      </Link>
      <div className="mt-1 border-t border-ink/10">
        <Rows query={{ ...goals, data: goals.data?.slice(0, 2) }} what="goals" empty={<p className="pt-3 text-sm text-muted">No goals yet.</p>}>
          {(rows) => <ul>{rows.map((g) => <Meter key={g.id} name={`Goal: ${g.name}`} now={g.currentAmount} target={g.targetAmount} fill={fill} />)}</ul>}
        </Rows>
        <Link to="/app/goals" onClick={() => trackNavigation('goals', 'contextual')} className="dash-link">
          {goals.data?.length === 0 ? 'Create a goal' : 'See goals'}
        </Link>
      </div>
    </SectionCard>
  );
}

/** How far along a budget or a goal is. The bar stops at full; the share does not. */
function Meter({ name, now, target, fill, limit = false }: { name: string; now: number; target: number; fill: boolean; limit?: boolean }) {
  const share = target > 0 ? (now / target) * 100 : 0;
  const over = limit && now > target;
  return (
    <li className="py-3">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-medium text-ink">{name}</span>
        <span className={`flex-shrink-0 text-xs tabular-nums ${over ? 'font-medium text-danger' : 'text-muted'}`}>{wholePercent(share / 100)}%</span>
      </div>
      <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
        <div className={`h-full rounded-full ${fill ? 'dash-fill' : ''} ${over ? 'bg-danger' : 'bg-ink/70'}`} style={{ width: `${Math.max(0, Math.min(100, share))}%` }} />
      </div>
      <p className="text-xs text-muted">{rupees(now)} of {rupees(target)}</p>
    </li>
  );
}
