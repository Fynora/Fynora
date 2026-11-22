import { useQuery } from '@tanstack/react-query';
import { adminDashboardApi } from '../api/endpoints';
import { useAdminAuth } from '../context/AdminAuthContext';

/**
 * Platform Activity chart data (dashboard redesign PR4) for the last `days` days (7 or 30, admin
 * home redesign PR 3) -- its own query rather than folded into useDashboardOverview, since only
 * Dashboard.tsx needs it, unlike the overview data NotificationBell also shares. The range is in
 * the key, so switching asks again and each range is cached on its own. `enabled` mirrors the same
 * @PreAuthorize("hasAuthority('PLATFORM_STATS_VIEW')") gate as GET /admin/dashboard/overview and
 * /activation-funnel -- see useDashboardOverview's own doc comment for why this matters.
 */
export function useActivityTrend(days: 7 | 30 = 7) {
  const { hasPermission } = useAdminAuth();
  const canSeeTrend = hasPermission('PLATFORM_STATS_VIEW');
  return useQuery({
    queryKey: ['admin-dashboard-activity-trend', days],
    queryFn: () => adminDashboardApi.activityTrend(days),
    enabled: canSeeTrend,
  });
}
