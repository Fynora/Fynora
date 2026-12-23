import { describe, expect, it, vi } from 'vitest';
import { FIT, findScale, startScale, type Probe } from './fit';
import { layoutMode, type LayoutMode } from './mode';

const always = (): Probe => ({ fits: true, readable: true });

describe('startScale', () => {
  it('is full size on a wide screen', () => {
    expect(startScale(layoutMode(1440, 860), 1440)).toBe(1);
    expect(startScale(layoutMode(1000, 620), 1000)).toBe(1);
  });

  it('is the width against 320px in one column, and never above full size', () => {
    expect(startScale(layoutMode(320, 640), 320)).toBe(1);
    expect(startScale(layoutMode(390, 800), 390)).toBe(1);
    expect(startScale(layoutMode(280, 653), 280)).toBe(0.875);
    expect(startScale(layoutMode(999, 800), 999)).toBe(1);
  });

  it('is the width against 620px in the compact layout, and never above full size', () => {
    expect(startScale(layoutMode(844, 390), 844)).toBe(1);
    // The rule today makes compact at least 800px wide, so the sum only matters if that changes.
    const compact: LayoutMode = { wide: false, compact: true, oneColumn: false, sectionsOneColumn: false, short: true };
    expect(startScale(compact, 558)).toBe(0.9);
  });
});

describe('findScale', () => {
  it('keeps full size when it fits', () => {
    expect(findScale(1, always)).toBe(1);
  });

  it('asks once when the first size fits and can be read', () => {
    const probe = vi.fn(always);
    findScale(0.92, probe);
    expect(probe.mock.calls).toEqual([[0.92]]);
  });

  it('is plain when nothing fits', () => {
    expect(findScale(1, () => ({ fits: false, readable: true }))).toBe(0);
  });

  it('is plain below the floor without probing', () => {
    const probe = vi.fn(always);
    expect(findScale(startScale(layoutMode(270, 600), 270), probe)).toBe(0);
    expect(probe).not.toHaveBeenCalled();
  });

  it('is plain without probing when the first size is not a number', () => {
    const probe = vi.fn(always);
    expect(findScale(Number.NaN, probe)).toBe(0);
    expect(probe).not.toHaveBeenCalled();
  });

  it('finds the largest scale that fits', () => {
    const k = findScale(1, (s) => ({ fits: s <= 0.9, readable: true }));
    expect(k).toBeGreaterThan(0.88);
    expect(k).toBeLessThanOrEqual(0.9);
  });

  it('steps down to a readable scale, and gives up at the floor', () => {
    expect(findScale(1, (s) => ({ fits: s <= 0.95, readable: s <= 0.9 }))).toBeLessThanOrEqual(0.9);
    expect(findScale(1, (s) => ({ fits: s <= 0.95, readable: false }))).toBe(0);
  });

  // A smaller stage can be readable where a larger one is not: its rows get taller and the
  // larger type comes back. So a size that fits but cannot be read is not the end of the search.
  it('steps down from the first size itself when that fits but cannot be read', () => {
    const k = findScale(1, (s) => ({ fits: true, readable: s <= 0.97 }));
    expect(k).toBeCloseTo(0.96, 10);
  });

  it('takes the floor itself when only the floor can be read', () => {
    expect(findScale(1, (s) => ({ fits: s <= 0.95, readable: s <= 0.85 }))).toBe(FIT.floor);
    expect(findScale(1, (s) => ({ fits: s <= 0.85, readable: true }))).toBe(FIT.floor);
  });

  it('works when the first size is the floor', () => {
    const probe = vi.fn(always);
    expect(findScale(FIT.floor, probe)).toBe(FIT.floor);
    expect(probe).toHaveBeenCalledTimes(1);
    const never = vi.fn((): Probe => ({ fits: true, readable: false }));
    expect(findScale(FIT.floor, never)).toBe(0);
    expect(never).toHaveBeenCalledTimes(1);
  });

  it('never returns a scale under 85%', () => {
    for (const limit of [0.851, 0.86, 0.9, 0.99]) expect(findScale(1, (s) => ({ fits: s <= limit, readable: true }))).toBeGreaterThanOrEqual(0.85);
  });

  // Each question lays the page out again in the browser, so the search has to stay short, and
  // must never try a size outside the range it was given.
  it('asks about no size twice, none outside the range, and no more than fifteen in all', () => {
    const shapes: ((s: number) => Probe)[] = [
      (s) => ({ fits: s <= 0.95, readable: false }),
      (s) => ({ fits: true, readable: false }),
      (s) => ({ fits: s <= 0.851, readable: false }),
      (s) => ({ fits: s <= 0.9, readable: s <= 0.86 }),
      () => ({ fits: false, readable: false }),
    ];
    for (const first of [1, 0.97, 0.9, 0.86]) {
      for (const shape of shapes) {
        const probe = vi.fn(shape);
        findScale(first, probe);
        const asked = probe.mock.calls.map(([k]) => k);
        expect(new Set(asked).size, `sizes asked from ${first}: ${asked.join(' ')}`).toBe(asked.length);
        for (const k of asked) {
          expect(k).toBeGreaterThanOrEqual(FIT.floor);
          expect(k).toBeLessThanOrEqual(first);
        }
        expect(asked.length).toBeLessThanOrEqual(15);
      }
    }
  });

  it('returns only a size it asked about and was told fits and can be read', () => {
    for (const limit of [0.853, 0.87, 0.91, 0.94, 0.985]) {
      for (const readableBelow of [0.85, 0.862, 0.9, 1]) {
        const good: number[] = [];
        const k = findScale(1, (s) => {
          const answer = { fits: s <= limit, readable: s <= readableBelow };
          if (answer.fits && answer.readable) good.push(s);
          return answer;
        });
        if (k === 0) expect(good).toEqual([]);
        else expect(good).toContain(k);
      }
    }
  });
});
