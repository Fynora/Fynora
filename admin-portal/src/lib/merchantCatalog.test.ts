import { describe, it, expect } from 'vitest';
import { lastSeenLabel, needsARule, toSortLabel } from './merchantCatalog';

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

describe('toSortLabel and needsARule', () => {
  it('shows whole percents rounded down, <1% for a sliver, and a dash with no purchases', () => {
    expect(toSortLabel(2, 3)).toBe('66%');
    expect(toSortLabel(0, 5)).toBe('0%');
    expect(toSortLabel(1, 1000)).toBe('<1%');
    expect(toSortLabel(5, 5)).toBe('100%');
    expect(toSortLabel(29, 100)).toBe('29%');
    expect(toSortLabel(57, 100)).toBe('57%');
    expect(toSortLabel(0, 0)).toBe('—');
  });

  it('never shows the line beside a share the line does not flag', () => {
    expect(needsARule(20, 100, 20)).toBe(true);
    expect(toSortLabel(20, 100)).toBe('20%');
    expect(needsARule(199, 1000, 20)).toBe(false);
    expect(toSortLabel(199, 1000)).toBe('19%');
    expect(needsARule(0, 0, 20)).toBe(false);
    expect(needsARule(7, 35, 20)).toBe(true);
    expect(needsARule(3, 15, 20)).toBe(true);
  });
});
