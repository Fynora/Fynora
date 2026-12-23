import { decide, type Decision, type PlainReason } from './decide';
import { createFilm } from './film';
import { filmPose, type FilmLayout } from './filmPose';
import { createLoop, type Clock, type Frame } from './loop';
import { clearLayout, measureFilm, readMode, settleLayout, supported } from './measure';
import { createSections, type Sections } from './sections';
import { FILM } from './timeline';
import { motionOff, onMotionChoice } from '../motionChoice';

/**
 * Switches the home page's film on and off, and runs it.
 *
 * The page React draws is the plain page. `startHomeMotion` is called after its first paint. It
 * measures whether the film fits this screen, decides (decide.ts) whether to show it, and if so
 * lays the stage out and draws a frame for every frame the browser shows, from how far the
 * visitor has scrolled. Whenever the film cannot or should not run, the page is the plain page
 * again, with nothing of the film left on it.
 *
 * It listens for no scrolling. The loop reads the scroll position once a frame.
 *
 * Nothing here lets an error out. A film that fails costs the visitor the film and nothing else:
 * see `giveUp`.
 */

export type Step = 0 | 1 | 2 | 3;

export interface MotionState {
  film: boolean;
  /** Whether the film could run on this screen at all (see `Decision.canRun`). */
  canRun: boolean;
  reason: PlainReason | null;
  /** Upload, Check, Sort or See: where the film is. 0 while the page is plain. */
  step: Step;
}

export interface HomeMotion {
  /** Ends it and leaves the plain page, exactly as React drew it. */
  stop(): void;
  /**
   * Where to scroll to for the part of the page with this id, or null when the page's own place
   * for it is right (always, while the page is plain).
   */
  yFor(id: string): number | null;
  /**
   * Where to scroll to for a step of the film (0 Upload, 1 Check, 2 Sort, 3 See): just inside it.
   * Null while the page is plain, where the steps are one under another and there is no rail, and
   * for a number that is not a step.
   */
  yForStep(step: number): number | null;
}

/** What the movement needs from the browser. A test hands in its own. */
export interface MotionEnv {
  clock: Clock;
  measure: typeof measureFilm;
  supported(): boolean;
  reducedMotion: MediaQueryList;
  /**
   * Whether the visitor came to the page with Back or Forward. Only then does the browser put
   * them at the height they left at; the page says so, because only the router knows.
   */
  back: boolean;
}

/** The parts of the film a link can point at, by id, and the step each one is. */
const STEP_OF_ID: Readonly<Record<string, Step>> = { film: 0, how: 1 };
/** The header's room at the top of the screen, in px. A step of the plain page starts under it. */
const HEADER = 72;
/** How quickly the statement follows the pointer, in ms. */
const LEAN_EASE = 220;

const running = new WeakMap<HTMLElement, HomeMotion>();

const browserClock = (): Clock => ({
  now: () => performance.now(),
  raf: (cb) => window.requestAnimationFrame(cb),
  caf: (id) => window.cancelAnimationFrame(id),
  scrollY: () => window.scrollY,
});

/**
 * The part of the page a visitor below the film is reading: how far down the screen its top is
 * (above the screen is less than nothing) and how tall it is, in px. The id finds it again on a
 * page drawn afresh, where the element is another one.
 */
interface Reading {
  el: Element;
  id: string;
  /** Its place among the parts that follow the film, and what kind of element it is. */
  n: number;
  tag: string;
  top: number;
  height: number;
  /**
   * How far down the screen the part's heading is, when the heading is on the screen. A pinned
   * part stands its heading in the middle of the screen and the plain one has it under the part's
   * top, so it is the heading that is put back where it was, not the part. Null with no heading
   * on the screen.
   */
  head: number | null;
}

/**
 * Where the visitor is, in a way that means the same on the plain page and in the film.
 *
 * Below the film that is the part being read (`by`). A distance from the film's end (`past`) is
 * only the fallback: the rows of category names are one line each with the film and wrap without
 * it, so the same distance is a different place in the two.
 */
type Place = { at: 'above' } | { at: 'film'; u: number; step: Step } | { at: 'below'; past: number; by: Reading | null };

