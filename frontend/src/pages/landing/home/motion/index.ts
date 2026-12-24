import { canvasAllowed, createFrameWatch, HIGH_CONTRAST } from './canvasGate';
import { decide, type Decision, type PlainReason } from './decide';
import { createDust, DUST_COLOURS, DUST_PARTS, type Dust } from './dust';
import { createFilm } from './film';
import { filmPose, type FilmLayout, type FilmPose } from './filmPose';
import { createLoop, type Clock, type Frame } from './loop';
import { clearLayout, measureFilm, readMode, settleLayout, supported } from './measure';
import { takeNote, writeNote, type NotedReading } from './reloadNote';
import { createSections, type Sections } from './sections';
import { createSilk, SILK_COLOURS, type Silk } from './silk';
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
  /**
   * How the browser came to this document (`reload`, `back_forward`, `navigate`...) and when its
   * loading ended, on the clock's own time (0 while it has not). Null where the browser does not
   * say. See `stillBeingPlaced`.
   */
  arrival(): { type: string; loadEnd: number } | null;
  clock: Clock;
  measure: typeof measureFilm;
  supported(): boolean;
  reducedMotion: MediaQueryList;
  /**
   * Whether the visitor came to the page with Back or Forward. Only then does the browser put
   * them at the height they left at; the page says so, because only the router knows.
   */
  back: boolean;
  /**
   * The visitor's system draws pages in its own high-contrast colours, or asks for more
   * contrast. The film plays; its two canvases, which are only decoration and darken, dim or
   * speckle what is round the words, are left out.
   */
  highContrast: MediaQueryList | null;
  /** What makes the background canvas, or makes none where the browser has no WebGL. */
  silk: typeof createSilk;
  /** What makes the dots canvas, or makes none. */
  dust: typeof createDust;
}

