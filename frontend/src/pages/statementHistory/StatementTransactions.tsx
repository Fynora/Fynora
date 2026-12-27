import { useQuery } from '@tanstack/react-query';
import { ShoppingBag } from 'lucide-react';
import { categoriesApi } from '../../api/endpoints';
import { MerchantLogo } from '../../components/MerchantLogo';
import { Skeleton, useChartColors } from '../../design-system';
import { COLOR_HEX, ICON_COMPONENTS } from '../../lib/categoryIcons';
import { rowTitle } from '../../lib/rowTitle';
import { money, moneyInOut, transactionCount } from '../../lib/statementRows';
import type { StatementSummary, Transaction } from '../../types';
import { formatDate } from '../../utils/date';
import { SectionFailed } from '../dashboard/SectionCard';

const FIRST = 5;

/** The transactions a statement holds now, newest first, and what they add up to. */
export function StatementTransactions({ statement, transactions, failed, onRetry, showAll, onShowAll }: {
  statement: StatementSummary; transactions: Transaction[] | undefined; failed: boolean; onRetry: () => void;
  showAll: boolean; onShowAll: (all: boolean) => void;
}) {
  const colors = useChartColors();
  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), retry: false });
  const byId = new Map(categories?.map((c) => [c.id, c]));

  if (!transactions) {
    return failed
      ? <SectionFailed text="We couldn't load these transactions." onRetry={onRetry} />
      : (
        <Skeleton.Region label="Loading transactions">
          <div className="space-y-4 py-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton.Block key={i} className="h-8 w-full" />)}</div>
        </Skeleton.Region>
      );
  }
  const newest = [...transactions].sort((a, b) => b.date.localeCompare(a.date));
  const sums = moneyInOut(transactions);
  const { transactionsSkipped: skipped, duplicateCount: alike } = statement;
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold text-ink">{transactions.length === 0 ? 'No transactions from this statement now' : `${transactionCount(transactions.length)} from this statement`}</h3>
      {transactions.length > 0 && (
        <p className="mt-0.5 text-[13px] tabular-nums text-muted">
          <span className="font-medium text-danger">{money(sums.out)}</span> out, <span className="font-medium text-success">{money(sums.in)}</span> in
        </p>
      )}
      {skipped > 0 && <p className="mt-0.5 text-[13px] text-muted">{transactionCount(skipped)} left out when you imported it.</p>}
      {alike > 0 && <p className="mt-0.5 text-[13px] font-medium text-warning">{alike === 1 ? '1 looks like a transaction' : `${alike} look like transactions`} you already have.</p>}
      <ul className="mt-1">
        {(showAll ? newest : newest.slice(0, FIRST)).map((t) => {
          const category = byId.get(t.categoryId);
          const Icon = ICON_COMPONENTS[category?.icon ?? 'tag'] ?? ShoppingBag;
          const income = t.type === 'INCOME';
          const color = income ? colors.success : (COLOR_HEX[category?.color ?? 'gray'] ?? COLOR_HEX.gray);
          const about = [formatDate(t.date), category?.name ?? t.categoryName, t.reconciliationStatus === 'DUPLICATE' && 'Duplicate, not counted'];
          return (
            <li key={t.id} className="flex items-center gap-3 border-t border-ink/[0.07] py-2 first:border-t-0">
              <span className="grid h-8 w-8 flex-shrink-0 place-items-center rounded-full" style={{ background: `${color}20` }}>
                <MerchantLogo merchant={t.merchant} domain={t.logoDomain} size={32} className="rounded-full" fallback={<Icon size={15} style={{ color }} />} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink" title={rowTitle(t)}>{rowTitle(t)}</span>
                <span className="block text-[13px] text-muted">{about.filter(Boolean).join(', ')}</span>
              </span>
              <span className={`flex-shrink-0 text-sm font-semibold tabular-nums ${income ? 'text-success' : 'text-danger'}`}>{income ? '+' : '-'}{money(t.amount)}</span>
            </li>
          );
        })}
      </ul>
      {transactions.length > FIRST && (
        <button type="button" onClick={() => onShowAll(!showAll)} className="dash-link max-md:min-h-[44px]">{showAll ? 'Show fewer' : `Show all ${transactions.length}`}</button>
      )}
    </div>
  );
}
