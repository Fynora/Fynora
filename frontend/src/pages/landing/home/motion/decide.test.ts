import { describe, expect, it } from 'vitest';
import { PHONES_PLAIN, decide, type DecideInput } from './decide';

const ok: DecideInput = { reducedMotion: false, motionOff: false, scale: 1, scrollY: 0, trigger: 'auto', supported: true, smallTouchScreen: false };

describe('decide', () => {
  it('runs the film when all five conditions hold', () => {
    expect(decide(ok)).toEqual({ film: true, reason: null, canRun: true });
  });

  it.each([
    [{ reducedMotion: true }, 'reduced-motion', false],
    [{ motionOff: true }, 'motion-off', true],
    [{ scale: 0 }, 'no-fit', false],
    [{ scrollY: 1 }, 'scrolled', true],
    [{ supported: false }, 'unsupported', false],
  ] as const)('%j alone forces plain: %s', (change, reason, canRun) => {
    expect(decide({ ...ok, ...change })).toEqual({ film: false, reason, canRun });
  });

  it('lets the visitor or a turn of the phone start the film from anywhere', () => {
    expect(decide({ ...ok, scrollY: 900, trigger: 'visitor' }).film).toBe(true);
    expect(decide({ ...ok, scrollY: 900, trigger: 'resize' }).film).toBe(true);
  });

  it('gives the first reason that applies, in the order of the list', () => {
    const all = { reducedMotion: true, motionOff: true, scale: 0, scrollY: 50, supported: false };
    expect(decide({ ...ok, ...all }).reason).toBe('reduced-motion');
    expect(decide({ ...ok, ...all, reducedMotion: false }).reason).toBe('motion-off');
    expect(decide({ ...ok, ...all, reducedMotion: false, motionOff: false }).reason).toBe('no-fit');
    expect(decide({ ...ok, ...all, reducedMotion: false, motionOff: false, scale: 1 }).reason).toBe('scrolled');
    expect(decide({ ...ok, ...all, reducedMotion: false, motionOff: false, scale: 1, scrollY: 0 }).reason).toBe('unsupported');
  });

  // `canRun` is what a "play the film" control goes by. It must not be offered when turning
  // movement on, or going back to the top, would still not start the film.
  it('says the film cannot run when a second, lasting reason stands behind the first', () => {
    expect(decide({ ...ok, motionOff: true, supported: false })).toEqual({ film: false, reason: 'motion-off', canRun: false });
    expect(decide({ ...ok, motionOff: true, scale: 0 })).toEqual({ film: false, reason: 'motion-off', canRun: false });
    expect(decide({ ...ok, scrollY: 400, supported: false })).toEqual({ film: false, reason: 'scrolled', canRun: false });
    expect(decide({ ...ok, motionOff: true, scrollY: 400 })).toEqual({ film: false, reason: 'motion-off', canRun: true });
  });

  it('counts the page as scrolled from one whole pixel, and only on its own first look', () => {
    expect(decide({ ...ok, scrollY: 0.6 }).film).toBe(true);
    // An iPhone reports a place above the top while the page is pulled down.
    expect(decide({ ...ok, scrollY: -40 }).film).toBe(true);
    expect(decide({ ...ok, scrollY: 1 }).reason).toBe('scrolled');
  });

  it('takes a scale that is not a size above nothing as "does not fit"', () => {
    expect(decide({ ...ok, scale: -1 }).reason).toBe('no-fit');
    expect(decide({ ...ok, scale: Number.NaN }).reason).toBe('no-fit');
    expect(decide({ ...ok, scale: 0.85 }).film).toBe(true);
  });

  it('shows phones the film unless the phones switch is set', () => {
    expect(PHONES_PLAIN).toBe(false);
    expect(decide({ ...ok, smallTouchScreen: true })).toEqual({ film: true, reason: null, canRun: true });
    expect(decide({ ...ok, smallTouchScreen: true }, true)).toEqual({ film: false, reason: 'phone', canRun: false });
    expect(decide({ ...ok, smallTouchScreen: false }, true).film).toBe(true);
    // Last in the list: any other reason is given first.
    expect(decide({ ...ok, smallTouchScreen: true, supported: false }, true).reason).toBe('unsupported');
  });
});