/** As the browser tells it: the document's own entry in its record of what was loaded. */
const browserArrival = (): { type: string; loadEnd: number } | null => {
  const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  return entry ? { type: entry.type, loadEnd: entry.loadEventEnd } : null;
};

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
interface Reading extends NotedReading {
  /** The element itself. Null for a part read from a note another page left (see reloadNote.ts). */
  el: Element | null;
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
 * The same after a reload, where the page is loaded afresh and its fonts with it. Seen in WebKit
 * on a slow machine: the browser put the page back before the fonts had arrived, and the fonts
 * then moved it 54px at 1440x860 and 104px at 390x800.
 */
const SAME_HEIGHT_RELOADED = 150;
/**
 * How long after the page has finished loading the browser is still waited for, in ms of frames.
 * Seen in Chromium and WebKit, at 1440x860 and 390x800: the page arrives at the height it was
 * left at as it finishes loading, in that same moment.
 */
const RELOAD_GRACE = 300;
/** How long the page must have stood at one height before the place is noted for a reload, in ms. */
const NOTE_AFTER = 400;
/**
 * A document the browser reloaded, or came back to from another site, is put at the height it was
 * left at just after it has finished loading. Measured in WebKit and Chromium at 1440x860, with
 * the fonts on time and 400ms late: in the load event the page was not there yet (at the top in
 * WebKit, part of the way in Chromium), and by the first frame after it the page was. The film
 * looks at such a page this many frames after the load event, one more than was seen to be
 * needed, and not before.
 */
const PLACED_AFTER_FRAMES = 2;
/** A page whose loading ended less than this long ago may not have been put back yet, in ms. */
const JUST_LOADED = 100;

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
  /**
   * Where the visitor was when the page this one replaced was hidden with the film showing (a
   * reload: see reloadNote.ts), while the browser has not yet put this page at the height that
   * one was left at.
   *
   * The browser does that as the page finishes loading, and the film can be started before then.
   * Seen until then, for a page left at 5020: in WebKit the page stood at the top; in Chromium
   * it stood at 1906, or already at 5020, and in that last case a visitor scrolled to their
   * place at once was put back at 5020 by the browser as loading ended. So nothing is done
   * before the page has loaded. From then the loop looks once a frame for the page standing at
   * that height, for a moment (`waited` counts it), and then the note is given up.
   */
  let awaited: { y: number; place: Place; waited: number } | null = null;
  /**
   * How long the film has stood at one height, in ms of frames. Once that is `NOTE_AFTER` the
   * place is noted for a reload, once for each rest. Seen in Chromium: a note written as the
   * page goes is not in the history entry after the reload (in WebKit it is), so the one written
   * here, while the visitor reads, is the one Chromium has.
   */
  let rested = 0;
  let restedAt = Number.NaN;
  /**
   * Where the page really is, as the loop read it for this frame. The loop reads the scroll
   * position once a frame and hands on only the trailing one: this is that same reading, so
   * that rest is judged without asking the browser a second time.
   */
  let readAt = Number.NaN;
  const loopClock: Clock = {
    now: () => clock.now(),
    raf: (cb) => clock.raf(cb),
    caf: (id) => clock.caf(id),
    scrollY: () => (readAt = clock.scrollY()),
  };
  /**
   * The film's first look at the page is waiting for the browser to put the page where it was
   * left (a reload, or Back to the site from another one: `stillBeingPlaced`).
   *
   * The film starts only under a visitor at the top, and the film's code can arrive before the
   * browser has moved the page. Seen in WebKit with the fonts 250ms late, on a reload from the
   * months: the page still stood at the top, the film switched on there, and the visitor was
   * left at the top of the film. Until the look, the page is the plain one it arrived as.
   */
  let held = false;
  /** The frame the held look is waiting for, if any, and whether it is waiting for the page to load. */
  let heldFrame = 0;
  let heldForLoad = false;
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
  /**
   * The film's two canvases, while there are any: the silk behind the page (silk.ts) and the dots
   * over the film (dust.ts). They are optional at every step: the film is whole on its still
   * gradient, and nothing a canvas does may cost the visitor the film.
   *
   * They are made as the film switches on and taken away with it. Three things take both away for
   * the rest of this stay on the page (canvasGate.ts): the browser made no silk when asked (or
   * the one it made threw), a context was lost, or thirty of the last 120 frames were late.
   * Lateness is counted from the browser's own frame times, not the loop's, which never says more
   * than 50ms, and afresh each time they are made: frames drawn without them say nothing about
   * them.
   *
   * The dots are asked for only where the silk was made. If they cannot be made, or throw, they
   * are given up by themselves and the silk stays.
   */
  const makeSilk = env.silk ?? createSilk;
  const makeDust = env.dust ?? createDust;
  const highContrast = env.highContrast !== undefined ? env.highContrast : typeof window.matchMedia === 'function' ? window.matchMedia(HIGH_CONTRAST) : null;
  let silk: Silk | null = null;
  let dust: Dust | null = null;
  let webgl = true;
  /** The dots may still be asked for. */
  let dots = true;
  let contextLost = false;
  let slowFrames = 0;
  const frames = createFrameWatch();
  /** When the last frame with a canvas in it was, as the browser gave it. */
  let frameAt = Number.NaN;
  /** How long the film has run, in ms of frames: the canvases move by this, so a tab left in the background comes back to them where they were. */
  let filmTime = 0;
  /** The size the stage is drawn at, and the pose the film was last drawn in: the dots are drawn from both. */
  let stageScale = 1;
  let posed: FilmPose | null = null;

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

