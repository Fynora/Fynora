import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dashboardApi } from '../api/endpoints';
import { safeStorage } from './safeStorage';

/**
 * Which dashboard to show. The server decides (DASHBOARD_MONEY_FLOW), so a store build can be undone
 * without another one. Kept for one release: it goes with ClassicDashboardScreen.
 */
const KEY = 'finora_dashboard_money_flow';

export function useMoneyFlowDashboard(): 'new' | 'classic' | 'waiting' {
  const { data, fetchStatus } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  // An answer saved by an older version of the app has no such field, and counts as no answer.
  const answer = data?.moneyFlowEnabled;
  const [last, setLast] = useState<{ value: string | null } | null>(null);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    let here = true;
    void safeStorage.getItem(KEY).then((value) => { if (here) setLast({ value }); });
    return () => { here = false; };
  }, []);
  useEffect(() => {
    if (answer !== undefined) void safeStorage.setItem(KEY, answer ? 'on' : 'off');
  }, [answer]);

  if (answer !== undefined) return answer ? 'new' : 'classic';
  if (last?.value) return last.value === 'off' ? 'classic' : 'new';
  // Nothing to go on. Once asking has ended, the new page says what went wrong and offers to try again.
  // It stays from then on, whatever is being asked: the page asks for this same summary as it opens, so going
  // back to waiting would take it away, and opening it again would ask again, without end.
  if (opened) return 'new';
  if (last === null || fetchStatus === 'fetching') return 'waiting';
  setOpened(true);
  return 'new';
}

/** The value belongs to the account that was signed in. */
export function forgetDashboardSwitch(): Promise<void> {
  return safeStorage.removeItem(KEY);
}
