import { describe, expect, it } from 'vitest';
import { coveredLine, monthFrom, monthName, monthsList, signed, stairs } from './insightsPage';

describe('months in words', () => {
  it('adds a year only when the month is a year or more away', () => {
    expect(monthName('2026-11')).toBe('November');
    expect(monthName('2025-12', '2026-11')).toBe('December');
    expect(monthName('2025-11', '2026-11')).toBe('November 2025');
  });

  it('steps over a year end', () => {
    expect(monthFrom('2026-01', -1)).toBe('2025-12');
    expect(monthFrom('2026-12', 1)).toBe('2027-01');
  });

  it('gives a run of months its ends, and names each when one is missing', () => {
    expect(monthsList(['2026-08', '2026-09', '2026-10'], '2026-11')).toBe('August to October');
    expect(monthsList(['2026-09', '2026-10'], '2026-11')).toBe('September and October');
    expect(monthsList(['2025-12', '2026-01'], '2026-02')).toBe('December and January');
    expect(monthsList(['2026-07', '2026-09', '2026-10'], '2026-11')).toBe('July, September and October');
    expect(monthsList(['2026-10'], '2026-11')).toBe('October');
  });

  it('says which days the figures cover', () => {
    expect(coveredLine('2026-11-01', '2026-11-30')).toBe('Based on your statements for 1 to 30 November.');
    expect(coveredLine('2026-11-04', '2026-11-04')).toBe('Based on your statements for 4 November.');
  });
});

describe('signed', () => {
  it('always carries its direction, and none at zero', () => {
    expect([signed(4860), signed(-900), signed(0), signed(-0.4), signed(1234567)])
      .toEqual(['+₹4,860', '−₹900', '₹0', '₹0', '+₹12,34,567']);
  });
});

describe('stairs', () => {
  it('starts each bar where the one before it ended', () => {
    expect(stairs([600, 400])).toEqual([{ left: 0, width: 60 }, { left: 60, width: 40 }]);
    expect(stairs([-600, -400])).toEqual([{ left: 40, width: 60 }, { left: 0, width: 40 }]);
    // Up 800, back 500, up 200: the track is the 800 it reached.
    expect(stairs([800, -500, 200])).toEqual([{ left: 0, width: 100 }, { left: 37.5, width: 62.5 }, { left: 37.5, width: 25 }]);
  });

  it.each([
    [[1]], [[-1]], [[500, -500]], [[-700, 900, -200, 0]], [[90000, 1]], [[1, 90000, -90002]], [[0, 0]], [[]],
  ])('keeps %j inside the track, every bar wide enough to see', (changes) => {
    for (const { left, width } of stairs(changes)) {
      expect(left).toBeGreaterThanOrEqual(0);
      expect(width).toBeGreaterThanOrEqual(0.8);
      expect(left + width).toBeLessThanOrEqual(100 + 1e-9);
    }
  });
});