  const canvasWanted = (): boolean => canvasAllowed({ film: on && !highContrast?.matches, webgl, slowFrames, contextLost });
  const dropDust = (): void => {
    const old = dust;
    dust = null;
    try {
      old?.stop();
    } catch {
      // Whatever could not be taken off is left: there is nothing else to try.
    }
  };
  const dropCanvases = (): void => {
    const old = silk;
    silk = null;
    try {
      old?.stop();
    } catch {
      // The same.
    }
    dropDust();
  };
  /** The silk failed, or could not be made: this browser's WebGL is not tried again here, and the film goes on. */
  const silkFailed = (error: unknown): void => {
    webgl = false;
    dropCanvases();
    tell(error);
  };
  /** The dots failed, or could not be made. They are not tried again here; the silk and the film go on. */
  const dustFailed = (error: unknown): void => {
    dots = false;
    dropDust();
    tell(error);
  };
  /** The browser took a context away: a graphics card that resets takes every one. */
  const lost = (): void => {
    contextLost = true;
    dropCanvases();
  };
  /** Gives the film its canvases, fits the ones it has to the screen, or takes them away. */
  const fitCanvases = (): void => {
    if (!canvasWanted()) {
      dropCanvases();
      return;
    }
    // The page's own colours, as the stylesheets declare them: none is typed again for a canvas.
    const css = getComputedStyle(root);
    try {
      if (silk) silk.resize();
      else {
        frames.reset();
        slowFrames = 0;
        frameAt = Number.NaN;
        const colours: Record<string, string> = {};
        for (const name of SILK_COLOURS) colours[name] = css.getPropertyValue(`--m-${name}`).trim();
        silk = makeSilk(root, colours, lost);
        if (!silk) webgl = false;
      }
    } catch (error) {
      silkFailed(error);
    }
    if (!silk || !dots) return;
    try {
      if (dust) {
        dust.resize();
        return;
      }
      const colours: Record<string, string> = {};
      for (const name of DUST_COLOURS) colours[name] = css.getPropertyValue(`--m-${name}`).trim();
      // Which colour a part of the bar has is said once, in home.css, on whatever carries the part.
      DUST_PARTS.forEach((name, part) => {
        const carrier = root.querySelector(`[data-part="${part}"]`);
        colours[name] = carrier ? getComputedStyle(carrier).getPropertyValue('--hf-part').trim() : '';
      });
      dust = makeDust(root, colours, lost);
      if (!dust) dots = false;
    } catch (error) {
      dustFailed(error);
    }
  };
  /**
   * One frame of the canvases: counted, and drawn unless that count has just ruled them out.
   * Under the ending's paper, where nothing of them can be seen, it is counted and not drawn.
   * Drawn after the film, from the pose the film has just been drawn in.
   */
  const drawCanvases = (frame: Frame): void => {
    if (!silk && !dust) return;
    if (!Number.isNaN(frameAt)) slowFrames = frames.add(frame.t - frameAt);
    frameAt = frame.t;
    if (!canvasWanted()) {
      dropCanvases();
      return;
    }
    try {
      if (sections?.covered()) return;
      silk?.frame(u, filmTime);
    } catch (error) {
      silkFailed(error);
      return;
    }
    if (!dust || !layout) return;
    try {
      const near = sections ? sections.ending() : Number.NEGATIVE_INFINITY;
      dust.frame(posed ?? filmPose(u, layout), layout, near, { u, t: filmTime, scale: stageScale });
    } catch (error) {
      dustFailed(error);
    }
  };

  const draw = (): void => {
    if (!on || !layout) return;
    const pose = filmPose(u, layout, layout.oneColumn ? undefined : lean);
    posed = pose;
    // A stage the film cannot draw on would sit pinned and still for five screens of scrolling.
    if (!film.draw(pose, layout)) throw new Error('home film: a part of the stage is missing');
    if (state && pose.step !== state.step) report({ ...state, step: pose.step });
  };

