import { accountCode, FYN_SEEN_PREFIX, fynSeenKey } from './accountCode';
import { DASHBOARD_QUICK_SORT_KEY } from './dashboardQuickSort';
import { safeStorage } from './safeStorage';

/**
 * Until December 2026 two values that stay after sign-out held the account's email address. This
 * swaps the address for the account's short code in browsers that still have them, on every page
 * load, signed in or not. What the person had already dismissed stays dismissed.
 */
export function replaceStoredEmails(): void {
  for (const key of safeStorage.keys()) {
    if (!key.startsWith(FYN_SEEN_PREFIX) || !key.includes('@')) continue;
    safeStorage.setItem(fynSeenKey(key.slice(FYN_SEEN_PREFIX.length)), safeStorage.getItem(key) ?? 'true');
    safeStorage.removeItem(key);
  }
  const hidden = safeStorage.getItem(DASHBOARD_QUICK_SORT_KEY);
  if (hidden?.includes('@')) {
    const bar = hidden.lastIndexOf('|');
    safeStorage.setItem(DASHBOARD_QUICK_SORT_KEY, `${accountCode(hidden.slice(0, bar))}${hidden.slice(bar)}`);
  }
}
