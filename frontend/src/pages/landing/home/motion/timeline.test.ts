import { describe, expect, it } from 'vitest';
import { CHECK, FILM, PINS, SKIP_LONGER_THAN, easeOut, seg, smooth } from './timeline';

describe('the film’s timetable', () => {
  it('starts at 0, ends at 4.35 and never runs backwards', () => {
    const marks = [FILM.flatten, FILM.check, FILM.sort, FILM.see, FILM.labels].flat();
    expect(Math.min(...marks)).toBe(0);
    expect(Math.max(...marks)).toBeLessThanOrEqual(FILM.end);
    expect(FILM.end).toBe(4.35);
    for (const [a, b] of [FILM.flatten, FILM.headlineLeaves, FILM.check, FILM.sort, FILM.see, FILM.labels]) expect(a).toBeLessThan(b);
    expect([...FILM.railFrom]).toEqual([...FILM.railFrom].sort((x, y) => x - y));
    FILM.railFrom.forEach((from, i) => {
      expect(FILM.jumpTo[i]).toBeGreaterThanOrEqual(from);
      expect(FILM.jumpTo[i]).toBeLessThan(FILM.railTo[i]);
    });
  });

  // Upload, Check, Sort, See: each part of the film starts where the rail says it does.
  it('gives the rail one stretch per part, each ending where the next begins', () => {
    expect(FILM.railFrom).toHaveLength(4);
    expect(FILM.railTo).toHaveLength(4);
    expect(FILM.jumpTo).toHaveLength(4);
    FILM.railTo.slice(0, -1).forEach((to, i) => expect(to).toBe(FILM.railFrom[i + 1]));
    expect([FILM.railFrom[1], FILM.railFrom[2], FILM.railFrom[3]]).toEqual([FILM.check[0], FILM.sort[0], FILM.see[0]]);
  });

  it('lets the bar be pressed only once the labels have begun to show, and before the film ends', () => {
    expect(FILM.barPressableFrom).toBeGreaterThan(FILM.labels[0]);
    expect(FILM.barPressableFrom).toBeLessThan(FILM.end);
  });

  it('orders the steps of the check: held, released, matched, counted', () => {
    expect(CHECK.heldFrom).toBeGreaterThan(0);
    expect(CHECK.heldFrom).toBeLessThan(CHECK.heldTo);
    expect(CHECK.heldTo).toBeLessThan(CHECK.matchedFrom);
    expect(CHECK.matchedFrom).toBeLessThan(CHECK.countDoneAt);
    expect(CHECK.countDoneAt).toBeLessThanOrEqual(1);
  });

  it('pins the film for its own length and offers Skip only on the long parts', () => {
    expect(PINS.film).toBe(FILM.end);
    expect(Object.entries(PINS).filter(([, n]) => n > SKIP_LONGER_THAN).map(([k]) => k)).toEqual(['film', 'months']);
  });
});

describe('seg', () => {
  it('is how far x is from a to b, held between 0 and 1', () => {
    expect(seg(1, 1, 3)).toBe(0);
    expect(seg(2, 1, 3)).toBe(0.5);
    expect(seg(3, 1, 3)).toBe(1);
    expect(seg(0, 1, 3)).toBe(0);
    expect(seg(9, 1, 3)).toBe(1);
  });

  it('is a step when a and b are the same, and never NaN', () => {
    expect(seg(1.99, 2, 2)).toBe(0);
    expect(seg(2, 2, 2)).toBe(1);
    expect(seg(Number.NaN, 0, 1)).toBe(0);
  });
});

describe('the two easings', () => {
  it('start at 0, end at 1 and hold outside that', () => {
    for (const ease of [smooth, easeOut]) {
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      expect(ease(-3)).toBe(0);
      expect(ease(7)).toBe(1);
      expect(ease(Number.NaN)).toBe(0);
    }
  });

  it('smooth is x*x*(3-2x): slow at both ends, half way at the half', () => {
    expect(smooth(0.5)).toBe(0.5);
    expect(smooth(0.25)).toBeCloseTo(0.15625, 10);
    expect(smooth(0.75)).toBeCloseTo(0.84375, 10);
  });

  it('easeOut is 1-(1-x)^4: fast first, then settling', () => {
    expect(easeOut(0.5)).toBeCloseTo(0.9375, 10);
    expect(easeOut(0.25)).toBeCloseTo(1 - 0.75 ** 4, 10);
  });

  it('never go backwards', () => {
    for (const ease of [smooth, easeOut]) {
      let last = 0;
      for (let x = 0; x <= 1.0001; x += 0.01) {
        const now = ease(x);
        expect(now).toBeGreaterThanOrEqual(last);
        last = now;
      }
    }
  });
});
