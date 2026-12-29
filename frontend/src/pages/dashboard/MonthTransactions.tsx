import { Link } from 'react-router-dom';
import type { CategoryOption } from '../../api/endpoints';
import { MerchantLogo } from '../../components/MerchantLogo';
import { Skeleton, useChartColors } from '../../design-system';
import { categoryColor, iconFor } from '../../lib/categoryIcons';
import { rowTitle } from '../../lib/rowTitle';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Transaction } from '../../types';
import { lastDayOf, monthLabelLong } from '../reportSections/reportFormat';
import { rupees } from './rupees';
import { SectionCard, SectionFailed } from './SectionCard';
import type { LoadStatus } from './useMoneyMonth';

/** "2026-11-30" to "30 Nov". */
const dayMonth = (date: string) => `${Number(date.slice(8, 10))} ${monthLabelLong(date.slice(0, 7)).slice(0, 3)}`;

/** The chosen month's newest payments. */
export function MonthTransactions({ month, rows, status, retry, categories }: {
  month: string; rows: Transaction[] | undefined; status: LoadStatus; retry: () => void; categories: CategoryOption[];
}) {
  const colors = useChartColors();
  const name = monthLabelLong(month).split(' ')[0];
  const byId = new Map(categories.map((c) => [c.id, c]));

  let body;
  if (!rows) {
    body = status === 'failed'
      ? <SectionFailed text="We couldn't load these transactions." onRetry={retry} />
      : (
        <Skeleton.Region label="Loading transactions">
          <div className="space-y-5 py-4">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton.Block key={i} className="h-8 w-full" />)}</div>
        </Skeleton.Region>
      );
  } else if (rows.length === 0) {
    body = <p className="py-5 text-sm text-muted">No transactions in {name}.</p>;
  } else {
    body = (
      <ul>
        {rows.map((t) => {
          const category = byId.get(t.categoryId);
          const Icon = iconFor(category?.icon);
          const income = t.type === 'INCOME';
          return (
            <li key={t.id} className="dash-row flex-wrap">
              <span className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-full ${income ? '' : 'category-tile'}`}
                style={income ? { background: `${colors.success}20`, color: colors.success } : categoryColor(category?.color)}>
                <MerchantLogo merchant={t.merchant} domain={t.logoDomain} size={36} className="rounded-full" fallback={<Icon size={16} />} />
              </span>
              <span className="min-w-[5rem] flex-1">
                <span className="block truncate text-sm font-medium text-ink">{rowTitle(t)}</span>
                <span className="block truncate text-xs text-muted">{[category?.name, dayMonth(t.date)].filter(Boolean).join(', ')}</span>
              </span>
              <span className={`ml-auto flex-shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums ${income ? 'text-success' : 'text-danger'}`}>
                {income ? '+' : '-'}{rupees(t.amount)}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <SectionCard title={`${name}'s transactions`} aside={
      <Link to={`/app/transactions?from=${month}-01&to=${lastDayOf(month)}`} onClick={() => trackNavigation('transactions', 'contextual')} className="dash-link">See all</Link>
    }>
      {body}
      <Link to="/app/insights#coming-up" onClick={() => trackNavigation('insights', 'contextual')} className="dash-link mt-1">See upcoming payments</Link>
    </SectionCard>
  );
}