  const loop = createLoop(loopClock, (frame: Frame) => {
    if (!on && (kept || awaited)) {
      // A page loaded afresh: has the browser put it where the last one was left? (See `awaited`.)
      if (awaited) {
        try {
          arrived(frame.dt);
        } catch (error) {
          awaited = null;
          tell(error);
        }
      }
      // The film was taken away part-way. Has the visitor moved on since? (See `kept`.)
      if (kept && readSize() === size && Math.abs(clock.scrollY() - kept.y) > SAME_HEIGHT) kept = null;
      if (!kept && !awaited) loop.stop();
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
    filmTime += frame.dt;
    // Rest is judged from where the page really is: the film's own place trails it, and takes
    // most of a second to come to rest after a long jump.
    if (readAt !== restedAt) {
      restedAt = readAt;
      rested = 0;
    } else if (rested < NOTE_AFTER) {
      rested += frame.dt;
      if (rested >= NOTE_AFTER) noteForReload();
    }
    const ease = 1 - Math.exp(-frame.dt / LEAN_EASE);
    const leanX = Math.abs(pointer.x - lean.x) < 0.001 ? pointer.x : lean.x + (pointer.x - lean.x) * ease;
    const leanY = Math.abs(pointer.y - lean.y) < 0.001 ? pointer.y : lean.y + (pointer.y - lean.y) * ease;
    // A frame on which nothing moved draws nothing of the film.
    if (next !== drawnAt || leanX !== lean.x || leanY !== lean.y) {
      lean.x = leanX;
      lean.y = leanY;
      u = next;
      drawnAt = next;
      try {
        draw();
      } catch (error) {
        giveUp(error);
        return;
      }
    }
    // The canvases move by the clock as well, so they are drawn on a frame the film has nothing for.
    drawCanvases(frame);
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
    if (by.el && by.el.isConnected && root.contains(by.el)) return by.el;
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

  /**
   * Whether the browser has put a page loaded afresh at the height the last one was left at. If
   * it has, the visitor is scrolled to the place that was (see `awaited`).
   */
  const arrived = (dt: number): void => {
    // Nothing is done before the page has loaded: see `awaited`.
    if (!awaited || document.readyState !== 'complete') return;
    const y = clock.scrollY();
    // A page too short to be scrolled as far as it was left at is scrolled to its end.
    const most = document.documentElement.scrollHeight - window.innerHeight;
    const there = Math.abs(y - awaited.y) <= SAME_HEIGHT_RELOADED || (awaited.y > most && Math.abs(y - most) <= SAME_HEIGHT);
    // The note is not given up on the first time: should the browser put the page at that
    // height once more in the moment that follows, the visitor is put at their place once more.
    if (there) restore(awaited.place, true);
    awaited.waited += dt;
    if (awaited.waited > RELOAD_GRACE) awaited = null;
  };

  /**
   * Where the visitor is in the film or below it, for a page that will have to find the place
   * again: from the page's real height, which the film's own trails by a few frames. Null with
   * the page plain, or at its top, where there is nothing to come back to.
   */
  const leaving = (): { y: number; place: Exclude<Place, { at: 'above' }> } | null => {
    const y = clock.scrollY();
    if (!on || !(screen > 0) || !(y > filmTop)) return null;
    const at = (y - filmTop) / screen;
    return { y, place: at > FILM.end ? { at: 'below', past: y - (filmTop + (FILM.end + 1) * screen), by: reading() } : { at: 'film', u: at, step: stepAt(at) } };
  };
  /**
   * The page is being hidden: it may be loaded afresh before it is seen again (a reload, or a
   * phone's browser dropping a tab that is not on the screen). The place is noted for the page
   * that loads then (reloadNote.ts), and an older note is taken out where there is none to
   * write: a plain page reloaded comes back where it was by itself.
   */
  const noteForReload = (): void => {
    if (!alive) return;
    try {
      const now = leaving();
      if (!now) {
        writeNote(null);
        return;
      }
      const { place } = now;
      if (place.at === 'film') {
        writeNote({ y: now.y, place });
        return;
      }
      const by = place.by;
      writeNote({ y: now.y, place: { at: 'below', past: place.past, by: by ? { id: by.id, n: by.n, tag: by.tag, top: by.top, height: by.height, head: by.head } : null } });
    } catch {
      // No note, and the page is plain when it loads again: the film costs nothing else.
    }
  };
  const hidden = (): void => {
    if (document.visibilityState === 'hidden') noteForReload();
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
    awaited = null;
    loop.stop();
    try {
      sections?.stop();
    } catch {
      // Whatever could not be taken off is left: there is nothing else to try.
    }
    sections = null;
    dropCanvases();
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
    // While the browser has still to put the page where it was left (see `held`), only the
    // visitor's own press of the motion switch is answered. A late font or a change of size
    // would find the page at the top, as the first look would, and start the film there.
    if (held && asked !== 'visitor') return;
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
    // How far the page is scrolled, read before measuring changes anything (see below).
    const before = clock.scrollY();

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
      // Where the visitor was, not where measuring may have left the page (see `before` below).
      scrollY: before,
      // A film that is already showing is not taken away because the visitor has scrolled.
      trigger: wasOn ? 'resize' : asked,
      supported: can,
      smallTouchScreen: false,
    });

    on = decision.film && measured.layout !== null && mode !== null;
    layout = on ? measured.layout : null;
    stageScale = on ? measured.scale : 1;
    posed = null;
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
    // A page that was plain and stays plain is the page it was, so the visitor is where they
    // were. Measuring had the film's layout on for a moment all the same, and a browser that
    // holds on to what is on the screen while a page changes (scroll anchoring) can end somewhere
    // else for it. Seen in Chromium at 390x800 for a visitor sent to /#faq: as the film measured,
    // 7541 became 5807, the section before the one they came for. Nothing above set them right:
    // `restore` is for a page that changed.
    if (!on && !wasOn && !still && Math.abs(clock.scrollY() - before) >= 1) window.scrollTo({ top: before, behavior: 'instant' });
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
    // With the film on, the page is the one the visitor left: the browser's height is the place.
    if (on) awaited = null;
    // And a plain page reloaded comes back where it was by itself: a note from when the film was
    // showing would be about another page.
    else writeNote(null);
    rested = 0;
    // The canvases stand fixed on the screen and take no room in the page, so they come and go
    // after the visitor is at their place.
    fitCanvases();

    loop.stop();
    drawnAt = Number.NaN;
    // While a place is kept the loop only watches for the visitor moving on, and while the
    // browser is waited for, for the page arriving where it was left.
    if (kept || awaited) loop.start();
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
  // High contrast switched on or off part-way: only the canvases go or come, the film stays.
  const contrastChanged = (): void => {
    if (alive) fitCanvases();
  };
  highContrast?.addEventListener('change', contrastChanged);
  window.addEventListener('pagehide', noteForReload);
  document.addEventListener('visibilitychange', hidden);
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
      if (heldForLoad) window.removeEventListener('load', loaded);
      heldForLoad = false;
      if (heldFrame) clock.caf(heldFrame);
      heldFrame = 0;
      held = false;
      watchTop(false);
      sizeWatch?.disconnect();
      window.removeEventListener('resize', changed);
      window.removeEventListener('beforeprint', toPaper);
      window.removeEventListener('afterprint', fromPaper);
      reducedMotion.removeEventListener('change', again);
      highContrast?.removeEventListener('change', contrastChanged);
      window.removeEventListener('pagehide', noteForReload);
      document.removeEventListener('visibilitychange', hidden);
      unchoose();
      if (leans) window.removeEventListener('pointermove', moved);
      // No scrolling here: the page is being left, and where the next one opens is not the
      // film's to say. Where the visitor was is noted, for when they come back (see `left`).
      // The page ends the film before the app scrolls for the next page (HomeFilm.tsx), so the
      // height is still the visitor's.
      left = leaving();
      awaited = null;
      on = false;
      layout = null;
      sections?.stop();
      sections = null;
      dropCanvases();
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
  // And so is the note a page before this one left in the history entry (a reload).
  const noted = takeNote();
  /** The film's first look at the page, and the visitor put back at a place that was noted. */
  const firstLook = (): void => {
    evaluate('auto');
    // A link can land at that same height by chance (the last section of the page, say).
    if (before && !on && env.back === true) {
      const y = clock.scrollY();
      // A page too short to be scrolled as far as it was left at is scrolled to its end.
      const most = document.documentElement.scrollHeight - window.innerHeight;
      const sameHeight = Math.abs(y - before.y) <= SAME_HEIGHT || (before.y > most && Math.abs(y - most) <= SAME_HEIGHT);
      if (sameHeight) restore(before.place, true);
    } else if (!before && noted && !on && env.back === true) {
      // What the film itself remembers comes first: it is from this visit to this page.
      const place: Place = noted.place.at === 'below' ? { at: 'below', past: noted.place.past, by: noted.place.by ? { ...noted.place.by, el: null } : null } : noted.place;
      awaited = { y: noted.y, place, waited: 0 };
      try {
        arrived(0);
      } catch (error) {
        awaited = null;
        tell(error);
      }
      if (awaited) loop.start();
    }
  };
  /** The held look, `left` frames from now. */
  function lookAfter(left: number): void {
    heldFrame = clock.raf(() => {
      heldFrame = 0;
      if (!alive) return;
      if (left > 1) {
        lookAfter(left - 1);
        return;
      }
      held = false;
      firstLook();
    });
  }
  function loaded(): void {
    if (!heldForLoad) return;
    heldForLoad = false;
    window.removeEventListener('load', loaded);
    if (alive && held) lookAfter(PLACED_AFTER_FRAMES);
  }
  if (stillBeingPlaced(env.arrival ?? browserArrival, clock.now())) {
    held = true;
    if (document.readyState === 'complete') {
      lookAfter(PLACED_AFTER_FRAMES);
    } else {
      heldForLoad = true;
      window.addEventListener('load', loaded);
    }
  } else {
    firstLook();
  }
  return motion;
}

/**
 * Whether the browser may yet move this page to the height the last one was left at: it does
 * that for a document it reloaded or came back to, as the document finishes loading. A page of
 * the app the visitor came back to later, in a document that loaded long ago, is not waited for.
 * A browser that does not say how it came here is taken to be on an ordinary visit.
 */
function stillBeingPlaced(arrival: MotionEnv['arrival'], now: number): boolean {
  try {
    const how = arrival();
    if (!how || (how.type !== 'reload' && how.type !== 'back_forward')) return false;
    return document.readyState !== 'complete' || !(how.loadEnd > 0) || now - how.loadEnd < JUST_LOADED;
  } catch {
    return false;
  }
}

function stepAt(u: number): Step {
  let step: Step = 0;
  if (u >= FILM.railFrom[1] - 0.01) step = 1;
  if (u >= FILM.railFrom[2] - 0.01) step = 2;
  if (u >= FILM.railFrom[3] - 0.01) step = 3;
  return step;
}
