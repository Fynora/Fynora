import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FilmSection } from '../FilmSection';
import type { FilmLayout } from './filmPose';
import type { Clock } from './loop';
import { startHomeMotion, type MotionEnv, type MotionState } from './index';
import { FILM } from './timeline';

/** A clock whose frames the test fires by hand. */
function fakeClock() {
  let next = 1;
  const waiting = new Map<number, (t: number) => void>();
  const clock = {
    y: 0,
    now: () => 0,
    raf(cb: (t: number) => void) {
      waiting.set(next, cb);
      return next++;
    },
    caf(id: number) {
      waiting.delete(id);
    },
    scrollY: () => clock.y,
    fire(t: number) {
      const due = [...waiting.values()];
      waiting.clear();
      for (const cb of due) cb(t);
    },
    pending: () => waiting.size,
  };
  return clock satisfies Clock;
}

/** A layout as the measuring code would give it for a wide screen of 1440 by 800. */
const LAYOUT: FilmLayout = {
  oneColumn: false,
  compact: false,
  stageW: 1440,
  stageH: 800,
  W: 1240,
  L: 100,
  sheetW: 600,
  sheetH: 632,
  rest: { sheetH: 632, rowH: 41, headH: 92 },
  rowH: 41,
  headH: 92,
  hero: { x: 1080, y: 560, s: 1.1 },
  check: { x: 1040, y: 434 },
  barY: 400,
  barH: 160,
  hop: 40,
  nameShift: 60,
  depth: 1,
};
const SCREEN = 800;

