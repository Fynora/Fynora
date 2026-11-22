import { useQuery } from '@tanstack/react-query';
import { adminDashboardApi, adminSubscriptionsApi } from '../../api/endpoints';
import { useAdminAuth } from '../../context/AdminAuthContext';

/**
 * The admin home's Growth band figures (admin home redesign PR 3, spec
 * docs/superpowers/specs/2026-11-22-admin-dashboard-redesign-design.md): the last 7 or 30 days
 * against the same number of days before them, customers only. The range is owned by the page, so
 * these figures and the activity chart always show the same range and change together.
 */

export type GrowthRange = 7 | 30;

/** "7 days" / "30 days": one range for the Growth band's figures and its chart. */
export function RangeSwitch({ days, onChange }: { days: GrowthRange; onChange: (days: GrowthRange) => void }) {
  return (
    <div role="group" aria-label="Growth range" className="inline-flex rounded-lg border border-border overflow-hidden text-xs">
      {([7, 30] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={days === option}
          onClick={() => onChange(option)}
          className={`px-3 py-1 font-medium ${days === option ? 'bg-primary text-on-primary' : 'bg-card text-ink hover:bg-surface'}`}
        >
          {option} days
        </button>
      ))}
    </div>
  );
}

function Tile({ label, value, compare }: { label: string; value: number; compare?: string }) {
  return (
    <div data-growth-tile className="bg-card border border-border rounded-xl2 shadow-card px-4 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="text-2xl font-semibold text-ink font-mono">{value}</p>
      {compare && <p className="text-xs text-muted">{compare}</p>}
    </div>
  );
}

/** The figures for `days`; "Paying" only for an admin who can see subscriptions. */
export function GrowthFigures({ days }: { days: GrowthRange }) {
  const { hasPermission } = useAdminAuth();
  const growth = useQuery({
    queryKey: ['admin-dashboard-growth', days],
    queryFn: () => adminDashboardApi.growth(days),
    enabled: hasPermission('PLATFORM_STATS_VIEW'),
  });
  // Same query as the "payments failing" row in Waiting on us, so one request serves both.
  const subscriptions = useQuery({
    queryKey: ['home-subscription-health'],
    queryFn: () => adminSubscriptionsApi.health(),
    enabled: hasPermission('SUBSCRIPTION_MANAGEMENT_VIEW'),
  });

  if (!growth.data) {
    return growth.isError
      ? <p className="text-sm text-muted bg-card border border-border rounded-xl2 px-4 py-4">Couldn't load growth figures.</p>
      : null;
  }
  const { current, previous } = growth.data;
  const before = days === 7 ? 'last week' : `previous ${days} days`;
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
      <Tile label="New sign-ups" value={current.signups} compare={`${before} ${previous.signups}`} />
      <Tile label="First imports" value={current.firstImports} compare={`${before} ${previous.firstImports}`} />
      <Tile label="Imports" value={current.imports} compare={`${before} ${previous.imports}`} />
      {subscriptions.data && <Tile label="Paying" value={subscriptions.data.activeCount} />}
    </div>
  );
}
