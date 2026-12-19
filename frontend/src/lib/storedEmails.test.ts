import { beforeEach, describe, expect, it } from 'vitest';
import { accountCode, fynSeenKey } from './accountCode';
import { DASHBOARD_QUICK_SORT_KEY, isHiddenToday } from './dashboardQuickSort';
import { replaceStoredEmails } from './storedEmails';

const stored = () => JSON.stringify({ ...localStorage });

describe('replaceStoredEmails', () => {
  beforeEach(() => localStorage.clear());

  it('swaps each email for its code and keeps what was dismissed', () => {
    localStorage.setItem('finora_fyn_seen_Jane@example.com', 'true');
    localStorage.setItem('finora_fyn_seen_sam@example.com', 'true');
    localStorage.setItem(DASHBOARD_QUICK_SORT_KEY, 'jane@example.com|2026-12-19');

    replaceStoredEmails();

    expect(stored()).not.toContain('@');
    expect(localStorage.getItem(fynSeenKey('jane@example.com'))).toBe('true');
    expect(localStorage.getItem(fynSeenKey('sam@example.com'))).toBe('true');
    expect(isHiddenToday(localStorage.getItem(DASHBOARD_QUICK_SORT_KEY), 'jane@example.com', new Date(2026, 11, 19))).toBe(true);
  });

  it('leaves new values and other keys alone, and is safe to run again', () => {
    localStorage.setItem('finora_fyn_seen_anonymous', 'true');
    localStorage.setItem(fynSeenKey('jane@example.com'), 'true');
    localStorage.setItem(DASHBOARD_QUICK_SORT_KEY, `${accountCode('jane@example.com')}|2026-12-19`);
    localStorage.setItem('finora_email', 'jane@example.com');
    const before = stored();

    replaceStoredEmails();
    replaceStoredEmails();

    expect(stored()).toBe(before);
  });

  it('does nothing in an empty browser', () => {
    replaceStoredEmails();
    expect(localStorage.length).toBe(0);
  });
});
