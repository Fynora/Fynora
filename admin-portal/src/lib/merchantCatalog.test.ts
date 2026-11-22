import { describe, it, expect } from 'vitest';
import { lastSeenLabel, needsARule, toSortPercent } from './merchantCatalog';

describe('lastSeenLabel', () => {
  const today = new Date(2026, 10, 22, 23, 30);

  it('says today, yesterday or days ago within a month, then the date', () => {
    expect(lastSeenLabel('2026-11-22', today)).toBe('today');
    expect(lastSeenLabel('2026-11-21', today)).toBe('yesterday');
    expect(lastSeenLabel('2026-10-24', today)).toBe('29 days ago');
    expect(lastSeenLabel('2026-10-23', today)).toBe('23 Oct 2026');
  });

  it('says today for a date after today, and a dash for never', () => {
    expect(lastSeenLabel('2026-11-25', today)).toBe('today');
    expect(lastSeenLabel(null, today)).toBe('—');
  });

  it('counts calendar days across a clock change', () => {
    expect(lastSeenLabel('2026-03-01', new Date(2026, 2, 30, 1, 0))).toBe('29 days ago');
  });
});

describe('toSortPercent and needsARule', () => {
  it('rounds the share and has none without purchases', () => {
    expect(toSortPercent(1, 3)).toBe(33);
    expect(toSortPercent(0, 0)).toBeNull();
  });

  it('puts exactly the line on it, and a share that rounds up to it below', () => {
    expect(needsARule(20, 100, 20)).toBe(true);
    expect(needsARule(199, 1000, 20)).toBe(false);
    expect(toSortPercent(199, 1000)).toBe(20);
    expect(needsARule(0, 0, 20)).toBe(false);
  });
});