/** Observers that count how many are watching, and let a test fire them. */
function fakeObservers() {
  const live = { resize: new Set<FakeObserver>(), intersection: new Set<FakeObserver>() };
  class FakeObserver {
    readonly targets = new Set<Element>();
    constructor(
      readonly kind: 'resize' | 'intersection',
      readonly callback: (entries: unknown[], observer: unknown) => void,
    ) {}
    observe(target: Element) {
      this.targets.add(target);
      live[this.kind].add(this);
    }
    unobserve(target: Element) {
      this.targets.delete(target);
      if (!this.targets.size) live[this.kind].delete(this);
    }
    disconnect() {
      this.targets.clear();
      live[this.kind].delete(this);
    }
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal(
    'ResizeObserver',
    class extends FakeObserver {
      constructor(callback: (entries: unknown[], observer: unknown) => void) {
        super('resize', callback);
      }
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class extends FakeObserver {
      constructor(callback: (entries: unknown[], observer: unknown) => void) {
        super('intersection', callback);
      }
    },
  );
  return {
    watching: () => live.resize.size + live.intersection.size,
    /** Tells every top watcher that the top of the page is on screen. */
    topSeen() {
      for (const o of [...live.intersection]) o.callback([{ isIntersecting: true, intersectionRatio: 1 }], o);
    },
  };
}

/** A media query a test can flip, which counts who is listening. */
function fakeQuery(matches: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    set(value: boolean) {
      query.matches = value;
      for (const fn of [...listeners]) fn();
    },
    listening: () => listeners.size,
  };
  return query;
}

describe('startHomeMotion', () => {
  let root: HTMLElement;
  let clock: ReturnType<typeof fakeClock>;
  let observers: ReturnType<typeof fakeObservers>;
  let reduced: ReturnType<typeof fakeQuery>;
  let measure: ReturnType<typeof vi.fn<MotionEnv['measure']>>;
  let supported: ReturnType<typeof vi.fn<() => boolean>>;
  let states: MotionState[];
  let windowListeners: number;
  /** How many times the film has scrolled the page. */
  let scrolls: number;

  const env = (): MotionEnv => ({ clock, measure, supported, reducedMotion: reduced as unknown as MediaQueryList, back: true });
  const start = () => startHomeMotion(root, (s) => states.push(s), env());
  const last = () => states[states.length - 1];
  /** Lets the film catch up with the scroll position. */
  const settle = () => {
    for (let t = 0; t < 4000; t += 16) clock.fire(t);
  };

  beforeEach(() => {
    render(
      <MemoryRouter>
        <div className="marketing home-film" data-home-film="">
          <span className="hf-top-sentinel" />
          <main>
            <FilmSection />
          </main>
        </div>
      </MemoryRouter>,
    );
    root = document.querySelector<HTMLElement>('[data-home-film]')!;
    // jsdom lays nothing out: the screen marker is given the height of the screen by hand.
    const marker = root.querySelector<HTMLElement>('[data-screen]')!;
    marker.getBoundingClientRect = () => ({ height: SCREEN, width: 0, top: 0, left: 0, right: 0, bottom: SCREEN, x: 0, y: 0, toJSON: () => ({}) });

    clock = fakeClock();
    // ...and the film's section, which starts at the top of the page, moves up as the page scrolls.
    const section = root.querySelector<HTMLElement>('.hf-film')!;
    section.getBoundingClientRect = () => ({ height: 0, width: 0, top: -clock.y, left: 0, right: 0, bottom: -clock.y, x: 0, y: -clock.y, toJSON: () => ({}) });
    observers = fakeObservers();
    reduced = fakeQuery(false);
    measure = vi.fn<MotionEnv['measure']>(() => ({ scale: 1, layout: LAYOUT }));
    supported = vi.fn(() => true);
    states = [];

    windowListeners = 0;
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((...args: Parameters<typeof add>) => {
      windowListeners += 1;
      add(...args);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((...args: Parameters<typeof remove>) => {
      windowListeners -= 1;
      remove(...args);
    });
    scrolls = 0;
    vi.spyOn(window, 'scrollTo').mockImplementation(((options: ScrollToOptions) => {
      scrolls += 1;
      clock.y = options.top ?? 0;
    }) as typeof window.scrollTo);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is plain until started, then switches the film on at the top of the page', () => {
    expect(root).not.toHaveAttribute('data-film');
    const motion = start();
    expect(root).toHaveAttribute('data-film', 'on');
    expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 0 });
    motion.stop();
  });

  it('stays plain for a visitor who asked for less movement', () => {
    reduced.matches = true;
    const motion = start();
    expect(root).not.toHaveAttribute('data-film');
    expect(last()).toEqual({ film: false, canRun: false, reason: 'reduced-motion', step: 0 });
    expect(clock.pending()).toBe(0);
    motion.stop();
  });

  it('stays plain on a screen the film does not fit', () => {
    measure.mockReturnValue({ scale: 0, layout: null });
    const motion = start();
    expect(root).not.toHaveAttribute('data-film');
    expect(last()).toEqual({ film: false, canRun: false, reason: 'no-fit', step: 0 });
    motion.stop();
  });

  it('stays plain, and measures nothing, in a browser that lacks what the film needs', () => {
    supported.mockReturnValue(false);
    const motion = start();
    expect(root).not.toHaveAttribute('data-film');
    expect(last()).toEqual({ film: false, canRun: false, reason: 'unsupported', step: 0 });
    expect(measure).not.toHaveBeenCalled();
    motion.stop();
  });

  it('stays plain for a visitor who is part-way down, and switches on once they are back at the top', () => {
    clock.y = 300;
    const motion = start();
    expect(root).not.toHaveAttribute('data-film');
    expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });

    // The top of the page coming into view is not yet the top itself.
    clock.y = 5;
    observers.topSeen();
    expect(root).not.toHaveAttribute('data-film');

    clock.y = 0;
    observers.topSeen();
    expect(root).toHaveAttribute('data-film', 'on');
    expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 0 });
    expect(scrolls).toBe(0);
    motion.stop();
  });

  it('says which step the film is at as the visitor scrolls', () => {
    const motion = start();
    clock.y = 1.5 * SCREEN;
    settle();
    expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 1 });
    clock.y = 3.5 * SCREEN;
    settle();
    expect(last().step).toBe(3);
    // One message for each change, none for a frame on which nothing changed.
    expect(states.map((s) => s.step)).toEqual([0, 1, 2, 3]);
    motion.stop();
  });

  it('knows where a step of the film starts, and nothing about the rest of the page', () => {
    clock.y = 300;
    const motion = start();
    expect(motion.yFor('how')).toBeNull();
    clock.y = 0;
    observers.topSeen();
    expect(motion.yFor('how')).toBeCloseTo(1.03 * SCREEN, 5);
    expect(motion.yFor('film')).toBe(0);
    expect(motion.yFor('pricing')).toBeNull();
    motion.stop();
    expect(motion.yFor('how')).toBeNull();
  });

  it('keeps the visitor at the same moment of the film when the screen changes size', () => {
    const motion = start();
    clock.y = 2.5 * SCREEN;
    settle();
    const marker = root.querySelector<HTMLElement>('[data-screen]')!;
    marker.getBoundingClientRect = () => ({ height: 400, width: 0, top: 0, left: 0, right: 0, bottom: 400, x: 0, y: 0, toJSON: () => ({}) });
    window.dispatchEvent(new Event('resize'));
    clock.fire(5000);
    expect(measure).toHaveBeenCalledTimes(2);
    expect(clock.y).toBeCloseTo(2.5 * 400, 5);
    expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 2 });
    motion.stop();
  });

  it('measures once for a burst of size changes, and not at all when the size is the same', () => {
    const motion = start();
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    clock.fire(16);
    expect(measure).toHaveBeenCalledTimes(1);
    motion.stop();
  });

  it('goes back to the plain page when the visitor asks for less movement, and leaves the film from then on', () => {
    const motion = start();
    reduced.set(true);
    expect(root).not.toHaveAttribute('data-film');
    expect(last()).toEqual({ film: false, canRun: false, reason: 'reduced-motion', step: 0 });
    expect(motion.yFor('how')).toBeNull();
    motion.stop();
  });

  it('marks the first time the film is ready, once', () => {
    const mark = vi.spyOn(performance, 'mark');
    const motion = start();
    reduced.set(true);
    reduced.set(false);
    expect(root).toHaveAttribute('data-film', 'on');
    expect(mark.mock.calls.filter(([name]) => name === 'home-film-ready')).toHaveLength(1);
    motion.stop();
  });

  it('leaves nothing behind after stop', () => {
    const snapshot = () => ({
      page: root.outerHTML,
      html: [document.documentElement.className, document.documentElement.getAttribute('style')],
      body: [document.body.className, document.body.getAttribute('style')],
      watching: observers.watching(),
      windowListeners,
      queryListeners: reduced.listening(),
      frames: clock.pending(),
    });
    const before = snapshot();

    const motion = start();
    for (const u of [0.3, 1.2, 1.6, 2.5, 3.4, 4.2, 4.35]) {
      clock.y = u * SCREEN;
      settle();
    }
    expect(root.outerHTML).not.toBe(before.page);
    motion.stop();

    expect(snapshot()).toEqual(before);
    // And nothing wakes up later.
    window.dispatchEvent(new Event('resize'));
    observers.topSeen();
    reduced.set(true);
    clock.fire(9000);
    expect(snapshot()).toEqual({ ...before });
    expect(states.filter((s) => !s.film)).toEqual([]);
  });

  it('is harmless to start twice: the second start ends the first', () => {
    const first: MotionState[] = [];
    startHomeMotion(root, (s) => first.push(s), env());
    const told = first.length;
    const motion = start();
    clock.y = 1.5 * SCREEN;
    settle();
    expect(first).toHaveLength(told);
    expect(last().step).toBe(1);
    expect(observers.watching()).toBe(1);
    motion.stop();
    expect(observers.watching()).toBe(0);
    expect(clock.pending()).toBe(0);
    expect(root).not.toHaveAttribute('data-film');
  });

  it('creates no element, and no canvas', () => {
    const create = vi.spyOn(document, 'createElement');
    const count = document.querySelectorAll('*').length;
    const motion = start();
    for (const u of [0.5, 2.5, 4.2]) {
      clock.y = u * SCREEN;
      settle();
    }
    expect(create).not.toHaveBeenCalled();
    expect(document.querySelectorAll('*')).toHaveLength(count);
    expect(document.querySelector('canvas')).toBeNull();
    motion.stop();
  });

  // The design doc, "Reading order and accessibility": counting numbers are hidden from screen
  // readers. A number part-way through its count is the film's picture, not a fact.
  it('hides a number from screen readers while it counts, and gives it back once it is whole', () => {
    const rows = root.querySelector<HTMLElement>('[data-counter="rows"]')!;
    const whole = rows.textContent;
    const motion = start();

    clock.y = 1.5 * SCREEN;
    settle();
    expect(rows.textContent).not.toBe(whole);
    expect(rows).toHaveAttribute('aria-hidden', 'true');

    clock.y = 2.08 * SCREEN;
    settle();
    expect(rows.textContent).toBe(whole);
    expect(rows).not.toHaveAttribute('aria-hidden');

    motion.stop();
    expect(rows.textContent).toBe(whole);
    expect(rows).not.toHaveAttribute('aria-hidden');
  });

  it('keeps the last step’s heading whole for a screen reader while the amount in it counts up', () => {
    const heading = root.querySelector<HTMLElement>('[data-scene="see"] h2')!;
    const sentence = heading.textContent;
    expect(heading).not.toHaveAttribute('aria-label');
    const motion = start();
    expect(heading).toHaveAttribute('aria-label', sentence);

    clock.y = 3.3 * SCREEN;
    settle();
    expect(heading.textContent).not.toBe(sentence);
    expect(heading).toHaveAttribute('aria-label', sentence);

    motion.stop();
    expect(heading).not.toHaveAttribute('aria-label');
    expect(heading.textContent).toBe(sentence);
  });

  describe('a visitor who leaves with the film showing and comes back', () => {
    // Back in the browser puts the page at the height it was left at. The page starts plain, and
    // the plain page is shorter than the film, so the same height is a different place on it.
    const HEADER = 72;
    const PLAIN_FILM = 3000;
    const box = (top: number, height: number) => () => ({ height, width: 0, top: top - clock.y, left: 0, right: 0, bottom: top - clock.y + height, x: 0, y: top - clock.y, toJSON: () => ({}) });

    beforeEach(() => {
      // The plain page's film section: its four steps one under another, 3000px in all.
      root.querySelector<HTMLElement>('.hf-film')!.getBoundingClientRect = box(0, PLAIN_FILM);
      root.querySelector<HTMLElement>('[data-scene="sort"]')!.getBoundingClientRect = box(1900, 600);
    });
    afterEach(() => {
      Reflect.deleteProperty(document.documentElement, 'scrollHeight');
    });

    it('is brought to the part of the page they left, below the film', () => {
      const first = start();
      clock.y = (FILM.end + 1) * SCREEN + 700;
      settle();
      first.stop();
      expect(scrolls).toBe(0);

      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(1);
      motion.stop();

      // The note of where they left is used once: the page is not moved again.
      const again = start();
      expect(scrolls).toBe(1);
      again.stop();
    });

    it('is brought to the step of the film they left', () => {
      const first = start();
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      first.stop();

      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.y).toBe(1900 - HEADER);
      motion.stop();
    });

    it('is brought there too when the browser could not scroll the shorter page as far as it was left', () => {
      const first = start();
      clock.y = (FILM.end + 1) * SCREEN + 2000;
      settle();
      first.stop();

      // The plain page ends 5500px down: the browser stops there.
      Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5500 + window.innerHeight });
      clock.y = 5500;
      const motion = start();
      expect(clock.y).toBe(PLAIN_FILM + 2000);
      motion.stop();
    });

    it('is left alone when they arrive anywhere else on the page', () => {
      const first = start();
      clock.y = (FILM.end + 1) * SCREEN + 700;
      settle();
      first.stop();

      clock.y = 300;
      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.y).toBe(300);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    // A link from another page can land at that same height by chance (the last section of the
    // page, say). Only Back and Forward put a visitor where they were.
    it('is left alone when they arrive by a link, even at that same height', () => {
      const first = start();
      clock.y = (FILM.end + 1) * SCREEN + 700;
      settle();
      first.stop();

      const motion = startHomeMotion(root, (s) => states.push(s), { ...env(), back: false });
      expect(clock.y).toBe((FILM.end + 1) * SCREEN + 700);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    it('is left alone when they arrive at the top, where the film comes on', () => {
      const first = start();
      clock.y = 2.5 * SCREEN;
      settle();
      first.stop();

      clock.y = 0;
      const motion = start();
      expect(root).toHaveAttribute('data-film', 'on');
      expect(scrolls).toBe(0);
      motion.stop();
    });

    // The film trails the scrolling by a few frames. A visitor who scrolls and leaves at once is
    // noted where the page really was, not where the film had got to.
    it('is noted where the page was, not where the trailing film had got to', () => {
      const first = start();
      clock.y = (FILM.end + 1) * SCREEN + 700;
      clock.fire(16);
      first.stop();

      const motion = start();
      expect(clock.y).toBe(PLAIN_FILM + 700);
      motion.stop();
    });

    it('is left alone when they left a plain page', () => {
      clock.y = 2000;
      const first = start();
      expect(root).not.toHaveAttribute('data-film');
      first.stop();

      const motion = start();
      expect(clock.y).toBe(2000);
      expect(scrolls).toBe(0);
      motion.stop();
    });
  });

  it('keeps going when the page’s own listener throws', () => {
    const motion = startHomeMotion(
      root,
      () => {
        throw new Error('listener');
      },
      env(),
    );
    expect(root).toHaveAttribute('data-film', 'on');
    clock.y = 1.5 * SCREEN;
    expect(settle).not.toThrow();
    motion.stop();
    expect(root).not.toHaveAttribute('data-film');
  });
});
