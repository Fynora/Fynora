import { useEffect, useState } from 'react';
import { RefreshControl, type RefreshControlProps } from 'react-native';
import { hapticImpact } from '../lib/haptics';

/**
 * React Native's RefreshControl with the spec's pull-to-refresh haptic: one impact when the pull is
 * committed. onRefresh is the only event React Native gives -- there is no earlier "threshold
 * reached" -- so that is where it fires. Every pull to refresh goes through here
 * (haptics.guard.test.ts).
 *
 * The spinner is for a pull only. Screens pass "a fetch is running", which is also true of one that
 * started by itself (a stale list reloading as its tab opens). Told to refresh for that tenth of a
 * second, iOS kept the space the spinner had made: an empty band over the screen until it was left.
 *
 * Otherwise a plain props pass-through, so Android's ScrollView, which clones its refreshControl element and
 * hands it the list as a child, works through this wrapper unchanged.
 */
/** How long a pull waits for its fetch to start. Some wait for a change stamp first (lib/changeSync.ts). */
const PULL_STARTS_WITHIN_MS = 2_000;

export function AppRefreshControl({ onRefresh, refreshing, ...rest }: RefreshControlProps) {
  // 'pulled': committed, its fetch not started yet. 'running': showing until that fetch ends.
  const [pull, setPull] = useState<'none' | 'pulled' | 'running'>('none');
  // Adjusted during render (React's pattern for state that follows a prop), so no frame shows the old one.
  if (pull === 'pulled' && refreshing) setPull('running');
  if (pull === 'running' && !refreshing) setPull('none');
  useEffect(() => {
    if (pull !== 'pulled') return;
    const timer = setTimeout(() => setPull('none'), PULL_STARTS_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [pull]);

  return (
    <RefreshControl
      {...rest}
      refreshing={refreshing && pull !== 'none'}
      onRefresh={() => {
        hapticImpact();
        setPull('pulled');
        onRefresh?.();
      }}
    />
  );
}