/**
 * Where the visitor was when the home page was last left with the film showing: how far the page
 * was scrolled, and the place that was.
 *
 * A visitor who goes to another page of the app and presses Back is put by the browser at the
 * height they left at. The page they come back to starts plain, and the plain page is shorter
 * than the film (its four steps take a screen or so each, the film five), so the same height is a
 * different place: seen in Chromium and WebKit at 1440x860, the months heading left 200px down
 * the screen came back 1870px above it. So the place is kept here, in memory only, and the next
 * start that is told the visitor came with Back, and finds the page plain at that same height,
 * scrolls to the place instead.
 */
let left: { y: number; place: Place } | null = null;
/** How close the browser's height must be to the one that was left, in px. */
const SAME_HEIGHT = 2;

/**
 * Says an error out loud, so that whatever watches the page for errors hears of it. Never thrown
 * at the page: a film that fails must cost the visitor nothing but the film.
 */
function tell(error: unknown): void {
  try {
    if (typeof globalThis.reportError === 'function') globalThis.reportError(error);
    else console.error(error);
  } catch {
    // Nothing more can be done about an error that cannot even be reported.
  }
}

export function startHomeMotion(root: HTMLElement, onState: (state: MotionState) => void, env: Partial<MotionEnv> = {}): HomeMotion {
  // Starting twice must not leave two films drawing on one page.
  running.get(root)?.stop();

  const clock = env.clock ?? browserClock();
  const measure = env.measure ?? measureFilm;
  const isSupported = env.supported ?? supported;
  const reducedMotion = env.reducedMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)');

  const section = root.querySelector<HTMLElement>('.hf-film');
  const marker = root.querySelector<HTMLElement>('[data-screen]');
  const sentinel = root.querySelector<HTMLElement>('.hf-top-sentinel');
  const scenes = ['hero', 'check', 'sort', 'see'].map((name) => root.querySelector<HTMLElement>(`[data-scene="${name}"]`));

  const film = createFilm(root);
  /** What moves in the sections after the film. There only while the film is on. */
  let sections: Sections | null = null;
  let alive = true;
  let on = false;
  let layout: FilmLayout | null = null;
  /** The height of the screen and the film's top edge on the page, in px. */
  let screen = 0;
  let filmTop = 0;
  /** How far into the film the last frame was, in screens. */
  let u = 0;
  let drawnAt = Number.NaN;
  let state: MotionState | null = null;
  /** The size of the screen at the last measurement. */
  let size = '';
  let waiting = 0;
  let marked = false;
  let topWatch: IntersectionObserver | null = null;
  /**
   * Where the visitor was when the film was last taken from under them (a phone turned on its
   * side, say), and how far the plain page was scrolled once they had been put at that place.
   *
   * When the screen changes again the browser keeps the height, not the place, and by the time
   * anything here hears of the change the plain page is already laid out for the new screen: the
   * step read off it is then some other step. Seen at 360x740 and 375x667 in Chromium: a visitor
   * at the third step who turned the phone and turned it back came back at the second. So until
   * the visitor scrolls the plain page, the place the film was at is the one that counts.
   *
   * Whether they have scrolled cannot be told from the height alone when the screen changes:
   * WebKit moves the page by itself then (seen at 1440 wide, 300 tall made 860 tall: 923 became
   * 1220 before anything here ran). So while a place is kept, the loop looks once a frame, and
   * only a move on a screen of the size last looked at is taken for the visitor's.
   */
  let kept: { y: number; place: Place } | null = null;
  /** Set once the film has failed on this page. It is not tried again here: the page stays plain. */
  let failed = false;
  /**
   * The page is being printed. On paper the pinned stage is one frame followed by four screens of
   * nothing, with the words of the other steps not printed at all: the plain page is what prints.
   */
  let printing = false;
  /** Where the pointer is (-1 to 1 each way), and where the statement has leaned to so far. */
  const pointer = { x: 0, y: 0 };
  const lean = { x: 0, y: 0 };

  const report = (next: MotionState): void => {
    if (state && state.film === next.film && state.canRun === next.canRun && state.reason === next.reason && state.step === next.step) return;
    state = next;
    try {
      onState(next);
    } catch {
      // The page's listener is not the film's to fix, and must not stop the film.
    }
  };

  const readGeometry = (): void => {
    screen = marker ? marker.getBoundingClientRect().height : 0;
    filmTop = section ? section.getBoundingClientRect().top + clock.scrollY() : 0;
  };
  const readSize = (): string => `${root.getBoundingClientRect().width}x${marker ? marker.getBoundingClientRect().height : 0}`;

  const draw = (): void => {
    if (!on || !layout) return;
    const pose = filmPose(u, layout, layout.oneColumn ? undefined : lean);
    // A stage the film cannot draw on would sit pinned and still for five screens of scrolling.
    if (!film.draw(pose, layout)) throw new Error('home film: a part of the stage is missing');
    if (state && pose.step !== state.step) report({ ...state, step: pose.step });
  };

  const loop = createLoop(clock, (frame: Frame) => {
    if (!on && kept) {
      // The film was taken away part-way. Has the visitor moved on since? (See `kept`.)
      if (readSize() === size && Math.abs(clock.scrollY() - kept.y) > SAME_HEIGHT) {
        kept = null;
        loop.stop();
      }
      return;
    }
    if (!on || !layout || !(screen > 0)) return;
    // The sections after the film move on every frame: some of them by the clock, with the page
    // standing still.
    try {
      sections?.frame(frame);
    } catch (error) {
      giveUp(error);
      return;
    }
    const next = (frame.y - filmTop) / screen;
    const ease = 1 - Math.exp(-frame.dt / LEAN_EASE);
    const leanX = Math.abs(pointer.x - lean.x) < 0.001 ? pointer.x : lean.x + (pointer.x - lean.x) * ease;
    const leanY = Math.abs(pointer.y - lean.y) < 0.001 ? pointer.y : lean.y + (pointer.y - lean.y) * ease;
    // A frame on which nothing moved draws nothing.
    if (next === drawnAt && leanX === lean.x && leanY === lean.y) return;
    lean.x = leanX;
    lean.y = leanY;
    u = next;
    drawnAt = next;
    try {
      draw();
    } catch (error) {
      giveUp(error);
    }
  }, () => {
    // Where the film starts on the page, read afresh on every frame it is on: a strip that opens
    // or closes above it moves it, and the frame that follows must already know (see loop.ts).
    if (on && section) filmTop = section.getBoundingClientRect().top + clock.scrollY();
    return filmTop;
  });

  /**
   * The part of the page after the film that the visitor is reading: the first whose top is on
   * the screen; if none starts on the screen, the one the top of the screen is inside; or the last
   * of them for a visitor who is past them all.
   */
  const following = (): Element[] => {
    const all: Element[] = [];
    // Everything that follows the film on the page: after it in its parent, and after each parent.
    for (let el: Element | null = section; el && el !== root; el = el.parentElement) {
      for (let next = el.nextElementSibling; next; next = next.nextElementSibling) all.push(next);
    }
    return all;
  };
  const reading = (): Reading | null => {
    const tall = window.innerHeight;
    let covering: Reading | null = null;
    let last: Reading | null = null;
    const all = following();
    for (let n = 0; n < all.length; n += 1) {
      const box = all[n].getBoundingClientRect();
      if (!(box.height > 0)) continue;
      const head = all[n].querySelector('h2')?.getBoundingClientRect();
      last = {
        el: all[n],
        id: all[n].id,
        n,
        tag: all[n].tagName,
        top: box.top,
        height: box.height,
        head: head && head.height > 0 && head.top >= 0 && head.top < tall ? head.top : null,
      };
      if (!(box.bottom > 0)) continue;
      // A part whose top is on the screen is kept to the pixel, so it is the one to go by. The
      // part the top of the screen is inside is used only when no part starts on the screen.
      if (box.top >= 0) return box.top < tall || !covering ? last : covering;
      covering ??= last;
    }
    return covering ?? last;
  };
  /**
   * Where that part is now: the same element, or on a page drawn afresh the one with its id, or
   * (the footer has no id) the one standing where it stood among the parts.
   */
  const found = (by: Reading): Element | null => {
    if (by.el.isConnected && root.contains(by.el)) return by.el;
    const named = by.id ? root.ownerDocument.getElementById(by.id) : null;
    if (named && root.contains(named)) return named;
    const placed = following()[by.n];
    return placed && placed.tagName === by.tag && placed.id === by.id ? placed : null;
  };

  /** Where the visitor is now, read before anything is changed. */
  const place = (): Place => {
    const y = clock.scrollY();
    if (!section || y <= filmTop) return { at: 'above' };
    if (on) {
      if (u > FILM.end) return { at: 'below', past: y - (filmTop + (FILM.end + 1) * screen), by: reading() };
      return { at: 'film', u, step: stepAt(u) };
    }
    const bottom = filmTop + section.getBoundingClientRect().height;
    if (y >= bottom - HEADER) return { at: 'below', past: y - bottom, by: reading() };
    let step: Step = 0;
    scenes.forEach((scene, i) => {
      if (scene && scene.getBoundingClientRect().top <= HEADER + 1) step = i as Step;
    });
    return { at: 'film', u: Math.min((y - filmTop) / (screen || 1), 0.9), step };
  };

  /** Scrolls so that the visitor is where they were, after the page under them changed. */
  const restore = (was: Place, wasOn: boolean): void => {
    if (!section || was.at === 'above' || (!wasOn && !on)) return;
    let y: number;
    const part = was.at === 'below' && was.by ? found(was.by) : null;
    if (was.at === 'below' && was.by && part) {
      // The part they were reading, as far down the screen as it was. If the top of the screen
      // was inside it and it has changed height (the rows of names), the screen is put as far
      // through it as it was: a visitor at its last line is reading what follows it.
      const box = part.getBoundingClientRect();
      const head = was.by.head === null ? undefined : part.querySelector('h2')?.getBoundingClientRect();
      const through = -was.by.top;
      const resized = through > 0 && was.by.height > 0 && Math.abs(box.height - was.by.height) >= 0.5;
      // The heading they could see goes back where it was: a part that is pinned with the film
      // has its heading somewhere else in it than the same part on the plain page.
      if (head && head.height > 0 && was.by.head !== null) y = clock.scrollY() + head.top - was.by.head;
      else y = clock.scrollY() + box.top + (resized ? (through / was.by.height) * box.height : through);
    } else if (on) {
      if (was.at === 'below') y = filmTop + (FILM.end + 1) * screen + was.past;
      else if (wasOn) y = filmTop + was.u * screen;
      else y = filmTop + (was.step === 0 ? was.u : FILM.readFrom[was.step]) * screen;
    } else if (was.at === 'below') {
      y = filmTop + section.getBoundingClientRect().height + was.past;
    } else {
      const scene = scenes[was.step];
      y = was.step === 0 || !scene ? filmTop + Math.min(was.u, 0.9) * screen : scene.getBoundingClientRect().top + clock.scrollY() - HEADER;
    }
    if (Math.abs(y - clock.scrollY()) >= 1) window.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
  };

  /** The page's own first look waits at 'scrolled' until the visitor is back at the very top. */
  const watchTop = (wanted: boolean): void => {
    if (wanted === (topWatch !== null)) return;
    if (!wanted) {
      topWatch?.disconnect();
      topWatch = null;
      return;
    }
    if (!sentinel) return;
    // The sentinel is the first 8px of the page. Nearly all of it showing means the top.
    topWatch = new IntersectionObserver(
      (entries) => {
        if (alive && !on && entries.some((entry) => entry.isIntersecting) && clock.scrollY() < 1) evaluate('auto');
      },
      { threshold: [0.9] },
    );
    topWatch.observe(sentinel);
  };

  /**
   * The film failed: something it needs is missing, or its own code threw. The visitor gets the
   * plain page, at the place they were, and the film is not tried again on this page.
   */
  function giveUp(error: unknown): void {
    const first = !failed;
    failed = true;
    if (first) {
      tell(error);
      try {
        look('resize');
        return;
      } catch {
        // Even the way back failed. What follows is the least that leaves a plain page.
      }
    }
    on = false;
    layout = null;
    kept = null;
    loop.stop();
    try {
      sections?.stop();
    } catch {
      // Whatever could not be taken off is left: there is nothing else to try.
    }
    sections = null;
    try {
      film.clear();
      clearLayout(root);
    } catch {
      // The same.
    }
    root.removeAttribute('data-film');
    watchTop(false);
    report({ film: false, canRun: false, reason: 'unsupported', step: 0 });
  }

  function evaluate(asked: 'auto' | 'visitor' | 'resize'): void {
    if (!alive) return;
    try {
      look(asked);
    } catch (error) {
      giveUp(error);
    }
  }

  function look(asked: 'auto' | 'visitor' | 'resize'): void {
    const wasOn = on;
    // A visitor the film was taken from, who has not scrolled since, is still where the film was.
    const still = !wasOn && kept !== null;
    const was = kept && !wasOn ? kept.place : place();
    const can = isSupported() && !failed;
    const calm = reducedMotion.matches || printing;

    // Measuring wants a stage the film has not drawn on, and a browser that lacks what the film
    // needs is not measured at all. A visitor who switched movement off is still measured for:
    // whether the film would fit is what says whether they are shown the switch to bring it back.
    film.clear();
    const mode = can && !calm ? readMode() : null;
    const measured = mode ? measure(root, mode) : { scale: 0, layout: null };
    const decision: Decision = decide({
      reducedMotion: calm,
      motionOff: motionOff(),
      // Where nothing was measured, the size is not what keeps the page plain.
      scale: can && !calm ? measured.scale : 1,
      scrollY: clock.scrollY(),
      // A film that is already showing is not taken away because the visitor has scrolled.
      trigger: wasOn ? 'resize' : asked,
      supported: can,
      smallTouchScreen: false,
    });

    on = decision.film && measured.layout !== null && mode !== null;
    layout = on ? measured.layout : null;
    if (on) {
      root.setAttribute('data-film', 'on');
      settleLayout(root);
    } else {
      // The sections after the film stand still on the plain page, and are the plain page's own
      // height before the visitor is put back at their place on it.
      const moving = sections;
      sections = null;
      moving?.stop();
      clearLayout(root);
      root.removeAttribute('data-film');
    }
    size = readSize();
    readGeometry();
    restore(was, wasOn || still);
    // Started once the visitor is at their place: which headings are still to come is judged
    // from where they are on the screen.
    if (on && mode) {
      if (sections) sections.resize(mode);
      else sections = createSections(root, mode, { leans });
      // The months and the ending take their pinned height only now, and everything below them
      // moves with that: the visitor is put back at their place once more.
      restore(was, wasOn || still);
    }
    // Nothing is kept at the top of the page, where there is nothing to come back to, or for a
    // film that will not come back.
    kept = !on && !failed && (wasOn || still) && was.at !== 'above' ? { y: clock.scrollY(), place: was } : null;

    loop.stop();
    drawnAt = Number.NaN;
    // While a place is kept the loop only watches for the visitor moving on.
    if (kept) loop.start();
    if (on) {
      u = screen > 0 ? (clock.scrollY() - filmTop) / screen : 0;
      loop.start();
      if (!marked) {
        marked = true;
        try {
          performance.mark('home-film-ready');
        } catch {
          // A browser without marks loses nothing but the mark.
        }
      }
    }
    watchTop(decision.reason === 'scrolled');
    report({ film: on, canRun: decision.canRun, reason: on ? null : (decision.reason ?? 'no-fit'), step: on ? stepAt(u) : 0 });
    draw();
  }

  /** Something about the page's size may have changed. Looked at once a frame at most. */
  const changed = (): void => {
    if (!alive || waiting) return;
    waiting = clock.raf(() => {
      waiting = 0;
      if (!alive) return;
      if (readSize() === size) {
        // The same screen: at most the film's place on the page has moved (a strip above it
        // opened or closed), which the next frame takes up.
        readGeometry();
        drawnAt = Number.NaN;
        return;
      }
      evaluate('resize');
    });
  };
  /**
   * The device's wish for less movement changed, or a print began or ended. That brings back a
   * film that was taken away part-way, where it was; it does not pull in a visitor who never had
   * the film here: for them it is the page's own first look again, which waits for the top.
   */
  const again = (): void => {
    if (alive) evaluate(kept ? 'resize' : 'auto');
  };
  /**
   * The visitor pressed the motion switch. Off is the plain page, at once, at the step they were
   * at; on is the film, at once, from wherever they are: the press changes the whole screen
   * anyway, so the film does not wait for the top of the page as its own first look does.
   */
  const chosen = (): void => {
    if (alive) evaluate('visitor');
  };
  const toPaper = (): void => {
    printing = true;
    again();
  };
  const fromPaper = (): void => {
    printing = false;
    again();
  };
  const moved = (event: PointerEvent): void => {
    pointer.x = (event.clientX / window.innerWidth - 0.5) * 2;
    pointer.y = (event.clientY / window.innerHeight - 0.5) * 2;
  };

  const sizeWatch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed);
  sizeWatch?.observe(root);
  window.addEventListener('resize', changed);
  window.addEventListener('beforeprint', toPaper);
  window.addEventListener('afterprint', fromPaper);
  reducedMotion.addEventListener('change', again);
  const unchoose = onMotionChoice(chosen);
  // The statement leans towards a mouse, never towards a finger.
  const leans = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (leans) window.addEventListener('pointermove', moved, { passive: true });
  // Words set in a font that arrives late are a different size from the ones first measured.
  if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
    void document.fonts.ready.then(() => {
      if (alive) evaluate(on ? 'resize' : 'auto');
    });
  }

  const motion: HomeMotion = {
    stop() {
      if (!alive) return;
      alive = false;
      loop.stop();
      if (waiting) clock.caf(waiting);
      waiting = 0;
      watchTop(false);
      sizeWatch?.disconnect();
      window.removeEventListener('resize', changed);
      window.removeEventListener('beforeprint', toPaper);
      window.removeEventListener('afterprint', fromPaper);
      reducedMotion.removeEventListener('change', again);
      unchoose();
      if (leans) window.removeEventListener('pointermove', moved);
      // No scrolling here: the page is being left, and where the next one opens is not the
      // film's to say. Where the visitor was is noted, for when they come back (see `left`):
      // from the page's real height, which the film's own trails by a few frames. The page ends
      // the film before the app scrolls for the next page (HomeFilm.tsx), so the height is still
      // the visitor's.
      left = null;
      const y = clock.scrollY();
      if (on && screen > 0 && y > filmTop) {
        const at = (y - filmTop) / screen;
        left = { y, place: at > FILM.end ? { at: 'below', past: y - (filmTop + (FILM.end + 1) * screen), by: reading() } : { at: 'film', u: at, step: stepAt(at) } };
      }
      on = false;
      layout = null;
      sections?.stop();
      sections = null;
      film.clear();
      clearLayout(root);
      root.removeAttribute('data-film');
      if (running.get(root) === motion) running.delete(root);
    },

    yFor(id) {
      return id in STEP_OF_ID ? motion.yForStep(STEP_OF_ID[id]) : null;
    },

    yForStep(step) {
      if (!alive || !on || !(step in FILM.jumpTo)) return null;
      return filmTop + FILM.jumpTo[step as Step] * screen;
    },
  };
  running.set(root, motion);

  // The note is used once, by this start or by none.
  const before = left;
  left = null;
  evaluate('auto');
  // A link can land at that same height by chance (the last section of the page, say).
  if (before && !on && env.back === true) {
    const y = clock.scrollY();
    // A page too short to be scrolled as far as it was left at is scrolled to its end.
    const most = document.documentElement.scrollHeight - window.innerHeight;
    const sameHeight = Math.abs(y - before.y) <= SAME_HEIGHT || (before.y > most && Math.abs(y - most) <= SAME_HEIGHT);
    if (sameHeight) restore(before.place, true);
  }
  return motion;
}

function stepAt(u: number): Step {
  let step: Step = 0;
  if (u >= FILM.railFrom[1] - 0.01) step = 1;
  if (u >= FILM.railFrom[2] - 0.01) step = 2;
  if (u >= FILM.railFrom[3] - 0.01) step = 3;
  return step;
}
