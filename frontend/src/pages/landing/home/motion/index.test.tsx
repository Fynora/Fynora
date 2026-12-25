import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FilmSection } from '../FilmSection';
import { setMotionOff } from '../motionChoice';
import type { Dust } from './dust';
import { filmPose, type FilmLayout } from './filmPose';
import type { Clock } from './loop';
import { startHomeMotion, type MotionEnv, type MotionState } from './index';
import { NOTE_KEY } from './reloadNote';
import type { Silk } from './silk';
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

  /** What makes the background canvas. jsdom has no WebGL, so by default it makes none. */
  let silk: ReturnType<typeof vi.fn<MotionEnv['silk']>>;
  /** What makes the dots canvas: none, by default. */
  let dust: ReturnType<typeof vi.fn<MotionEnv['dust']>>;

  /** The visitor's system draws pages in its own high-contrast colours, or asks for more contrast. */
  let contrast: ReturnType<typeof fakeQuery>;

  const env = (): MotionEnv => ({
    // An ordinary visit, unless a test says the page was reloaded or come back to.
    arrival: () => null,
    clock,
    measure,
    supported,
    reducedMotion: reduced as unknown as MediaQueryList,
    highContrast: contrast as unknown as MediaQueryList,
    back: true,
    silk,
    dust,
  });
  /**
   * Every film a test started. A test that fails before its own `stop()` would leave its film
   * listening to the window, and it would answer the next test's events.
   */
  let started: ReturnType<typeof startHomeMotion>[] = [];
  const start = () => {
    const motion = startHomeMotion(root, (s) => states.push(s), env());
    started.push(motion);
    return motion;
  };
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
    contrast = fakeQuery(false);
    measure = vi.fn<MotionEnv['measure']>(() => ({ scale: 1, layout: LAYOUT }));
    supported = vi.fn(() => true);
    silk = vi.fn<MotionEnv['silk']>(() => null);
    dust = vi.fn<MotionEnv['dust']>(() => null);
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
    for (const motion of started) motion.stop();
    started = [];
    setMotionOff(false);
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

  // Measuring has the film's layout on for a moment, and a browser that holds on to what is on
  // the screen while a page changes can leave the page somewhere else for it (seen in Chromium
  // for a visitor sent to /#faq on a phone-sized screen, e2e/home/film.spec.ts).
  it('leaves a visitor further down where they were, on the plain page, when measuring moved the page', () => {
    clock.y = 7541;
    measure.mockImplementation(() => {
      clock.y = 5807;
      return { scale: 1, layout: LAYOUT };
    });
    start();
    expect(root).not.toHaveAttribute('data-film');
    expect(clock.y).toBe(7541);
    expect(last()).toMatchObject({ film: false, reason: 'scrolled' });
  });

  it('does not start the film under a visitor further down whose page measuring moved to the top', () => {
    clock.y = 7541;
    measure.mockImplementation(() => {
      clock.y = 0;
      return { scale: 1, layout: LAYOUT };
    });
    start();
    expect(root).not.toHaveAttribute('data-film');
    expect(clock.y).toBe(7541);
    expect(last()).toMatchObject({ film: false, reason: 'scrolled' });
  });

  // The design doc, "The canvases are optional at every step".
  describe('the background canvas', () => {
    const fakeSilk = () => ({ frame: vi.fn<Silk['frame']>(), resize: vi.fn<Silk['resize']>(), stop: vi.fn<Silk['stop']>() });
    /** Thirty frames that each took 60ms, after one that had none before it to be measured from. */
    const thirtyLateFrames = (from = 0) => {
      for (let i = 0; i <= 30; i += 1) clock.fire(from + i * 60);
    };

    it('is made as the film switches on, from the page’s colours, and drawn on every frame', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      expect(silk).toHaveBeenCalledTimes(1);
      expect(silk.mock.calls[0][0]).toBe(root);
      expect(Object.keys(silk.mock.calls[0][1]).sort()).toEqual(['graphite', 'green', 'red']);
      expect(made.frame).not.toHaveBeenCalled();

      clock.fire(16);
      expect(made.frame).toHaveBeenCalledTimes(1);
      // A frame on which the film has nothing to draw still draws the canvas: it moves by itself.
      clock.fire(32);
      clock.fire(48);
      expect(made.frame).toHaveBeenCalledTimes(3);
      // The time handed on is the film's own: the sum of its frames, 16ms each here.
      expect(made.frame.mock.calls.map(([, t]) => t)).toEqual([16, 32, 48]);
      expect(made.frame.mock.calls.map(([u]) => u)).toEqual([0, 0, 0]);

      clock.y = 1.5 * SCREEN;
      settle();
      expect(made.frame.mock.lastCall![0]).toBeCloseTo(1.5, 6);
      motion.stop();
    });

    it('is handed the colours the page declares', () => {
      root.style.setProperty('--m-graphite', ' #111317');
      root.style.setProperty('--m-green', '#3DA870 ');
      root.style.setProperty('--m-red', '#F87171');
      const motion = start();
      expect(silk.mock.calls[0][1]).toEqual({ graphite: '#111317', green: '#3DA870', red: '#F87171' });
      motion.stop();
    });

    it('does not jump ahead after a tab left in the background: no frame adds more than 50ms', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      clock.fire(16);
      clock.fire(60_016);
      expect(made.frame.mock.calls.map(([, t]) => t)).toEqual([16, 66]);
      motion.stop();
    });

    it('is not made on a plain page', () => {
      reduced.matches = true;
      const motion = start();
      clock.fire(16);
      expect(silk).not.toHaveBeenCalled();
      motion.stop();
    });

    it('is taken away with the film, and made again when the film is back', () => {
      const first = fakeSilk();
      const second = fakeSilk();
      silk.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const motion = start();
      clock.fire(16);

      reduced.set(true);
      expect(first.stop).toHaveBeenCalledTimes(1);
      clock.fire(32);
      expect(first.frame).toHaveBeenCalledTimes(1);

      reduced.set(false);
      expect(silk).toHaveBeenCalledTimes(2);
      clock.fire(48);
      expect(second.frame).toHaveBeenCalledTimes(1);
      motion.stop();
      expect(second.stop).toHaveBeenCalledTimes(1);
      expect(first.stop).toHaveBeenCalledTimes(1);
    });

    it('is fitted to the screen again when the screen changes, and not made twice', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 700, width: 0, top: 0, left: 0, right: 0, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
      window.dispatchEvent(new Event('resize'));
      clock.fire(16);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(silk).toHaveBeenCalledTimes(1);
      expect(made.resize).toHaveBeenCalledTimes(1);
      expect(made.stop).not.toHaveBeenCalled();
      motion.stop();
    });

    it('is taken away when the page is left', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      start().stop();
      expect(made.stop).toHaveBeenCalledTimes(1);
    });

    it('is asked for once in a browser that can make none', () => {
      const motion = start();
      reduced.set(true);
      reduced.set(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(silk).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('is given up for the visit when its context is lost, and the film goes on', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      clock.fire(16);
      const lost = silk.mock.calls[0][2]!;
      lost();
      expect(made.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      clock.fire(32);
      expect(made.frame).toHaveBeenCalledTimes(1);

      reduced.set(true);
      reduced.set(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(silk).toHaveBeenCalledTimes(1);
      // And the film still moves.
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      motion.stop();
      expect(made.stop).toHaveBeenCalledTimes(1);
    });

    it('switches itself off for the visit on a device that draws thirty frames in 120 late, and the film goes on', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      for (let i = 0; i <= 29; i += 1) clock.fire(i * 60);
      // Twenty-nine late frames so far: still drawn.
      expect(made.stop).not.toHaveBeenCalled();
      expect(made.frame).toHaveBeenCalledTimes(30);
      clock.fire(30 * 60);
      expect(made.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(last().film).toBe(true);

      clock.fire(31 * 60);
      expect(made.frame).toHaveBeenCalledTimes(30);
      reduced.set(true);
      reduced.set(false);
      expect(silk).toHaveBeenCalledTimes(1);
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      motion.stop();
    });

    it('stays on a device whose late frames are spread thin', () => {
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      let t = 0;
      // One frame in five late: twenty-four in any 120.
      for (let i = 0; i < 600; i += 1) clock.fire((t += i % 5 === 0 ? 60 : 16));
      expect(made.stop).not.toHaveBeenCalled();
      motion.stop();
    });

    it('does not count the frames of a film that was away', () => {
      const first = fakeSilk();
      const second = fakeSilk();
      silk.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const motion = start();
      for (let i = 0; i <= 20; i += 1) clock.fire(i * 60);
      reduced.set(true);
      reduced.set(false);
      // Twenty late frames before the film went, twenty after it came back: forty in 120, but the
      // first twenty were another canvas's.
      for (let i = 0; i <= 20; i += 1) clock.fire(5000 + i * 60);
      expect(second.stop).not.toHaveBeenCalled();
      thirtyLateFrames(9000);
      expect(second.stop).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    // A system that draws pages in its own high-contrast colours makes the page's background its
    // own (white, on many); a dark canvas laid over that undoes what the visitor asked for.
    it('is not made for a visitor whose system asks for high contrast, and the film plays without it', () => {
      contrast.matches = true;
      silk.mockReturnValue(fakeSilk());
      const motion = start();
      expect(root).toHaveAttribute('data-film', 'on');
      clock.fire(16);
      expect(silk).not.toHaveBeenCalled();
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      motion.stop();
    });

    it('goes when high contrast is switched on part-way, and comes back when it is switched off', () => {
      const first = fakeSilk();
      const second = fakeSilk();
      silk.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const motion = start();
      clock.fire(16);
      expect(first.frame).toHaveBeenCalledTimes(1);

      contrast.set(true);
      expect(first.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      clock.fire(32);
      expect(first.frame).toHaveBeenCalledTimes(1);
      expect(silk).toHaveBeenCalledTimes(1);

      contrast.set(false);
      expect(silk).toHaveBeenCalledTimes(2);
      clock.fire(48);
      expect(second.frame).toHaveBeenCalledTimes(1);
      motion.stop();
      expect(contrast.listening()).toBe(0);
    });

    it('does not come back with low contrast once the browser has refused it', () => {
      const motion = start();
      expect(silk).toHaveBeenCalledTimes(1);
      contrast.set(true);
      contrast.set(false);
      expect(silk).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('is not drawn under paper that hides all of it, and is drawn again as the paper leaves', () => {
      const tall = window.innerHeight;
      root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="final"><div data-flood=""><div class="hf-wrap"><h2>The end</h2></div></div></section>');
      const final = root.querySelector<HTMLElement>('#final')!;
      const flood = final.querySelector<HTMLElement>('[data-flood]')!;
      Object.defineProperty(flood, 'clientHeight', { configurable: true, value: tall });
      Object.defineProperty(flood, 'clientWidth', { configurable: true, value: 1440 });
      Object.defineProperty(flood.firstElementChild!, 'offsetHeight', { configurable: true, value: 300 });
      /** The pinned ending: the screen, and 1000px of scrolling while it is held. */
      const long = tall + 1000;
      const at = (top: number) => {
        final.getBoundingClientRect = () => ({ height: long, width: 1440, top, left: 0, right: 1440, bottom: top + long, x: 0, y: top, toJSON: () => ({}) });
      };
      at(tall * 3);
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      clock.fire(16);
      expect(made.frame).toHaveBeenCalledTimes(1);

      // The paper is whole and fills the screen: nothing of the canvas can be seen.
      at(-1000);
      clock.fire(32);
      clock.fire(48);
      expect(flood.style.getPropertyValue('--hf-flood-clip')).toBe('none');
      expect(made.frame).toHaveBeenCalledTimes(1);
      expect(made.stop).not.toHaveBeenCalled();

      // It is still there, and drawn from the first frame any of it shows again.
      at(-1100);
      clock.fire(64);
      expect(made.frame).toHaveBeenCalledTimes(2);
      // The film's own time went on meanwhile.
      expect(made.frame.mock.calls[1][1]).toBe(64);
      motion.stop();
    });

    it('still counts late frames while the paper hides it', () => {
      const tall = window.innerHeight;
      root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="final"><div data-flood=""><div class="hf-wrap"><h2>The end</h2></div></div></section>');
      const final = root.querySelector<HTMLElement>('#final')!;
      const flood = final.querySelector<HTMLElement>('[data-flood]')!;
      Object.defineProperty(flood, 'clientHeight', { configurable: true, value: tall });
      Object.defineProperty(flood, 'clientWidth', { configurable: true, value: 1440 });
      Object.defineProperty(flood.firstElementChild!, 'offsetHeight', { configurable: true, value: 300 });
      final.getBoundingClientRect = () => ({ height: tall + 1000, width: 1440, top: -1000, left: 0, right: 1440, bottom: tall, x: 0, y: -1000, toJSON: () => ({}) });
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      thirtyLateFrames();
      expect(made.frame).not.toHaveBeenCalled();
      expect(made.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('is given up when drawing it throws: the error is reported once and the film goes on', () => {
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      const made = fakeSilk();
      made.frame.mockImplementation(() => {
        throw new Error('the graphics card said no');
      });
      silk.mockReturnValue(made);
      const motion = start();
      expect(() => clock.fire(16)).not.toThrow();
      expect(made.stop).toHaveBeenCalledTimes(1);
      expect(told).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      clock.fire(32);
      expect(made.frame).toHaveBeenCalledTimes(1);
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      expect(states.filter((s) => !s.film)).toEqual([]);
      motion.stop();
    });

    it('costs nothing but itself when making it throws', () => {
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      silk.mockImplementation(() => {
        throw new Error('no canvas today');
      });
      const motion = start();
      expect(root).toHaveAttribute('data-film', 'on');
      expect(told).toHaveBeenCalledTimes(1);
      reduced.set(true);
      reduced.set(false);
      expect(silk).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('is still taken away when taking it away throws, and the page is left plain', () => {
      const made = fakeSilk();
      made.stop.mockImplementation(() => {
        throw new Error('already gone');
      });
      silk.mockReturnValue(made);
      const motion = start();
      expect(() => motion.stop()).not.toThrow();
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.pending()).toBe(0);
    });

    it('is taken away when the film itself fails', () => {
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      const made = fakeSilk();
      silk.mockReturnValue(made);
      const motion = start();
      measure.mockImplementation(() => {
        throw new Error('measure');
      });
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 700, width: 0, top: 0, left: 0, right: 0, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
      window.dispatchEvent(new Event('resize'));
      clock.fire(16);
      expect(root).not.toHaveAttribute('data-film');
      expect(told).toHaveBeenCalledTimes(1);
      expect(made.stop).toHaveBeenCalledTimes(1);
      motion.stop();
    });
  });

  // The design doc, "The canvases are optional at every step".
  describe('the dots canvas', () => {
    const fakeSilk = () => ({ frame: vi.fn<Silk['frame']>(), resize: vi.fn<Silk['resize']>(), stop: vi.fn<Silk['stop']>() });
    const fakeDust = () => ({ frame: vi.fn<Dust['frame']>(), resize: vi.fn<Dust['resize']>(), stop: vi.fn<Dust['stop']>() });
    /** Both canvases, as a browser with a graphics card makes them. */
    const both = () => {
      const made = { silk: fakeSilk(), dust: fakeDust() };
      silk.mockReturnValue(made.silk);
      dust.mockReturnValue(made.dust);
      return made;
    };
    /** A pinned ending whose top edge a test can move: the screen, and 1000px of scrolling while it is held. */
    const ending = () => {
      const tall = window.innerHeight;
      root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="final"><div data-flood=""><div class="hf-wrap"><h2>The end</h2></div></div></section>');
      const final = root.querySelector<HTMLElement>('#final')!;
      const flood = final.querySelector<HTMLElement>('[data-flood]')!;
      Object.defineProperty(flood, 'clientHeight', { configurable: true, value: tall });
      Object.defineProperty(flood, 'clientWidth', { configurable: true, value: 1440 });
      Object.defineProperty(flood.firstElementChild!, 'offsetHeight', { configurable: true, value: 300 });
      const long = tall + 1000;
      const at = (top: number) => {
        final.getBoundingClientRect = () => ({ height: long, width: 1440, top, left: 0, right: 1440, bottom: top + long, x: 0, y: top, toJSON: () => ({}) });
      };
      at(tall * 3);
      return { tall, at };
    };

    it('is made as the film switches on, after the background canvas, from the page’s colours and the bar’s', () => {
      const page = { paper: '#F4F1EC', mint: '#8ED3AE', green: '#3DA870', red: '#F87171' };
      for (const [name, value] of Object.entries(page)) root.style.setProperty(`--m-${name}`, ` ${value} `);
      const bar = ['#F4F1EC', '#D3CEC4', '#B5B0A6', '#99958C', '#7A766E', '#3DA870'];
      // Which colour a part of the bar has is the stylesheet's to say, on what carries the part.
      for (const el of root.querySelectorAll<HTMLElement>('[data-part]')) el.style.setProperty('--hf-part', bar[Number(el.getAttribute('data-part'))]);
      both();
      const motion = start();
      expect(dust).toHaveBeenCalledTimes(1);
      expect(dust.mock.calls[0][0]).toBe(root);
      expect(dust.mock.calls[0][1]).toEqual({ ...page, 'bar-0': bar[0], 'bar-1': bar[1], 'bar-2': bar[2], 'bar-3': bar[3], 'bar-4': bar[4], 'bar-5': bar[5] });
      expect(silk.mock.invocationCallOrder[0]).toBeLessThan(dust.mock.invocationCallOrder[0]);
      motion.stop();
    });

    it('is drawn on every frame from the film’s own pose and layout, its place, its time and the size of its stage', () => {
      measure.mockReturnValue({ scale: 0.9, layout: LAYOUT });
      const made = both();
      const motion = start();
      expect(made.dust.frame).not.toHaveBeenCalled();
      clock.fire(16);
      clock.fire(32);
      expect(made.dust.frame).toHaveBeenCalledTimes(2);
      const [pose, layout, near, at] = made.dust.frame.mock.calls[1];
      expect(pose).toEqual(filmPose(0, LAYOUT, { x: 0, y: 0 }));
      expect(layout).toBe(LAYOUT);
      // No pinned ending on this page.
      expect(near).toBe(Number.NEGATIVE_INFINITY);
      expect(at).toEqual({ u: 0, t: 32, scale: 0.9 });

      clock.y = 1.5 * SCREEN;
      settle();
      const [later, , , then] = made.dust.frame.mock.lastCall!;
      expect(then.u).toBeCloseTo(1.5, 6);
      expect(later).toEqual(filmPose(then.u, LAYOUT, { x: 0, y: 0 }));
      expect(later.step).toBe(1);
      motion.stop();
    });

    it('is told how near the pinned ending is', () => {
      const { tall, at } = ending();
      const made = both();
      const motion = start();
      at(tall / 2);
      clock.fire(16);
      expect(made.dust.frame.mock.lastCall![2]).toBe(-0.5);
      at(-500);
      clock.fire(32);
      expect(made.dust.frame.mock.lastCall![2]).toBe(0.5);
      motion.stop();
    });

    it('is not drawn under paper that hides all of it, and is drawn again as the paper leaves', () => {
      const { at } = ending();
      const made = both();
      const motion = start();
      clock.fire(16);
      at(-1000);
      clock.fire(32);
      clock.fire(48);
      expect(made.dust.frame).toHaveBeenCalledTimes(1);
      expect(made.dust.stop).not.toHaveBeenCalled();
      at(-1100);
      clock.fire(64);
      expect(made.dust.frame).toHaveBeenCalledTimes(2);
      motion.stop();
    });

    it('is not asked for in a browser that made no background canvas: it has no WebGL', () => {
      dust.mockReturnValue(fakeDust());
      const motion = start();
      clock.fire(16);
      expect(silk).toHaveBeenCalledTimes(1);
      expect(dust).not.toHaveBeenCalled();
      motion.stop();
    });

    it('is asked for once where it cannot be made, and costs the background canvas nothing', () => {
      const back = fakeSilk();
      silk.mockReturnValue(back);
      const motion = start();
      clock.fire(16);
      expect(back.frame).toHaveBeenCalledTimes(1);
      reduced.set(true);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      expect(silk).toHaveBeenCalledTimes(2);
      motion.stop();
    });

    it('is taken away with the film, made again when the film is back, and taken away when the page is left', () => {
      const first = fakeDust();
      const second = fakeDust();
      silk.mockImplementation(fakeSilk);
      dust.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const motion = start();
      clock.fire(16);
      reduced.set(true);
      expect(first.stop).toHaveBeenCalledTimes(1);
      clock.fire(32);
      expect(first.frame).toHaveBeenCalledTimes(1);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(2);
      clock.fire(48);
      expect(second.frame).toHaveBeenCalledTimes(1);
      motion.stop();
      expect(second.stop).toHaveBeenCalledTimes(1);
      expect(first.stop).toHaveBeenCalledTimes(1);
    });

    it('is fitted to the screen again when the screen changes, and not made twice', () => {
      const made = both();
      const motion = start();
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 700, width: 0, top: 0, left: 0, right: 0, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
      window.dispatchEvent(new Event('resize'));
      clock.fire(16);
      expect(dust).toHaveBeenCalledTimes(1);
      expect(made.dust.resize).toHaveBeenCalledTimes(1);
      expect(made.dust.stop).not.toHaveBeenCalled();
      motion.stop();
    });

    it('goes with the background canvas on a device that draws thirty frames in 120 late, and the film goes on', () => {
      const made = both();
      const motion = start();
      for (let i = 0; i <= 29; i += 1) clock.fire(i * 60);
      expect(made.dust.stop).not.toHaveBeenCalled();
      expect(made.dust.frame).toHaveBeenCalledTimes(30);
      clock.fire(30 * 60);
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      expect(made.silk.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      reduced.set(true);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      expect(silk).toHaveBeenCalledTimes(1);
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      motion.stop();
    });

    it('goes with the background canvas when drawing that one throws: the browser’s WebGL is not to be trusted', () => {
      const made = both();
      made.silk.frame.mockImplementation(() => {
        throw new Error('the graphics card said no');
      });
      vi.stubGlobal('reportError', vi.fn());
      const motion = start();
      clock.fire(16);
      expect(made.silk.stop).toHaveBeenCalledTimes(1);
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      expect(made.dust.frame).not.toHaveBeenCalled();
      expect(root).toHaveAttribute('data-film', 'on');
      reduced.set(true);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('takes the background canvas with it when its context is lost: the graphics card has reset', () => {
      const made = both();
      const motion = start();
      clock.fire(16);
      const lost = dust.mock.calls[0][2]!;
      lost();
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      expect(made.silk.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      reduced.set(true);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      expect(silk).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('goes when the background canvas loses its context', () => {
      const made = both();
      const motion = start();
      clock.fire(16);
      silk.mock.calls[0][2]!();
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      clock.fire(32);
      expect(made.dust.frame).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('is given up alone when drawing it throws: reported once, and the background canvas and the film go on', () => {
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      const made = both();
      made.dust.frame.mockImplementation(() => {
        throw new Error('the graphics card said no');
      });
      const motion = start();
      expect(() => clock.fire(16)).not.toThrow();
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      expect(made.silk.stop).not.toHaveBeenCalled();
      expect(told).toHaveBeenCalledTimes(1);
      clock.fire(32);
      expect(made.dust.frame).toHaveBeenCalledTimes(1);
      expect(made.silk.frame).toHaveBeenCalledTimes(2);
      // Not tried again for this visit.
      reduced.set(true);
      reduced.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      expect(silk).toHaveBeenCalledTimes(2);
      clock.y = 2.5 * SCREEN;
      settle();
      expect(last().step).toBe(2);
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('costs nothing but itself when making it throws', () => {
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      const back = fakeSilk();
      silk.mockReturnValue(back);
      dust.mockImplementation(() => {
        throw new Error('no canvas today');
      });
      const motion = start();
      expect(root).toHaveAttribute('data-film', 'on');
      expect(told).toHaveBeenCalledTimes(1);
      clock.fire(16);
      expect(back.frame).toHaveBeenCalledTimes(1);
      expect(back.stop).not.toHaveBeenCalled();
      motion.stop();
    });

    it('is still taken away when taking it away throws, and the page is left plain', () => {
      const made = both();
      made.dust.stop.mockImplementation(() => {
        throw new Error('already gone');
      });
      const motion = start();
      expect(() => motion.stop()).not.toThrow();
      expect(made.silk.stop).toHaveBeenCalledTimes(1);
      expect(root).not.toHaveAttribute('data-film');
    });

    it('is not made for a visitor whose system asks for high contrast, and goes when that is switched on', () => {
      contrast.matches = true;
      const made = both();
      const motion = start();
      expect(dust).not.toHaveBeenCalled();
      contrast.set(false);
      expect(dust).toHaveBeenCalledTimes(1);
      contrast.set(true);
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('is taken away when the film itself fails', () => {
      vi.stubGlobal('reportError', vi.fn());
      const made = both();
      const motion = start();
      measure.mockImplementation(() => {
        throw new Error('measure');
      });
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 700, width: 0, top: 0, left: 0, right: 0, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
      window.dispatchEvent(new Event('resize'));
      clock.fire(16);
      expect(root).not.toHaveAttribute('data-film');
      expect(made.dust.stop).toHaveBeenCalledTimes(1);
      motion.stop();
    });
  });

  describe('the sections after the film', () => {
    /** A "never" line as React would draw it, a fifth of the way up the screen. */
    const neverLine = (): HTMLElement => {
      root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="trust"><ul><li data-never="0"><span>A line</span></li></ul></section>');
      const line = root.querySelector<HTMLElement>('[data-never]')!;
      line.getBoundingClientRect = () => ({ height: 80, width: 600, top: 160, left: 0, right: 600, bottom: 240, x: 0, y: 160, toJSON: () => ({}) });
      return line;
    };

    it('move with the film: on every frame while it is on, and as React drew them once it is off', () => {
      const line = neverLine();
      const motion = start();
      expect(line).not.toHaveAttribute('style');
      clock.fire(16);
      expect(line.style.transform).toBe('translateX(0vw)');
      expect(line.querySelector('span')!.style.getPropertyValue('--hf-struck')).toBe('1');
      // A frame on which the film itself has nothing to draw still moves them: some run on time.
      line.getBoundingClientRect = () => ({ height: 80, width: 600, top: 840, left: 0, right: 600, bottom: 920, x: 0, y: 840, toJSON: () => ({}) });
      clock.fire(32);
      expect(line.style.transform).toBe('translateX(-12vw)');

      reduced.set(true);
      expect(root).not.toHaveAttribute('data-film');
      expect(line).not.toHaveAttribute('style');
      expect(line.querySelector('span')).not.toHaveAttribute('style');
      clock.fire(48);
      expect(line).not.toHaveAttribute('style');

      reduced.set(false);
      clock.fire(64);
      expect(line.style.transform).toBe('translateX(-12vw)');
      motion.stop();
      expect(line).not.toHaveAttribute('style');
    });

    it('stand still on a plain page', () => {
      reduced.matches = true;
      const line = neverLine();
      const motion = start();
      clock.fire(16);
      clock.fire(32);
      expect(line).not.toHaveAttribute('style');
      motion.stop();
    });

    it('are plain again, with the film, when their movement fails', () => {
      const line = neverLine();
      const motion = start();
      clock.fire(16);
      expect(line.style.transform).toBe('translateX(0vw)');
      const told = vi.fn();
      vi.stubGlobal('reportError', told);
      line.getBoundingClientRect = () => {
        throw new Error('no place');
      };
      expect(() => clock.fire(32)).not.toThrow();
      expect(told).toHaveBeenCalledTimes(1);
      expect(root).not.toHaveAttribute('data-film');
      expect(line).not.toHaveAttribute('style');
      motion.stop();
    });

    // The sections are not the same height in the two versions (the rows of names are one line
    // each in the film and wrap on the plain page), so a height counted from the film's end is
    // a different place once the version changes. The section being read is held instead.
    it('keep a visitor who is reading one of them at that section when the version changes', () => {
      root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="categories"></section><section id="pricing"></section>');
      const band = root.querySelector<HTMLElement>('#categories')!;
      const pricing = root.querySelector<HTMLElement>('#pricing')!;
      // With the film the band is 300px tall and starts 4800px down; plain, 500px tall from 2000px.
      const bandTop = () => (root.hasAttribute('data-film') ? 4800 : 2000);
      const bandHeight = () => (root.hasAttribute('data-film') ? 300 : 500);
      const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
      band.getBoundingClientRect = () => box(bandTop() - clock.y, bandHeight());
      pricing.getBoundingClientRect = () => box(bandTop() + bandHeight() - clock.y, 900);

      const motion = start();
      // 250px into pricing: its top is 250px above the top of the screen.
      clock.y = 4800 + 300 + 250;
      settle();
      scrolls = 0;

      reduced.set(true);
      expect(root).not.toHaveAttribute('data-film');
      expect(pricing.getBoundingClientRect().top).toBe(-250);
      expect(clock.y).toBe(2000 + 500 + 250);
      expect(scrolls).toBe(1);

      reduced.set(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(pricing.getBoundingClientRect().top).toBe(-250);
      expect(clock.y).toBe(4800 + 300 + 250);
      motion.stop();
    });
  });

  // The months take three screens once the sections after the film are started, which is after
  // the visitor has been put back at their place. They are put back again, or everything below
  // the months would be two screens further down than they left it.
  it('keeps a visitor below the months at their place when the months take their pinned height', () => {
    root.querySelector('main')!.insertAdjacentHTML(
      'beforeend',
      '<section id="features"><div class="hf-pin"><div class="hf-wrap"></div><div data-months=""><article data-month="0"></article></div></div></section><section id="pricing"></section>',
    );
    const months = root.querySelector<HTMLElement>('#features')!;
    const pricing = root.querySelector<HTMLElement>('#pricing')!;
    const sized = (el: Element, sizes: Record<string, number>) => {
      for (const [name, value] of Object.entries(sizes)) Object.defineProperty(el, name, { configurable: true, value });
    };
    sized(months.querySelector('.hf-pin')!, { clientHeight: SCREEN, clientWidth: 1440 });
    sized(months.querySelector('.hf-wrap')!, { offsetHeight: 100 });
    sized(months.querySelector('[data-months]')!, { offsetHeight: 300, scrollWidth: 3000 });
    const monthsTop = () => (root.hasAttribute('data-film') ? 4800 : 2000);
    const monthsHeight = () => (months.hasAttribute('data-pinned') ? SCREEN * 3 : 900);
    const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    months.getBoundingClientRect = () => box(monthsTop() - clock.y, monthsHeight());
    pricing.getBoundingClientRect = () => box(monthsTop() + monthsHeight() - clock.y, 900);

    const motion = start();
    expect(months).toHaveAttribute('data-pinned');
    // 250px into pricing.
    clock.y = 4800 + SCREEN * 3 + 250;
    settle();
    expect(pricing.getBoundingClientRect().top).toBe(-250);

    reduced.set(true);
    expect(root).not.toHaveAttribute('data-film');
    expect(months).not.toHaveAttribute('data-pinned');
    expect(pricing.getBoundingClientRect().top).toBe(-250);

    reduced.set(false);
    expect(root).toHaveAttribute('data-film', 'on');
    expect(months).toHaveAttribute('data-pinned');
    expect(pricing.getBoundingClientRect().top).toBe(-250);
    motion.stop();
  });

  // A pinned part stands its heading in the middle of the screen; the same part on the plain page
  // has it under the part's top. Seen in Chromium: a months heading left 200px down the screen
  // came back 218px down at 1440x860 and 102px down at 390x800.
  it('keeps the heading a visitor is reading where it was, when its part is laid out another way', () => {
    root.querySelector('main')!.insertAdjacentHTML(
      'beforeend',
      '<section id="features"><div class="hf-pin"><div class="hf-wrap"><h2>Months</h2></div><div data-months=""><article data-month="0"></article></div></div></section><section id="pricing"></section>',
    );
    const months = root.querySelector<HTMLElement>('#features')!;
    const heading = months.querySelector<HTMLElement>('h2')!;
    const sized = (el: Element, sizes: Record<string, number>) => {
      for (const [name, value] of Object.entries(sizes)) Object.defineProperty(el, name, { configurable: true, value });
    };
    sized(months.querySelector('.hf-pin')!, { clientHeight: SCREEN, clientWidth: 1440 });
    sized(months.querySelector('.hf-wrap')!, { offsetHeight: 100 });
    sized(months.querySelector('[data-months]')!, { offsetHeight: 300, scrollWidth: 3000 });
    const pinned = () => months.hasAttribute('data-pinned');
    const monthsTop = () => (root.hasAttribute('data-film') ? 4800 : 2000);
    const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    months.getBoundingClientRect = () => box(monthsTop() - clock.y, pinned() ? SCREEN * 3 : 900);
    // 182px under the part's top while pinned (and not yet stuck), 100px on the plain page.
    heading.getBoundingClientRect = () => box(monthsTop() - clock.y + (pinned() ? 182 : 100), 60);

    const motion = start();
    expect(months).toHaveAttribute('data-pinned');
    clock.y = 4800 - 18;
    settle();
    expect(heading.getBoundingClientRect().top).toBe(200);

    reduced.set(true);
    expect(months).not.toHaveAttribute('data-pinned');
    expect(heading.getBoundingClientRect().top).toBe(200);

    reduced.set(false);
    expect(months).toHaveAttribute('data-pinned');
    expect(heading.getBoundingClientRect().top).toBe(200);
    motion.stop();
  });

  // The part at the top of the screen can be the very one that changes height. A visitor at its
  // last pixel is reading what comes after it, and that is what must stay where it was. Seen in
  // Chromium at 1440x860: a heading left 200px down the screen came back 271px down.
  it('keeps what follows a part that changes height in place, for a visitor at the end of that part', () => {
    root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="categories"></section><section id="pricing"></section>');
    const band = root.querySelector<HTMLElement>('#categories')!;
    const pricing = root.querySelector<HTMLElement>('#pricing')!;
    const bandTop = () => (root.hasAttribute('data-film') ? 4800 : 2000);
    const bandHeight = () => (root.hasAttribute('data-film') ? 300 : 500);
    const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    band.getBoundingClientRect = () => box(bandTop() - clock.y, bandHeight());
    pricing.getBoundingClientRect = () => box(bandTop() + bandHeight() - clock.y, 900);

    const motion = start();
    // The last pixel of the band is at the top of the screen: pricing starts 1px down it.
    clock.y = 4800 + 300 - 1;
    settle();
    expect(pricing.getBoundingClientRect().top).toBe(1);

    reduced.set(true);
    expect(root).not.toHaveAttribute('data-film');
    expect(Math.abs(pricing.getBoundingClientRect().top - 1)).toBeLessThan(2);

    reduced.set(false);
    expect(root).toHaveAttribute('data-film', 'on');
    expect(Math.abs(pricing.getBoundingClientRect().top - 1)).toBeLessThan(2);

    // Half-way through the band, with the next part's top on the screen: that part is what is
    // kept, to the pixel, and the band above it takes up the difference. Seen at 390x800 in both
    // engines: a heading left 200px down the screen came back 253px down.
    clock.y = 4800 + 150;
    settle();
    expect(pricing.getBoundingClientRect().top).toBe(150);
    reduced.set(true);
    expect(root).not.toHaveAttribute('data-film');
    expect(Math.abs(pricing.getBoundingClientRect().top - 150)).toBeLessThan(1);
    motion.stop();
  });

  it('keeps a visitor as far through a part that fills the whole screen and changes height', () => {
    root.querySelector('main')!.insertAdjacentHTML('beforeend', '<section id="categories"></section><section id="pricing"></section>');
    const band = root.querySelector<HTMLElement>('#categories')!;
    const pricing = root.querySelector<HTMLElement>('#pricing')!;
    const film = () => root.hasAttribute('data-film');
    const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    band.getBoundingClientRect = () => box((film() ? 4800 : 2000) - clock.y, film() ? 4000 : 6000);
    pricing.getBoundingClientRect = () => box((film() ? 8800 : 8000) - clock.y, 900);

    const motion = start();
    clock.y = 4800 + 1000;
    settle();
    reduced.set(true);
    expect(root).not.toHaveAttribute('data-film');
    // A quarter of the way through it before, a quarter of the way through it now.
    expect(Math.abs(band.getBoundingClientRect().top + 1500)).toBeLessThan(2);
    motion.stop();
  });

  // The footer has no id. A visitor who leaves from there and comes Back gets a page drawn afresh,
  // on which the part they were reading is another element: it is found by where it stands.
  it('finds a part with no id again on a page drawn afresh, by its place among the parts', () => {
    const main = root.querySelector('main')!;
    const film = () => root.hasAttribute('data-film');
    const box = (top: number, height: number) => ({ height, width: 600, top, left: 0, right: 600, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    const draw = () => {
      const band = document.createElement('section');
      const foot = document.createElement('footer');
      band.getBoundingClientRect = () => box((film() ? 4800 : 2000) - clock.y, film() ? 300 : 500);
      foot.getBoundingClientRect = () => box((film() ? 5100 : 2500) - clock.y, 900);
      main.append(band, foot);
      return { band, foot };
    };
    const before = draw();
    const first = start();
    clock.y = 5100 - 100;
    settle();
    expect(before.foot.getBoundingClientRect().top).toBe(100);
    first.stop();

    before.band.remove();
    before.foot.remove();
    const after = draw();
    const motion = start();
    expect(root).not.toHaveAttribute('data-film');
    expect(after.foot.getBoundingClientRect().top).toBe(100);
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

  it('knows where each step of the rail goes while the film shows, and nowhere while the page is plain', () => {
    clock.y = 300;
    const motion = start();
    expect(motion.yForStep(2)).toBeNull();
    clock.y = 0;
    observers.topSeen();
    expect(motion.yForStep(0)).toBe(0);
    expect(motion.yForStep(1)).toBeCloseTo(1.03 * SCREEN, 5);
    expect(motion.yForStep(2)).toBeCloseTo(2.15 * SCREEN, 5);
    expect(motion.yForStep(3)).toBeCloseTo(3.03 * SCREEN, 5);
    // A step the film does not have.
    for (const none of [-1, 4, 1.5, Number.NaN]) expect(motion.yForStep(none)).toBeNull();
    motion.stop();
    expect(motion.yForStep(2)).toBeNull();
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

  it('draws the same moment on every frame while a strip opens above the film and the browser keeps the visitor’s place', () => {
    const motion = start();
    // Between Upload and Check, where the statement is on the move with every pixel scrolled.
    clock.y = 0.75 * SCREEN;
    settle();
    const sheet = root.querySelector<HTMLElement>('[data-sheet]')!;
    const before = sheet.style.transform;
    expect(before).not.toBe('');

    // A strip 40px tall opens above the film. The film's section is 40px further down the page,
    // and the browser has scrolled the page by the same 40px, so nothing on the screen has moved.
    const section = root.querySelector<HTMLElement>('.hf-film')!;
    section.getBoundingClientRect = () => ({ height: 0, width: 0, top: 40 - clock.y, left: 0, right: 0, bottom: 40 - clock.y, x: 0, y: 40 - clock.y, toJSON: () => ({}) });
    clock.y += 40;
    const seen = new Set<string>();
    for (let t = 5000; t < 6000; t += 16) {
      clock.fire(t);
      seen.add(sheet.style.transform);
    }
    expect([...seen]).toEqual([before]);
    expect(scrolls, 'times the film scrolled the page').toBe(0);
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

  // After a reload, or Back to the site from another one, the browser puts the page at the height
  // it was left at, and it does so just after the page has finished loading: measured in WebKit
  // and Chromium at 1440x860, the page was not there yet in the load event and was there by the
  // next frame. The film's code can arrive before that. Seen in WebKit with fonts 250ms late: the
  // page still stood at the top, the film switched on under a visitor who had been reading the
  // months, and they were left at the top of the film.
  describe('a page the browser has still to put back where it was left', () => {
    const reload = { type: 'reload', loadEnd: 0 };
    const startAs = (arrival: MotionEnv['arrival']) => {
      const motion = startHomeMotion(root, (s) => states.push(s), { ...env(), arrival });
      started.push(motion);
      return motion;
    };
    /** The page finishes loading, and the browser puts it at `y` a moment after the load event. */
    const loads = (loading: { mockReturnValue(state: DocumentReadyState): unknown }, y: number, at: number) => {
      loading.mockReturnValue('complete');
      window.dispatchEvent(new Event('load'));
      clock.y = y;
      clock.fire(at);
    };

    it('is not looked at before it has loaded: the film does not start under a visitor who is about to be put further down', () => {
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      const motion = startAs(() => reload);
      expect(root).not.toHaveAttribute('data-film');
      expect(states).toEqual([]);
      // Neither a late font, a change of size nor the passing of time starts it.
      window.dispatchEvent(new Event('resize'));
      for (let t = 0; t < 2000; t += 16) clock.fire(t);
      expect(root).not.toHaveAttribute('data-film');
      expect(states).toEqual([]);

      loads(loading, 3037, 2016);
      // One frame after the load event is where the browser was seen to be done; one more is kept.
      expect(states).toEqual([]);
      clock.fire(2032);
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      expect(clock.y).toBe(3037);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    it('gets the film once it has loaded, when it was reloaded at the top', () => {
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
      const motion = startAs(() => ({ type: 'back_forward', loadEnd: 0 }));
      expect(root).not.toHaveAttribute('data-film');
      loads(loading, 0, 16);
      clock.fire(32);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 0 });
      motion.stop();
    });

    it('is waited for two frames when it has only just loaded: the browser may not have put it back yet', () => {
      // Loading ended 4ms ago on the film's clock.
      clock.now = () => 1000;
      const motion = startAs(() => ({ type: 'reload', loadEnd: 996 }));
      expect(root).not.toHaveAttribute('data-film');
      expect(states).toEqual([]);
      clock.y = 3037;
      clock.fire(1016);
      clock.fire(1032);
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      motion.stop();
    });

    it('is looked at at once when it loaded a while ago: a visitor back from another page of the app', () => {
      clock.now = () => 5000;
      const motion = startAs(() => ({ type: 'reload', loadEnd: 4900 }));
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('is waited for at 99ms after its loading ended, and not at 100ms', () => {
      clock.now = () => 5000;
      const waited = startAs(() => ({ type: 'reload', loadEnd: 4901 }));
      expect(root).not.toHaveAttribute('data-film');
      waited.stop();
      const looked = startAs(() => ({ type: 'reload', loadEnd: 4900 }));
      expect(root).toHaveAttribute('data-film', 'on');
      looked.stop();
    });

    it('is looked at at once on an ordinary visit, loaded or not: no browser moves a page it is opening for the first time', () => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      for (const arrival of [() => ({ type: 'navigate', loadEnd: 0 }), () => ({ type: 'prerender', loadEnd: 0 }), () => null]) {
        const motion = startAs(arrival);
        expect(root).toHaveAttribute('data-film', 'on');
        motion.stop();
      }
    });

    it('is looked at at once where asking how the page was arrived at throws', () => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      const motion = startAs(() => {
        throw new Error('not telling');
      });
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('leaves nothing listening or waiting when the page is left before it has loaded', () => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      const before = windowListeners;
      const motion = startAs(() => reload);
      motion.stop();
      expect(windowListeners).toBe(before);
      expect(clock.pending()).toBe(0);
      window.dispatchEvent(new Event('load'));
      clock.fire(16);
      clock.fire(32);
      expect(root).not.toHaveAttribute('data-film');
      expect(states).toEqual([]);
    });

    it('still gives a visitor who presses the motion switch what they asked for, before it has loaded', () => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      const motion = startAs(() => reload);
      setMotionOff(true);
      setMotionOff(false);
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });
  });

  describe('a visitor who reloads the page with the film showing', () => {
    // A reload puts the page at the height it was left at, as Back does, and the page that loads
    // is the plain one. Nothing in memory outlives a reload, so the place is noted in the page's
    // own history entry as the page is hidden.
    const HEADER = 72;
    const PLAIN_FILM = 3000;
    const BELOW = (FILM.end + 1) * SCREEN + 700;
    const box = (top: number, height: number) => () => ({ height, width: 0, top: top - clock.y, left: 0, right: 0, bottom: top - clock.y + height, x: 0, y: top - clock.y, toJSON: () => ({}) });
    const noted = () => (window.history.state as Record<string, unknown> | null)?.[NOTE_KEY] as { from: number; y: number; place: Record<string, unknown> } | undefined;
    /**
     * What a reload does, as far as this test's page can show it: the film that was running is
     * gone and so is everything it remembered, and the note it wrote is now another page's.
     */
    const reloaded = (first: ReturnType<typeof startHomeMotion>, anotherPage = true) => {
      const note = noted();
      first.stop();
      // A start at the top uses up what the film remembers for Back, and takes the note out.
      const y = clock.y;
      clock.y = 0;
      start().stop();
      clock.y = y;
      if (note) window.history.replaceState({ [NOTE_KEY]: { ...note, from: anotherPage ? note.from - 1000 : note.from } }, '');
      scrolls = 0;
    };
    const hide = () => window.dispatchEvent(new Event('pagehide'));
    /** The film showing, the page scrolled to `y`, and hidden at once: before it has rested there. */
    const leftAt = (y: number) => {
      const first = start();
      clock.y = y;
      clock.fire(16);
      expect(noted()).toBeUndefined();
      hide();
      return first;
    };

    beforeEach(() => {
      root.querySelector<HTMLElement>('.hf-film')!.getBoundingClientRect = box(0, PLAIN_FILM);
      root.querySelector<HTMLElement>('[data-scene="sort"]')!.getBoundingClientRect = box(1900, 600);
    });
    afterEach(() => {
      Reflect.deleteProperty(document.documentElement, 'scrollHeight');
      window.history.replaceState(null, '');
    });

    it('notes the place as the page is hidden, and the page that loads at that height is brought to it', () => {
      const first = leftAt(BELOW);
      expect(noted()).toMatchObject({ from: performance.timeOrigin, y: BELOW, place: { at: 'below', by: null } });
      expect(noted()!.place.past).toBeCloseTo(700, 6);
      expect(scrolls).toBe(0);
      reloaded(first);

      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(1);
      // The note is used once: it is out of the entry, and the page is not moved again.
      expect(noted()).toBeUndefined();
      motion.stop();
      const again = start();
      expect(scrolls).toBe(1);
      again.stop();
    });

    it('brings them to the step of the film they left', () => {
      const first = leftAt(2.5 * SCREEN);
      expect(noted()).toMatchObject({ y: 2.5 * SCREEN, place: { at: 'film', u: 2.5, step: 2 } });
      reloaded(first);

      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.y).toBe(1900 - HEADER);
      motion.stop();
    });

    // A phone's browser can drop a tab that is not on the screen and load it again when the
    // visitor comes back to it. That page is never told it is going: being hidden is the last
    // it hears.
    it('notes the place when the tab is hidden, and not when it is shown again', () => {
      const first = start();
      clock.y = BELOW;
      clock.fire(16);
      const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(noted()).toBeUndefined();
      state.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(noted()).toMatchObject({ y: BELOW });
      first.stop();
    });

    // Seen in Chromium: what is written into the history entry as the page goes is not there
    // after the reload. WebKit keeps it. So the place is also noted while the visitor reads.
    it('notes the place once the page has rested there a moment, without being hidden, and once for each rest', () => {
      const replace = vi.spyOn(window.history, 'replaceState');
      const first = start();
      clock.y = BELOW;
      // Still on its way there, and then not yet at rest for long.
      for (let t = 0; t < 4000 && noted() === undefined; t += 16) clock.fire(t);
      expect(noted()).toMatchObject({ y: BELOW, place: { at: 'below' } });
      expect(replace).toHaveBeenCalledTimes(1);
      for (let t = 4000; t < 8000; t += 16) clock.fire(t);
      expect(replace).toHaveBeenCalledTimes(1);

      clock.y = 2.5 * SCREEN;
      for (let t = 8000; t < 12000; t += 16) clock.fire(t);
      expect(noted()).toMatchObject({ y: 2.5 * SCREEN, place: { at: 'film', step: 2 } });
      expect(replace).toHaveBeenCalledTimes(2);
      first.stop();
    });

    it('does not note a place the page is only passing', () => {
      const first = start();
      // A long scroll: never two frames at one height.
      for (let t = 0; t < 2000; t += 16) {
        clock.y += 40;
        clock.fire(t);
      }
      expect(noted()).toBeUndefined();
      first.stop();
    });

    it('takes the note out when the film is switched off, and the page is the plain one', () => {
      const first = leftAt(BELOW);
      expect(noted()).toBeDefined();
      setMotionOff(true);
      expect(root).not.toHaveAttribute('data-film');
      expect(noted()).toBeUndefined();
      first.stop();
    });

    it('takes the note out again when the page is hidden at the top, where there is nothing to come back to', () => {
      const first = leftAt(BELOW);
      expect(noted()).toBeDefined();
      clock.y = 0;
      settle();
      hide();
      expect(noted()).toBeUndefined();
      first.stop();
    });

    it('notes nothing for a plain page, which a reload leaves where it is', () => {
      clock.y = 2000;
      const first = start();
      expect(root).not.toHaveAttribute('data-film');
      hide();
      expect(noted()).toBeUndefined();
      first.stop();
    });

    it('notes nothing once the film has been ended', () => {
      const first = start();
      clock.y = BELOW;
      clock.fire(16);
      first.stop();
      hide();
      expect(noted()).toBeUndefined();
    });

    // Seen on a slow machine in WebKit: the browser put the page back before the fonts had
    // arrived, and the fonts then moved it 54px and 104px.
    it('brings them there too when late fonts have moved the page a little from that height', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      clock.y = BELOW - 104;
      const motion = start();
      expect(clock.y).toBe(PLAIN_FILM + 700);
      motion.stop();
    });

    it('brings them there too when the browser could not scroll the shorter page as far as it was left', () => {
      const first = leftAt(BELOW + 1300);
      reloaded(first);
      Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5500 + window.innerHeight });
      clock.y = 5500;
      const motion = start();
      expect(clock.y).toBe(PLAIN_FILM + 2000);
      motion.stop();
    });

    // Seen in Chromium and WebKit: the browser puts the page at the height it was left at only
    // as the page finishes loading, and the film can be started before that (in Chromium with
    // the page at some other height in the meantime).
    it('waits for the browser to put the page back while the page is still loading', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      clock.y = 1906;
      const motion = start();
      expect(scrolls).toBe(0);
      for (let t = 0; t < 2000; t += 16) clock.fire(t);
      expect(scrolls).toBe(0);
      expect(clock.y).toBe(1906);

      loading.mockReturnValue('complete');
      clock.y = BELOW;
      clock.fire(2016);
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(1);
      // And is done with it a moment later: a visitor who then scrolls to that height is left there.
      for (let t = 2032; t < 3000; t += 16) clock.fire(t);
      expect(clock.pending()).toBe(0);
      clock.y = BELOW;
      settle();
      expect(clock.y).toBe(BELOW);
      expect(scrolls).toBe(1);
      motion.stop();
    });

    // Seen in WebKit with fonts 250ms late: the film's code arrived while the page still stood at
    // the top, the film switched on there, and the note was thrown away with that.
    it('is brought to their place too when the film’s code arrives before the browser has put the page back', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      clock.y = 0;
      const motion = startHomeMotion(root, (s) => states.push(s), { ...env(), arrival: () => ({ type: 'reload', loadEnd: 0 }) });
      started.push(motion);
      for (let t = 0; t < 400; t += 16) clock.fire(t);
      expect(root).not.toHaveAttribute('data-film');
      expect(scrolls).toBe(0);

      loading.mockReturnValue('complete');
      window.dispatchEvent(new Event('load'));
      clock.y = BELOW;
      clock.fire(416);
      clock.fire(432);
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(1);
      expect(noted()).toBeUndefined();
      motion.stop();
    });

    // Seen in Chromium, once in 64 reloads: the page stood at the height it was left at before
    // it had loaded, the visitor was scrolled to their place, and the browser put the page back
    // at that height as loading ended.
    it('does nothing before the page has loaded, even with the page already at that height', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      const motion = start();
      for (let t = 0; t < 2000; t += 16) clock.fire(t);
      expect(clock.y).toBe(BELOW);
      expect(scrolls).toBe(0);

      loading.mockReturnValue('complete');
      clock.fire(2016);
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(1);
      motion.stop();
    });

    it('puts them at their place once more when the browser moves the page to that height again in the moment after', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const motion = start();
      expect(clock.y).toBe(PLAIN_FILM + 700);
      clock.fire(0);
      clock.fire(16);
      // The browser, a frame or two late.
      clock.y = BELOW;
      clock.fire(32);
      expect(clock.y).toBe(PLAIN_FILM + 700);
      expect(scrolls).toBe(2);
      motion.stop();
    });

    it('goes on waiting through a second look at the page (the fonts arriving, the window changing)', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
      clock.y = 1906;
      const motion = start();
      // The device's setting flips and flips back: each is a new look at the page.
      reduced.set(true);
      reduced.set(false);
      loading.mockReturnValue('complete');
      clock.y = BELOW;
      clock.fire(16);
      expect(clock.y).toBe(PLAIN_FILM + 700);
      motion.stop();
    });

    it('gives up a moment after the page has loaded, and leaves a visitor who then scrolls to that height alone', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      clock.y = 1906;
      const motion = start();
      // Loaded, and the browser has not put the page there: it is not going to.
      for (let t = 0; t < 1000; t += 16) clock.fire(t);
      expect(clock.pending()).toBe(0);
      clock.y = BELOW;
      settle();
      expect(clock.y).toBe(BELOW);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    it('is left alone at the top, where the film comes on, however the page is scrolled afterwards', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      clock.y = 0;
      const motion = start();
      expect(root).toHaveAttribute('data-film', 'on');
      clock.y = BELOW;
      settle();
      expect(clock.y).toBe(BELOW);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    it('is left alone when the note is this same page’s own, from a visit that is still going on', () => {
      const first = leftAt(BELOW);
      reloaded(first, false);
      const motion = start();
      expect(clock.y).toBe(BELOW);
      expect(scrolls).toBe(0);
      expect(noted()).toBeUndefined();
      motion.stop();
    });

    it('is left alone when they arrive by a link, even at that same height', () => {
      const first = leftAt(BELOW);
      reloaded(first);
      const motion = startHomeMotion(root, (s) => states.push(s), { ...env(), back: false });
      started.push(motion);
      expect(clock.y).toBe(BELOW);
      for (let t = 0; t < 1000; t += 16) clock.fire(t);
      expect(scrolls).toBe(0);
      motion.stop();
    });

    it('goes by what the film remembers, not by the entry’s note, when they come back with Back', () => {
      // Hidden at one place (the tab was switched away from and back), then left at another.
      const first = leftAt(BELOW);
      const note = noted()!;
      clock.y = 2.5 * SCREEN;
      settle();
      first.stop();
      window.history.replaceState({ [NOTE_KEY]: { ...note, from: note.from - 1000 } }, '');

      const motion = start();
      expect(clock.y).toBe(1900 - HEADER);
      expect(noted()).toBeUndefined();
      // The entry's note is not waited for either.
      clock.y = BELOW;
      settle();
      expect(clock.y).toBe(BELOW);
      motion.stop();
    });
  });

  describe('a film that is taken away and comes back (a phone turned on its side and back)', () => {
    const box = (top: number, height: number) => () => ({ height, width: 0, top, left: 0, right: 0, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
    /** Gives the screen a new height and lets the film look at it. */
    const turn = (height: number, fits: boolean) => {
      measure.mockReturnValue(fits ? { scale: 1, layout: LAYOUT } : { scale: 0, layout: null });
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = box(0, height);
      window.dispatchEvent(new Event('resize'));
      clock.fire(9000);
    };

    it('puts a visitor who has not scrolled since back at the very moment they were at', () => {
      const motion = start();
      clock.y = 2.5 * SCREEN;
      settle();
      turn(300, false);
      expect(root).not.toHaveAttribute('data-film');
      turn(SCREEN, true);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(clock.y).toBeCloseTo(2.5 * SCREEN, 5);
      expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 2 });
      motion.stop();
    });

    it('holds on to that moment through a second size the film does not fit', () => {
      const motion = start();
      clock.y = 3.6 * SCREEN;
      settle();
      turn(300, false);
      turn(280, false);
      turn(SCREEN, true);
      expect(clock.y).toBeCloseTo(3.6 * SCREEN, 5);
      motion.stop();
    });

    // WebKit does: a window 300px tall made 860px tall had been moved 297px by the time the page
    // heard of its new size.
    it('is not fooled by a browser that moves the page by itself as the screen changes size', () => {
      const motion = start();
      clock.y = 2.5 * SCREEN;
      settle();
      turn(300, false);
      for (let t = 9100; t < 9400; t += 16) clock.fire(t);
      clock.y += 297;
      turn(SCREEN, true);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(clock.y).toBeCloseTo(2.5 * SCREEN, 5);
      motion.stop();
    });

    it('stops watching once the visitor has scrolled the plain page', () => {
      const motion = start();
      clock.y = 2.5 * SCREEN;
      settle();
      turn(300, false);
      // While the place is kept, one frame at a time is asked for, and nothing is drawn.
      clock.fire(9100);
      expect(clock.pending()).toBe(1);
      clock.y += 40;
      clock.fire(9116);
      expect(clock.pending()).toBe(0);
      motion.stop();
    });

    it('keeps nothing, and watches nothing, when the film is taken away at the top of the page', () => {
      const motion = start();
      turn(300, false);
      expect(root).not.toHaveAttribute('data-film');
      expect(clock.pending()).toBe(0);
      motion.stop();
    });

    it('goes by the step they are reading, with its words whole, once they have scrolled the plain page', () => {
      const motion = start();
      clock.y = 1.2 * SCREEN;
      settle();
      turn(300, false);
      // On the plain page they read on, down to the third step: its top is under the header, the
      // fourth is still further down the screen.
      const section = root.querySelector<HTMLElement>('.hf-film')!;
      section.getBoundingClientRect = () => box(-clock.y, 6000)();
      clock.y += 900;
      clock.fire(9100);
      root.querySelector<HTMLElement>('[data-scene="sort"]')!.getBoundingClientRect = box(40, 200);
      root.querySelector<HTMLElement>('[data-scene="see"]')!.getBoundingClientRect = box(500, 200);
      turn(SCREEN, true);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(clock.y).toBeCloseTo(FILM.readFrom[2] * SCREEN, 5);
      expect(last().step).toBe(2);
      motion.stop();
    });
  });

  // On paper the pinned stage is one frame and four screens of nothing, and the words of the
  // other steps are not printed at all.
  it('is the plain page while the page is printed, and the film at the same moment afterwards', () => {
    const motion = start();
    clock.y = 2.5 * SCREEN;
    settle();
    window.dispatchEvent(new Event('beforeprint'));
    expect(root).not.toHaveAttribute('data-film');
    expect(last().film).toBe(false);
    window.dispatchEvent(new Event('afterprint'));
    expect(root).toHaveAttribute('data-film', 'on');
    expect(clock.y).toBeCloseTo(2.5 * SCREEN, 5);
    expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 2 });
    motion.stop();
    // Nothing is heard of a later print.
    window.dispatchEvent(new Event('beforeprint'));
    window.dispatchEvent(new Event('afterprint'));
    expect(root).not.toHaveAttribute('data-film');
  });

  // The film takes over only at the top of the page, or where it was itself taken away.
  describe('a visitor who arrived part-way down, and never had the film', () => {
    it('is not pulled into it when a print ends', () => {
      clock.y = 300;
      const motion = start();
      expect(last().reason).toBe('scrolled');
      window.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('afterprint'));
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      expect(scrolls).toBe(0);
      // ...and still gets it at the top.
      clock.y = 0;
      observers.topSeen();
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('is not pulled into it when their device stops asking for less movement', () => {
      reduced.matches = true;
      clock.y = 300;
      const motion = start();
      reduced.set(false);
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'scrolled', step: 0 });
      expect(scrolls).toBe(0);
      clock.y = 0;
      observers.topSeen();
      expect(root).toHaveAttribute('data-film', 'on');
      motion.stop();
    });

    it('does get the film back where it was, when it was the device’s setting that took it away', () => {
      const motion = start();
      clock.y = 2.5 * SCREEN;
      settle();
      reduced.set(true);
      expect(root).not.toHaveAttribute('data-film');
      reduced.set(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(clock.y).toBeCloseTo(2.5 * SCREEN, 5);
      motion.stop();
    });
  });

  describe('the foot row, where Skip is', () => {
    const foot = () => root.querySelector<HTMLElement>('[data-foot]')!;

    it('is out of reach on the first screen and comes once the headline has left', () => {
      const motion = start();
      settle();
      expect(foot()).toHaveAttribute('data-away');
      expect(foot().style.opacity).toBe('0');
      clock.y = 0.6 * SCREEN;
      settle();
      expect(foot()).not.toHaveAttribute('data-away');
      expect(foot().style.opacity).toBe('1');
      motion.stop();
    });

    it('waits for the statement to lie flat where the statement takes the foot of the screen', () => {
      measure.mockReturnValue({ scale: 1, layout: { ...LAYOUT, oneColumn: true } });
      const motion = start();
      clock.y = 0.6 * SCREEN;
      settle();
      expect(foot()).toHaveAttribute('data-away');
      clock.y = 1.5 * SCREEN;
      settle();
      expect(foot()).not.toHaveAttribute('data-away');
      motion.stop();
    });

    it('is left as the page drew it once the film is gone', () => {
      const motion = start();
      clock.y = 1.5 * SCREEN;
      settle();
      motion.stop();
      expect(foot()).not.toHaveAttribute('data-away');
      expect(foot().getAttribute('style') ?? '').toBe('');
    });
  });

  describe('the visitor’s motion switch', () => {
    it('applies a choice made on an earlier visit to this page before the film can start', () => {
      setMotionOff(true);
      const motion = start();
      expect(root).not.toHaveAttribute('data-film');
      // Plain from the first word: the film was never on, not even for a frame.
      expect(states).toEqual([{ film: false, canRun: true, reason: 'motion-off', step: 0 }]);
      expect(clock.pending()).toBe(0);
      motion.stop();
    });

    it('gives the plain page at once when switched off, and the film at the same moment when switched on', () => {
      const motion = start();
      clock.y = 2.5 * SCREEN;
      settle();
      setMotionOff(true);
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: true, reason: 'motion-off', step: 0 });
      setMotionOff(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(clock.y).toBeCloseTo(2.5 * SCREEN, 5);
      expect(last()).toEqual({ film: true, canRun: true, reason: null, step: 2 });
      motion.stop();
    });

    it('stays off through a change of the screen’s size', () => {
      const motion = start();
      setMotionOff(true);
      window.dispatchEvent(new Event('resize'));
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 700, width: 0, top: 0, left: 0, right: 0, bottom: 700, x: 0, y: 0, toJSON: () => ({}) });
      clock.fire(9000);
      expect(root).not.toHaveAttribute('data-film');
      expect(last().reason).toBe('motion-off');
      motion.stop();
    });

    // The page's own first look waits for the top. A press of the switch changes the whole screen
    // anyway, so the film may start from wherever the visitor is.
    it('gives the film to a visitor part-way down who switches motion off and on again', () => {
      clock.y = 300;
      const motion = start();
      expect(last().reason).toBe('scrolled');
      setMotionOff(true);
      expect(last().reason).toBe('motion-off');
      setMotionOff(false);
      expect(root).toHaveAttribute('data-film', 'on');
      expect(last().film).toBe(true);
      motion.stop();
    });

    it('does not bring the film to a device that asks for less movement', () => {
      reduced.matches = true;
      const motion = start();
      setMotionOff(true);
      setMotionOff(false);
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: false, reason: 'reduced-motion', step: 0 });
      motion.stop();
    });

    it('hears nothing of the switch after stop', () => {
      const motion = start();
      motion.stop();
      const before = states.length;
      setMotionOff(true);
      setMotionOff(false);
      expect(states).toHaveLength(before);
      expect(root).not.toHaveAttribute('data-film');
    });
  });

  describe('a film that goes wrong', () => {
    /** What the film said out loud for whatever watches the page for errors. */
    let reported: ReturnType<typeof vi.fn<(error: unknown) => void>>;
    beforeEach(() => {
      reported = vi.fn<(error: unknown) => void>();
      vi.stubGlobal('reportError', reported);
    });

    it('leaves the plain page, and throws nothing at the page, when measuring fails', () => {
      measure.mockImplementation(() => {
        throw new Error('measure');
      });
      let motion: ReturnType<typeof start> | null = null;
      expect(() => {
        motion = start();
      }).not.toThrow();
      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: false, reason: 'unsupported', step: 0 });
      expect(clock.pending()).toBe(0);
      expect(reported).toHaveBeenCalledTimes(1);
      (motion as ReturnType<typeof start> | null)?.stop();
    });

    it('goes back to the plain page, for good, when a frame cannot be drawn', () => {
      const motion = start();
      clock.y = 1.5 * SCREEN;
      settle();
      expect(root).toHaveAttribute('data-film', 'on');

      // The page draws the stage again without one of the parts the film moves.
      const stage = root.querySelector<HTMLElement>('[data-stage]')!;
      const redrawn = stage.cloneNode(true) as HTMLElement;
      redrawn.querySelector('[data-strip]')!.remove();
      stage.replaceWith(redrawn);
      clock.y = 1.6 * SCREEN;
      expect(settle).not.toThrow();

      expect(root).not.toHaveAttribute('data-film');
      expect(last()).toEqual({ film: false, canRun: false, reason: 'unsupported', step: 0 });
      expect(clock.pending()).toBe(0);

      // It is not tried again on this page.
      const before = measure.mock.calls.length;
      root.querySelector<HTMLElement>('[data-screen]')!.getBoundingClientRect = () => ({ height: 500, width: 0, top: 0, left: 0, right: 0, bottom: 500, x: 0, y: 0, toJSON: () => ({}) });
      window.dispatchEvent(new Event('resize'));
      clock.fire(9000);
      expect(measure.mock.calls.length).toBe(before);
      expect(root).not.toHaveAttribute('data-film');
      // Said once, not once a frame.
      expect(reported).toHaveBeenCalledTimes(1);
      motion.stop();
    });

    it('goes back to the plain page when drawing a frame throws', () => {
      const motion = start();
      const sheet = root.querySelector<HTMLElement>('[data-sheet]')!;
      vi.spyOn(sheet.style, 'setProperty').mockImplementation(() => {
        throw new Error('draw');
      });
      clock.y = 1.5 * SCREEN;
      expect(settle).not.toThrow();
      expect(root).not.toHaveAttribute('data-film');
      expect(last().film).toBe(false);
      expect(clock.pending()).toBe(0);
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
