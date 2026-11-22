import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { adminPlatformAnalyticsApi } from '../../api/endpoints';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { periodChoices } from '../../lib/platformPeriod';
import type { PlatformSpendRowDto } from '../../types';

/**
 * The admin home's "What customers spend on" band (admin home redesign PR 3, spec
 * docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md): last full month's top five
 * categories and merchants, by name with how many customers spent there. Names and counts only,
 * no money: the counts say what is popular without reading as anyone's spend. The rows come from
 * Platform Analytics, which already leaves out anything fewer than its minimum of customers
 * spent on. The whole band is hidden from an admin who cannot open Platform Analytics.
 */

const TOP = 5;

function RowList({ title, rows }: { title: string; rows: PlatformSpendRowDto[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">{title}</h3>
      <div className="bg-card border border-border rounded-xl2 shadow-card divide-y divide-border">
        {rows.slice(0, TOP).map((row) => (
          <div key={row.name} className="flex items-center gap-3 px-4 py-3">
            <span className="text-sm text-ink flex-1 truncate" title={row.name}>{row.name}</span>
            <span className="text-sm text-muted">{`${row.customers} ${row.customers === 1 ? 'customer' : 'customers'}`}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SpendingSnapshot() {
  const { hasPermission } = useAdminAuth();
  const canSee = hasPermission('PLATFORM_ANALYTICS_VIEW');
  const lastMonth = periodChoices(new Date())[0];
  const spending = useQuery({
    queryKey: ['home-spending', lastMonth.key],
    queryFn: () => adminPlatformAnalyticsApi.get(lastMonth.period),
    enabled: canSee,
  });
  if (!canSee) return null;

  const empty = spending.data && spending.data.topCategories.length === 0 && spending.data.topMerchants.length === 0;
  return (
    <section>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <h2 className="text-base font-semibold text-ink">
          What customers spend on <span className="text-sm font-normal text-muted">{lastMonth.label}</span>
        </h2>
        <div className="flex gap-4 text-xs font-medium">
          <Link to="/analytics" className="text-primary">Platform Analytics →</Link>
          {hasPermission('MERCHANT_MANAGE') && <Link to="/merchants" className="text-primary">Merchant Intelligence →</Link>}
        </div>
      </div>
      {!spending.data && spending.isError && (
        <p className="text-sm text-muted bg-card border border-border rounded-xl2 px-4 py-4">Couldn't load spending.</p>
      )}
      {empty && (
        <p className="text-sm text-muted bg-card border border-border rounded-xl2 px-4 py-4">
          Not enough customers spent last month to show.
        </p>
      )}
      {spending.data && !empty && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <RowList title="Top categories" rows={spending.data.topCategories} />
          <RowList title="Top merchants" rows={spending.data.topMerchants} />
        </div>
      )}
    </section>
  );
}
