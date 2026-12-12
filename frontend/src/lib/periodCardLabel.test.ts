import { describe, expect, it } from 'vitest';
import { rangeCardLabel } from './periodCardLabel';

describe('rangeCardLabel', () => {
  it('names the months of a range in one year', () => {
    expect(rangeCardLabel('2026-06-01', '2026-11-30')).toBe('Jun–Nov 2026');
  });
  it('names both years when a range crosses a year', () => {
    expect(rangeCardLabel('2025-12-01', '2026-02-28')).toBe('Dec 2025–Feb 2026');
  });
  it('names one month when start and end are in the same month', () => {
    expect(rangeCardLabel('2026-11-01', '2026-11-30')).toBe('Nov 2026');
  });
});
