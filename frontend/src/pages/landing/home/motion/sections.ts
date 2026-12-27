import type { Frame } from './loop';
import { createMarks } from './marks';
import type { LayoutMode } from './mode';
import { ENDING_LIGHT } from './timeline';

/**
 * What moves in the sections after the film, while the film is on: the two rows of category
 * names, the section headings, the "never" lines, the plan cards and the price.
 *
 * Each has a plain state, which is the page as React drew it and the stylesheet styles it with no
 * film: the names stand still and wrap, the headings are simply there, the lines are struck, the
 * cards are in place, and the price changes at once. Everything written here is taken off again
 * by `stop`.
 *
 * React draws every element and every word. Nothing here makes an element or writes a sentence.
 * The one text it changes is the price, a number whose final value React has already drawn: it
 * writes the whole numbers on the way there, and ends on React's own text.
 *
 * It listens for no scrolling. `frame` is called by the film's loop once a frame, and reads where
 * a few elements are on the screen.
 */

/** How long the price takes to count from one cycle's to the other's, in ms. */
export const COUNT_MS = 700;
/** How long after the word before it each word of a heading starts to rise, in ms. */
const WORD_GAP_MS = 55;
/** The rows of names: px moved per px scrolled and per second, and the second row's share. */
const DRIFT = { perPx: 0.45, perSecond: 24, second: 0.8 };
/** A "never" line starts this far to the left of its place, in hundredths of the screen's width. */
const SLIDE_VW = 12;
/** How strongly a word of the reason is drawn before it is lit: faint, and still readable. */
const FAINT = 0.28;
/** The most a plan card turns towards the pointer, in degrees: side to side, and up and down. */
const LEAN = { across: 7, up: 6 };

const clamp = (x: number): number => Math.min(1, Math.max(0, x));
/** 0.56 and 1 - 0.44 are not the same number to a computer. This makes them so. */
const tidy = (x: number): number => Math.round(x * 1e9) / 1e9;
const part = (x: number, from: number, to: number): number => clamp((x - from) / (to - from));
const smooth = (x: number): number => x * x * (3 - 2 * x);
const easeOut = (x: number): number => 1 - (1 - x) ** 4;
const rounded = (x: number, places: number): number => Math.round(x * 10 ** places) / 10 ** places;

/**
 * How far along a row of names is drawn, in px: never past its own start, never a whole set of
 * names (`rowWidth`) before it. The row holds its names twice, so within that range the screen is
 * always covered, and one `rowWidth` on the picture is the same again.
 *
 * The first row runs left as the page scrolls down and as time passes, the second right.
 */
export function driftOffset(scrollY: number, time: number, rowWidth: number, row: 0 | 1): number {
  if (!(rowWidth > 0) || !Number.isFinite(rowWidth) || !Number.isFinite(scrollY) || !Number.isFinite(time)) return 0;
  const moved = (scrollY * DRIFT.perPx + time * DRIFT.perSecond) * (row === 0 ? 1 : DRIFT.second);
  let along = (Math.round(moved * 1e6) / 1e6) % rowWidth;
  if (along < 0) along += rowWidth;
  if (row === 1) return along - rowWidth;
  return along === 0 ? 0 : -along;
}

/**
 * A "never" line whose top is `top` px down a screen `screenH` tall: how far it has slid into
 * place and how much of its strike is drawn, each 0 to 1. Nothing while it is below the screen;
 * in place by 35% of the way up it; struck through between 28% and 56%.
 */
export function neverReveal(top: number, screenH: number): { slide: number; fill: number } {
  if (!(screenH > 0) || !Number.isFinite(screenH) || !Number.isFinite(top)) return { slide: 1, fill: 1 };
  const up = tidy(1 - top / screenH);
  return { slide: easeOut(part(up, -0.05, 0.35)), fill: smooth(part(up, 0.28, 0.56)) };
}

/**
 * How strongly word `index` of the `count` words of the reason is drawn, when the paragraph's top
 * is `top` px down the screen: faint (`FAINT`, still readable) until the paragraph is 15% of the
 * way up, then lit word by word in reading order, every one fully lit by 72%.
 */
export function reasonReveal(top: number, screenH: number, index: number, count: number): number {
  if (!(screenH > 0) || !Number.isFinite(screenH) || !Number.isFinite(top)) return 1;
  if (!(count > 0) || !Number.isFinite(count) || !Number.isFinite(index)) return 1;
  const along = part(tidy(1 - top / screenH), 0.15, 0.72) * (count + 1);
  return tidy(FAINT + (1 - FAINT) * part(along, index, index + 2));
}

/**
 * How far in a plan card is, 0 to 1, when the cards' top is `top` px down the screen. The first
 * starts as the cards reach the screen and is in half-way up it; each later one (`index`) a tenth
 * of a screen after the one before.
 */
export function planEnter(top: number, screenH: number, index: number): number {
  if (!(screenH > 0) || !Number.isFinite(screenH) || !Number.isFinite(top) || !Number.isFinite(index)) return 1;
  const up = tidy(1 - top / screenH);
  const later = Math.max(0, index) * 0.1;
  return easeOut(part(up, tidy(0.04 + later), tidy(0.5 + later)));
}

/** A tile of the features block is seen once its top is this far up from the foot of the screen. */
const TILE_SEEN = 0.08;
/** The budget bars fill once their own top is this far up from the foot of the screen. */
const BARS_SEEN = 0.12;
/** No tile waits for more than this many of its row before it comes up. */
const TILE_TURNS = 2;

/**
 * Whether a tile of the features block whose top is `top` px down the screen has been seen: it is
 * on the screen by more than a sliver, or has gone by above it. A tile is held out of sight only
 * on a "no" from here, so a place that cannot be told is a "yes".
 */
export function tileSeen(top: number, screenH: number): boolean {
  if (!(screenH > 0) || !Number.isFinite(screenH) || !Number.isFinite(top)) return true;
  return top < screenH * (1 - TILE_SEEN);
}

/** The months lie flat as a grid rather than be drawn smaller than this share of full size. */
const MONTHS_SMALLEST = 0.84;
/** The ending stays a plain section rather than have its words drawn smaller than this. */
const ENDING_SMALLEST = 0.7;
/** How far the paper's circle reaches when whole, as a share of the screen's corner-to-corner. */
const FLOOD_REACH = 0.62;
/** What the Ask Fyn phone leaves of the screen's height: the header and its air, and air below. */
const PHONE_CLEAR = 112;
/** How far down the screen a question has to come to be asked, as a share of its height. */
const ASK_LINE = 0.5;
/** The first question is asked sooner: once its top is this far down the screen or higher. */
const FIRST_LINE = 0.72;
/**
 * In the one-column chat a question is said when its top is this far down the screen or higher:
 * low enough that it comes in as the visitor reaches it, high enough that its coming in is seen.
 */
const SAY_LINE = 0.86;
/** What the Ask Fyn phone leaves of an upright screen's height: the header, and air above and below. */
const CHAT_CLEAR = 96;
/**
 * The phone that stays on an upright screen is scrolled past on a track. Each question after the
 * first has one share of the track, and the last has this much of a share more to be read in.
 */
const CHAT_HOLD = 0.5;
/** What stands between one answer in the phone and the next question, in px. */
const PAIR_GAP = 16;
/** The newest answer's figure: how long it waits for its bubble to come in, then how long it counts, in ms. */
const SAID = { wait: 420, count: 900 };
/** The most the phone turns towards a mouse, in degrees: side to side, and up and down. */
const LOOK = { across: 8, up: 5 };
/** How much of the way to the mouse the phone's look goes in one frame at 60 a second. */
const LOOK_EASE = 0.07;

/**
 * How the Ask Fyn phone stands for `p`, the way through its section (0 as the section's top comes
 * on to the foot of the screen, 1 as its foot leaves the top). It comes up from 90px below, turned
 * well away, and faces the visitor by 0.3; it rests a little turned; from 0.8 it turns away again.
 * `lookX` and `lookY` are where a mouse is, from -1 to 1 across and down the screen: the phone
 * leans a little towards it. `y` is in px, the turns in degrees.
 */
export function phonePose(p: number, lookX = 0, lookY = 0): { y: number; ry: number; rx: number; rz: number } {
  const at = Number.isFinite(p) ? clamp(p) : 0.5;
  const towards = (look: number): number => (Number.isFinite(look) ? Math.min(1, Math.max(-1, look)) : 0);
  const away = 1 - smooth(part(at, 0.05, 0.3));
  const leaving = smooth(part(at, 0.8, 1));
  return {
    y: rounded(90 * away, 2),
    ry: rounded(-12 + 62 * away - 36 * leaving + LOOK.across * towards(lookX), 3),
    rx: rounded(4 + 18 * away - LOOK.up * towards(lookY), 3),
    rz: rounded(1.5 - 10.5 * away, 3),
  };
}

/**
 * The pinned months, `p` (0 to 1) of the way through their pin: how far the row of cards has slid
 * (`x`, in px, from 0 to minus `pan`), and how far each card's category is filled in (`flip`, 0 to
 * 1). The cards stand still while the first category is filled in and while the last is; card `j`
 * is half-way filled at `p = 0.1 + j * 0.15`.
 */
export function monthsPose(p: number, pan: number, cards: number): { x: number; flip: number[] } {
  const at = Number.isFinite(p) ? clamp(p) : 1;
  const far = Number.isFinite(pan) && pan > 0 ? pan : 0;
  const count = Number.isFinite(cards) && cards > 0 ? Math.floor(cards) : 0;
  const x = -far * part(at, 0.14, 0.86);
  return {
    x: x === 0 ? 0 : tidy(x),
    flip: Array.from({ length: count }, (_, j) => part(at, tidy(0.04 + j * 0.15), tidy(0.16 + j * 0.15))),
  };
}

/**
 * The pinned ending, `p` (0 to 1) of the way through its pin: how far the paper's circle has
 * opened (`circle`, 0 to 1, over the middle three fifths of the pin) and the size its words are
 * drawn at (`scale`, from 0.7 to 1 with the circle).
 */
export function endingPose(p: number): { circle: number; scale: number } {
  const circle = Number.isFinite(p) ? smooth(part(clamp(p), 0.2, 0.8)) : 1;
  return { circle, scale: tidy(0.7 + 0.3 * circle) };
}

const px = (value: string): number => Number.parseFloat(value) || 0;

/** The whole number shown `t` of the way (0 to 1) through a count from `from` to `to`. */
export function countTo(from: number, to: number, t: number): number {
  if (Number.isNaN(t)) return to;
  return Math.round(from + (to - from) * easeOut(clamp(t)));
}

/** 1999 as 1,999 and 123456 as 1,23,456: the way prices are grouped here. */
const grouped = (n: number): string => {
  const digits = String(n);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${digits.slice(-3)}`;
};
const priceText = (lead: string, value: number): string => `${lead}${grouped(value)}`;
/**
 * A price as a number, when it is one this code can write back exactly as React wrote it: a sign
 * and a whole number. Anything else is left to React.
 */
const readPrice = (text: string): { lead: string; value: number } | null => {
  const found = /^(\D*)(\d[\d,]*)$/.exec(text);
  if (!found) return null;
  const value = Number(found[2].replace(/,/g, ''));
  return Number.isSafeInteger(value) && priceText(found[1], value) === text ? { lead: found[1], value } : null;
};

interface Price {
  /** The element the price was last seen in. */
  el: Element;
  /** The text on the page now, and the text React last wrote. They differ only during a count. */
  shown: string;
  react: string;
  count: { from: number; to: number; lead: string; t0: number | null } | null;
}

export interface Sections {
  /** One frame of the film's loop. */
  frame(f: Frame): void;
  /**
   * Whether, as of the last frame, the ending's paper is whole and fills the screen: nothing
   * behind the page can be seen then, so the background canvas is not drawn.
   */
  covered(): boolean;
  /**
   * How near the pinned ending is, as of the last frame. Below 0, its top edge is that many
   * heights of its paper under the top of the screen; from 0 to 1, it is that far through its pin.
   * Negative infinity where the ending is not pinned, or not yet known. The dots close into their
   * rupee sign by this (dust.ts).
   */
  ending(): number;
  /** The screen or the words changed size. `mode` is the new layout, when that changed too. */
  resize(mode?: LayoutMode): void;
  /** Ends it, and leaves these sections exactly as React drew them. */
  stop(): void;
}

export function createSections(root: HTMLElement, mode: LayoutMode, env: { leans?: boolean } = {}): Sections {
  const marks = createMarks();
  const doc = root.ownerDocument;
  const view = doc.defaultView ?? window;
  let alive = true;
  let oneColumn = mode.sectionsOneColumn;

  const band = root.querySelector<HTMLElement>('#categories');
  const rows = [...root.querySelectorAll<HTMLElement>('[data-drift]')];
  const lines = [...root.querySelectorAll<HTMLElement>('[data-never]')].map((line) => ({ line, words: line.querySelector<HTMLElement>('span') }));
  const reason = root.querySelector<HTMLElement>('.hf-why');
  const said = reason ? [...reason.querySelectorAll<HTMLElement>(':scope > span')] : [];
  const plans = root.querySelector<HTMLElement>('.hf-plans');
  const cards = plans ? [...plans.querySelectorAll<HTMLElement>('.hf-plan')] : [];

  /** One set of names in each row, in px: 0 for a row that is not run. */
  let widths: number[] = [];
  /** The rows that have been moved. */
  const running = new Set<HTMLElement>();
  /** In one column, how far below the first card each card starts, in px. */
  let drops: number[] = [];

  // ---- The block of features. A tile that is below the screen when the film starts is held out
  // of sight (data-in="wait") and comes up once (data-in="go"), when it reaches the screen itself:
  // the tiles of one row one after another (--hf-turn). The bars under Budgets are held empty the
  // same way and fill once. A tile already on the screen, or above it, is never touched, so
  // nothing a visitor is looking at is taken away.
  const moreGrid = root.querySelector<HTMLElement>('.hf-more-grid');
  const tiles = moreGrid ? [...moreGrid.querySelectorAll<HTMLElement>('.hf-more-tile')] : [];
  const bars = moreGrid?.querySelector<HTMLElement>('.hf-more-bars') ?? null;
  /** For each tile, how far below the grid's top it stands, in px. */
  let downs: number[] = [];
  /** The tiles still held out of sight. */
  const tilesHeld = new Set<HTMLElement>();
  let barsHeld = false;
  let tilesSet = false;

  const measureTiles = (): void => {
    if (!moreGrid || tiles.length === 0) return;
    const tall = view.innerHeight;
    const inRow = new Map<number, number>();
    // Where a tile stands in the layout, which the way it is drawn while it waits leaves alone.
    downs = tiles.map((tile) => (tile.offsetParent === moreGrid ? tile.offsetTop : tile.offsetTop - moreGrid.offsetTop));
    const turns = downs.map((down) => {
      const turn = inRow.get(down) ?? 0;
      inRow.set(down, turn + 1);
      return Math.min(TILE_TURNS, turn);
    });
    if (!tilesSet) {
      tilesSet = true;
      // Held only if no part of it is on the screen: its top is at the foot of the screen or lower.
      const under = (at: number): boolean => tall > 0 && Number.isFinite(at) && at >= tall;
      const top = moreGrid.getBoundingClientRect().top;
      tiles.forEach((tile, i) => {
        if (!under(top + downs[i])) return;
        tilesHeld.add(tile);
        marks.attr(tile, 'data-in', 'wait');
      });
      if (bars && under(bars.getBoundingClientRect().top)) {
        barsHeld = true;
        marks.attr(bars, 'data-fill', 'wait');
      }
    }
    // A tile's turn in its row changes with the number of columns, until it has come up.
    tiles.forEach((tile, i) => {
      if (tilesHeld.has(tile)) marks.style(tile, '--hf-turn', String(turns[i]));
    });
  };

  const moveTiles = (tall: number): void => {
    if (!moreGrid || (tilesHeld.size === 0 && !barsHeld)) return;
    const top = moreGrid.getBoundingClientRect().top;
    if (!(top < tall * 1.1)) return;
    const barsTop = barsHeld && bars ? bars.getBoundingClientRect().top : Number.NaN;
    tiles.forEach((tile, i) => {
      if (!tilesHeld.has(tile) || !tileSeen(top + downs[i], tall)) return;
      tilesHeld.delete(tile);
      marks.attr(tile, 'data-in', 'go');
    });
    if (barsHeld && bars && barsTop < tall * (1 - BARS_SEEN)) {
      barsHeld = false;
      marks.attr(bars, 'data-fill', 'go');
    }
  };

  // ---- The months. Pinned where the heading and the cards fit on one screen, the cards in a row
  // that slides as the pin goes by. Where they do not fit, the part is left as the plain page has
  // it: a grid, every category filled in.
  const remembers = root.querySelector<HTMLElement>('#features');
  const pin = remembers?.querySelector<HTMLElement>('.hf-pin') ?? null;
  const monthsHead = pin?.querySelector<HTMLElement>(':scope > .hf-wrap') ?? null;
  const track = pin?.querySelector<HTMLElement>('[data-months]') ?? null;
  const months = track ? [...track.querySelectorAll<HTMLElement>('[data-month]')] : [];
  // The page draws Skip only once it has been told the film is on, which is after this starts:
  // the button is looked for when it is wanted, and again if React has drawn another.
  let monthsSkip: HTMLElement | null = null;
  const skipOfMonths = (): HTMLElement | null => {
    if (!monthsSkip?.isConnected) monthsSkip = pin?.querySelector<HTMLElement>('.hf-skip-part') ?? null;
    return monthsSkip;
  };
  /** How far the row of cards slides, in px. Null while the months lie flat. */
  let pan: number | null = null;

  const fitMonths = (): void => {
    pan = null;
    if (!remembers || !pin || !monthsHead || !track || months.length === 0) return;
    // Measured as pinned: the stylesheet lays the part out for the pin, and the sizes are read.
    marks.attr(remembers, 'data-pinned', '');
    marks.attr(remembers, 'data-fit', null);
    const room = (): number => {
      const css = view.getComputedStyle(pin);
      return (pin.clientHeight - px(css.paddingTop) - px(css.paddingBottom) - monthsHead.offsetHeight - px(css.rowGap)) / track.offsetHeight;
    };
    // Too tall for the screen: each card gives up a line, then the sentence under the heading
    // steps aside, and only then are the cards drawn smaller.
    let k = room();
    for (const tier of ['1', '2']) {
      if (k >= 1) break;
      marks.attr(remembers, 'data-fit', tier);
      k = room();
    }
    if (!Number.isFinite(k) || k < MONTHS_SMALLEST) {
      marks.forget(remembers);
      marks.forget(track);
      for (const card of months) marks.forget(card);
      if (monthsSkip) marks.forget(monthsSkip);
      return;
    }
    k = Math.min(1, k);
    marks.style(track, '--hf-months-k', String(rounded(k, 4)));
    marks.style(track, '--hf-months-h', `${rounded(track.offsetHeight, 1)}px`);
    pan = Math.max(0, track.scrollWidth * k - pin.clientWidth);
  };

  const moveMonths = (tall: number): void => {
    if (pan === null || !remembers || !track) return;
    const box = remembers.getBoundingClientRect();
    // Skip is for the pin. Once the pin has let go there is nothing left to skip, and a link to
    // the next section stops with the pin's last strip, where Skip stands, under the header.
    // Marked above the screen as well, so that the keyboard does not find it there.
    const skip = skipOfMonths();
    if (skip) marks.attr(skip, 'data-away', box.bottom < tall - 1 ? '' : null);
    if (!(box.top < tall && box.bottom > 0)) return;
    const travel = box.height - tall;
    const pose = monthsPose(travel > 0 ? -box.top / travel : 1, pan, months.length);
    marks.style(track, '--hf-months-x', `${rounded(pose.x, 1)}px`);
    marks.style(track, '--hf-months-in', String(rounded(easeOut(part(tidy(1 - box.top / tall), 0.15, 0.95)), 3)));
    months.forEach((card, j) => {
      marks.style(card, '--hf-flip', String(rounded(pose.flip[j], 3)));
      marks.attr(card, 'data-off', pose.flip[j] < 0.5 ? '' : null);
    });
  };

  // ---- The ending. Pinned where its words fit on one screen: the paper opens from a circle over
  // the dark page. Where they do not fit, it is the plain page's paper-coloured section.
  const final = root.querySelector<HTMLElement>('#final');
  const flood = final?.querySelector<HTMLElement>('[data-flood]') ?? null;
  const lastWords = flood?.querySelector<HTMLElement>(':scope > .hf-wrap') ?? null;
  const lastHeading = flood?.querySelector<HTMLElement>('h2[data-split="late"]') ?? null;
  /** How far the circle reaches when whole, in px. Null while the ending is not pinned. */
  let reach: number | null = null;
  /** How tall the pinned paper is, in px: the screen, or less on a phone whose address bar has gone. */
  let paperTall = 0;
  /** The paper is whole and fills the screen, as of the last frame: see `covered`. */
  let papered = false;
  /** How near the ending is, as of the last frame: see `ending`. */
  let near = Number.NEGATIVE_INFINITY;
  /** The last heading is held down, under the paper. */
  let lastHeld = false;
  const letLastGo = (): void => {
    if (!lastHeld || !lastHeading) return;
    lastHeld = false;
    marks.attr(lastHeading, 'data-rise', 'go');
  };

  /** The ending has been measured once: its heading is held, or it never will be. */
  let endingSeen = false;

  const fitEnding = (): void => {
    reach = null;
    papered = false;
    near = Number.NEGATIVE_INFINITY;
    if (!final || !flood || !lastWords) return;
    const first = !endingSeen;
    endingSeen = true;
    marks.attr(final, 'data-pinned', '');
    // The heading is held before the words are measured: WebKit lays a held heading out taller
    // than one that is not, and what is measured has to be what will be shown. Held only if it is
    // still below the screen, and only this once.
    const words = lastHeading ? [...lastHeading.querySelectorAll<HTMLElement>('.hf-w > span')] : [];
    if (first && lastHeading && lastHeading.getBoundingClientRect().top >= view.innerHeight) {
      words.forEach((word, n) => marks.style(word, 'transition-delay', `${n * WORD_GAP_MS}ms`));
      marks.attr(lastHeading, 'data-rise', 'wait');
      lastHeld = true;
    }
    const css = view.getComputedStyle(flood);
    const k = (flood.clientHeight - px(css.paddingTop) - px(css.paddingBottom)) / lastWords.offsetHeight;
    if (!Number.isFinite(k) || k < ENDING_SMALLEST) {
      marks.forget(final);
      marks.forget(flood);
      marks.forget(lastWords);
      if (first && lastHeld && lastHeading) {
        // Never pinned: the heading is the plain page's, as if it had not been touched.
        lastHeld = false;
        marks.forget(lastHeading);
        for (const word of words) marks.forget(word);
      }
      // A heading held under paper that is no longer there would never be seen.
      else letLastGo();
      return;
    }
    marks.style(lastWords, '--hf-end-fit', String(rounded(Math.min(1, k), 4)));
    reach = Math.hypot(flood.clientWidth, flood.clientHeight) * FLOOD_REACH;
    paperTall = flood.clientHeight;
  };

  const moveEnding = (tall: number): void => {
    papered = false;
    near = Number.NEGATIVE_INFINITY;
    if (reach === null || !final || !flood || !lastWords) return;
    const box = final.getBoundingClientRect();
    const travel = box.height - tall;
    // The way to it is in heights of the paper, which is what will stand at the top of the screen.
    near = (box.top > 0 ? -box.top / paperTall : travel > 0 ? Math.min(1, -box.top / travel) : 1) + 0;
    if (!(box.top < tall * 1.2 && box.bottom > 0)) return;
    const pose = endingPose(travel > 0 ? -box.top / travel : 1);
    // The paper stands at the top of the screen for as long as its section reaches the foot of it.
    papered = pose.circle >= 1 && paperTall >= tall && box.top <= 0 && box.bottom >= tall;
    marks.style(flood, '--hf-flood-clip', pose.circle >= 1 ? 'none' : `circle(${rounded(pose.circle * reach, 1)}px at ${ENDING_LIGHT.x}% ${ENDING_LIGHT.y}%)`);
    marks.style(lastWords, '--hf-end-k', String(rounded(pose.scale, 4)));
    if (pose.circle > 0.2) letLastGo();
  };

  // ---- The Ask Fyn phone. Where the questions stand beside it and it fits on the screen, the
  // stylesheet shows the same questions and answers as a chat in a phone. The newest is the
  // question marked data-turn; those before it (data-old) stay above it, each moved up by what was
  // said after it (--hf-up). Scrolling asks them in turn until the visitor presses one; from then
  // on only presses change it. A question asked going forward arrives (data-new) and its figure
  // counts up. The phone stands beside the section's heading (data-beside on the section's words,
  // --hf-lift) and turns as the section passes (--hf-pose).
  // In one column there is no room beside a phone, so the questions go inside it (data-chat): the
  // whole conversation, each question and its answer coming in as they come up the screen
  // (data-said), and staying. A wide screen too short for the phone keeps the plain page's list.
  // Where that phone can be no taller than the screen and still hold each question with its answer
  // (data-fit), it is: it stays on the screen while its track is scrolled, and each share of the
  // track asks the next question, the earlier ones going up out of its screen as beside the wide
  // phone. A press there asks nothing: the questions not yet asked can only be reached by scrolling.
  const asking = root.querySelector<HTMLElement>('#ask-fyn .hf-questions');
  const handset = asking?.querySelector<HTMLElement>('.hf-phone') ?? null;
  const questions = asking ? [...asking.querySelectorAll<HTMLElement>('.hf-question')] : [];
  const askers = questions.map((question) => question.querySelector<HTMLElement>('button'));
  const replies = questions.map((question) => question.querySelector<HTMLElement>('[data-answer]'));
  /** The question React has marked as pressed, or -1. */
  const askedNow = (): number => questions.findIndex((question) => question.hasAttribute('data-asked'));
  /** The questions are shown beside a phone. */
  let phone = false;
  /** The question whose answer is the newest in the phone; -1 while none has been asked. */
  let shown = askedNow();
  /** The visitor has pressed a question: scrolling asks nothing from now on. */
  let pressed = askedNow() >= 0;
  const askSection = root.querySelector<HTMLElement>('#ask-fyn');
  const askWords = asking?.closest<HTMLElement>('.hf-wrap') ?? null;
  /** How tall each question is with its answer inside the phone, in px. */
  let pairs = questions.map(() => 0);

  /** The figure that is counting up, and what it is counting to. */
  let counting: { i: number; el: HTMLElement; lead: string; value: number; tail: string; real: string; t0: number | null } | null = null;
  const endCount = (): void => {
    if (!counting) return;
    marks.text(counting.el, counting.real);
    marks.attr(counting.el, 'aria-hidden', null);
    counting = null;
  };
  const beginCount = (i: number): void => {
    endCount();
    const el = replies[i]?.querySelector<HTMLElement>('b');
    const real = el?.textContent ?? '';
    // A figure as the page writes it: a sign, the rupees, and perhaps a word after.
    const found = /^(\D*)(\d[\d,]*)(\D*)$/.exec(real);
    if (!el || !found || el.childElementCount > 0) return;
    const value = Number(found[2].replace(/,/g, ''));
    if (!Number.isSafeInteger(value) || value === 0 || `${found[1]}${grouped(value)}${found[3]}` !== real) return;
    counting = { i, el, lead: found[1], value, tail: found[3], real, t0: null };
    marks.text(el, `${found[1]}0${found[3]}`);
    // A number part-way through a count is not read out.
    marks.attr(el, 'aria-hidden', 'true');
  };
  const countAnswer = (t: number): void => {
    if (!counting) return;
    counting.t0 ??= t + SAID.wait;
    const through = (t - counting.t0) / SAID.count;
    if (!(through < 1)) {
      endCount();
      return;
    }
    marks.text(counting.el, `${counting.lead}${grouped(countTo(0, counting.value, through))}${counting.tail}`);
  };

  /** The one-column phone fits on the screen, and stays on it. */
  let fitted = false;
  /** The newest question in the phone that stays; -1 while none has been asked. */
  let newest = -1;
  /** The question of that phone that has the keyboard, or -1. */
  let held = -1;

  /** Marks question `i` as the newest. `arrived`: it was asked going forward, so it comes in. */
  const turnTo = (i: number, arrived = false): void => {
    let above = 0;
    const up = questions.map(() => 0);
    for (let n = i - 1; n >= 0; n--) {
      above += pairs[n + 1] + PAIR_GAP;
      up[n] = above;
    }
    questions.forEach((question, n) => {
      marks.attr(question, 'data-turn', n === i ? '' : null);
      marks.attr(question, 'data-old', n < i ? '' : null);
      marks.attr(question, 'data-new', arrived && n === i ? '' : null);
      // Beside the questions only the answer is in the phone. In one column the question is too.
      const moved = fitted ? question : replies[n];
      if (moved) marks.style(moved, '--hf-up', n < i ? `-${Math.round(up[n])}px` : '0px');
    });
    if (counting && counting.i !== i) endCount();
    if (arrived && counting?.i !== i) beginCount(i);
  };
  /** Shows question `i` as the newest in the phone beside the questions. */
  const show = (i: number, arrived = false): void => {
    shown = i;
    turnTo(i, arrived);
  };

  /** The questions are shown as a chat inside the phone: the sections are in one column. */
  let chat = false;
  /** Which questions of the chat have come up the screen. */
  let spoken = questions.map(() => false);
  /** Takes every mark off the questions: they are the plain page's list again. */
  const plainList = (): void => {
    if (!asking) return;
    endCount();
    marks.forget(asking);
    if (askWords) marks.forget(askWords);
    for (const question of questions) marks.forget(question);
    for (const reply of replies) if (reply) marks.forget(reply);
    spoken = questions.map(() => false);
    newest = -1;
    held = -1;
  };

  const fitPhone = (): void => {
    const wasChat = chat;
    const wasFitted = fitted;
    phone = false;
    chat = false;
    fitted = false;
    if (!asking || !handset || questions.length === 0) return;
    if (oneColumn) {
      if (!wasChat) plainList();
      chat = true;
      marks.attr(asking, 'data-chat', '');
      // Measured as the phone that stays: the stylesheet lays it out, and the sizes are read.
      marks.attr(asking, 'data-fit', '');
      pairs = questions.map((_, i) => {
        const asker = askers[i];
        const reply = replies[i];
        return asker && reply ? reply.offsetTop + reply.offsetHeight - asker.offsetTop : 0;
      });
      // Each question must fit with its answer between the phone's name and its field, as beside
      // the wide phone. One with no height has not been laid out.
      const holds = (question: HTMLElement, i: number): boolean => {
        const css = view.getComputedStyle(question);
        return pairs[i] > 0 && pairs[i] <= question.clientHeight - px(css.paddingTop) - px(css.paddingBottom);
      };
      fitted = handset.offsetHeight > 0 && handset.offsetHeight <= view.innerHeight - CHAT_CLEAR && questions.every(holds);
      if (!fitted) marks.attr(asking, 'data-fit', null);
      if (fitted !== wasFitted) {
        // One kind of phone to the other: nothing of the first is left on the questions.
        endCount();
        for (const question of questions) marks.forget(question);
        spoken = questions.map(() => false);
      }
      // The same question, at the sizes just read.
      if (fitted) turnTo(newest);
      return;
    }
    if (wasChat) plainList();
    // Measured as a phone: the stylesheet lays it out, and the sizes are read.
    marks.attr(asking, 'data-phone', '');
    if (askWords) marks.attr(askWords, 'data-beside', '');
    const room = view.innerHeight - PHONE_CLEAR;
    pairs = replies.map((reply) => {
      const me = reply?.querySelector<HTMLElement>('.hf-me');
      const fyn = reply?.querySelector<HTMLElement>('.hf-fyn');
      return me && fyn ? fyn.offsetTop + fyn.offsetHeight - me.offsetTop : 0;
    });
    // Each question must fit with its answer in what the phone's screen has between its name and
    // its field: the earlier ones may go off its top, the newest may not.
    const fits = (reply: HTMLElement | null, i: number): boolean => {
      if (!reply) return false;
      const css = view.getComputedStyle(reply);
      return pairs[i] <= reply.clientHeight - px(css.paddingTop) - px(css.paddingBottom);
    };
    phone = handset.offsetHeight > 0 && handset.offsetHeight <= room && replies.every(fits);
    if (!phone) {
      plainList();
      return;
    }
    // The phone starts level with the section's heading, not with the first question.
    const head = askWords?.firstElementChild;
    const lift = head && head !== asking ? asking.getBoundingClientRect().top - head.getBoundingClientRect().top : 0;
    marks.style(asking, '--hf-lift', `${Number.isFinite(lift) && lift > 0 ? Math.round(lift) : 0}px`);
    show(shown);
  };

  const askOnTrack = (tall: number): void => {
    if (!fitted || !asking || !handset) return;
    // A question that has the keyboard is the newest wherever the page is: it has to be seen. One
    // only pressed with a finger is not held, or those after it could never be reached.
    const active = doc.activeElement;
    let turn = askers.findIndex((asker) => asker !== null && asker === active && asker.matches(':focus-visible'));
    const track = asking.getBoundingClientRect();
    const frame = handset.getBoundingClientRect();
    const share = (track.height - frame.height) / (questions.length - 1 + CHAT_HOLD);
    if (turn >= 0 && turn !== held && share > 0) {
      // The page goes to that question's own place on the track, a quarter of the way into its
      // share: the phone is whole on the screen there, and nothing jumps when the keyboard goes on.
      const stays = px(view.getComputedStyle(handset).top);
      view.scrollTo({ top: view.scrollY + track.top - stays + (turn + 0.25) * share, behavior: 'instant' });
    }
    held = turn;
    if (turn < 0) {
      // Gone off the top: the phone went with its track, and keeps what it showed.
      if (!(track.bottom > 0)) return;
      // Until the whole phone is on the screen its chat is empty, as it is again above it.
      if (frame.bottom <= tall) {
        const last = questions.length - 1;
        turn = share > 0 ? Math.min(last, Math.max(0, Math.floor((frame.top - track.top) / share))) : last;
      }
    }
    if (turn === newest) return;
    turnTo(turn, turn > newest);
    newest = turn;
  };

  const sayInTurn = (tall: number): void => {
    if (!chat || fitted || !asking || spoken.every(Boolean)) return;
    // The chat is still below the screen: none of it has come up.
    if (!(asking.getBoundingClientRect().top < tall)) return;
    askers.forEach((asker, i) => {
      if (spoken[i] || !asker || !(asker.getBoundingClientRect().top <= tall * SAY_LINE)) return;
      spoken[i] = true;
      marks.attr(questions[i], 'data-said', '');
    });
  };

  const askInTurn = (tall: number): void => {
    if (!phone || pressed || !asking) return;
    const box = asking.getBoundingClientRect();
    // Gone off the top: the phone went with them, and keeps what it showed.
    if (!(box.bottom > 0)) return;
    // The first question is asked once it is well on the screen, and each one after it as it
    // reaches the middle. Until the first is asked the phone's chat is empty, as it is again when
    // the visitor goes back above it.
    let turn = -1;
    if (box.top < tall) {
      askers.forEach((asker, i) => {
        if (asker && asker.getBoundingClientRect().top <= tall * (i === 0 ? FIRST_LINE : ASK_LINE)) turn = i;
      });
    }
    if (turn !== shown) show(turn, turn > shown);
  };

  // React marks the pressed question (data-asked). Un-pressing it leaves the phone on its answer.
  const askWatch =
    asking && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          if (!alive) return;
          pressed = true;
          const before = shown;
          const now = askedNow();
          if (now >= 0) shown = now;
          if (phone) show(shown, shown > before);
        })
      : null;
  if (asking) askWatch?.observe(asking, { attributes: true, subtree: true, attributeFilter: ['data-asked'] });

  // Where a mouse is, from -1 to 1 across and down the screen, and where the phone's look has got to.
  const aim = { x: 0, y: 0 };
  const look = { x: 0, y: 0 };
  const follow = (event: PointerEvent): void => {
    if (!alive || event.pointerType === 'touch') return;
    const across = (event.clientX / view.innerWidth - 0.5) * 2;
    const down = (event.clientY / view.innerHeight - 0.5) * 2;
    if (Number.isNaN(across) || Number.isNaN(down)) return;
    aim.x = Math.min(1, Math.max(-1, across));
    aim.y = Math.min(1, Math.max(-1, down));
  };
  const follows = env.leans === true && asking !== null;
  if (follows) root.addEventListener('pointermove', follow, { passive: true });

  const turnPhone = (tall: number, dt: number): void => {
    if (!phone || !asking || !askSection) return;
    const box = askSection.getBoundingClientRect();
    if (!(box.top < tall && box.bottom > 0)) return;
    const step = 1 - (1 - LOOK_EASE) ** ((Number.isFinite(dt) && dt > 0 ? dt : 0) / (1000 / 60));
    look.x += (aim.x - look.x) * step;
    look.y += (aim.y - look.y) * step;
    const { y, ry, rx, rz } = phonePose((tall - box.top) / (box.height + tall), look.x, look.y);
    marks.style(asking, '--hf-pose', `translateY(${y}px) rotateY(${ry}deg) rotateX(${rx}deg) rotateZ(${rz}deg)`);
  };

  const measure = (): void => {
    fitMonths();
    fitEnding();
    fitPhone();
    const across = doc.documentElement.clientWidth;
    widths = rows.map((row) => row.scrollWidth / 2);
    // A set of names narrower than the screen would leave the end of its row showing as it ran.
    // Then no row runs (one running beside one standing would look broken): two sets side by
    // side still cover the screen.
    if (!widths.every((one) => one > 0 && one >= across)) widths = rows.map(() => 0);
    const gap = plans ? Number.parseFloat(view.getComputedStyle(plans).rowGap) || 0 : 0;
    let down = 0;
    drops = cards.map((card) => {
      const at = down;
      down += card.offsetHeight + gap;
      return oneColumn ? at : 0;
    });
    measureTiles();
  };

  // ---- The plan cards lean towards a mouse (never a finger), where they stand side by side.
  const leaning = new Set<HTMLElement>();
  const straighten = (card: HTMLElement): void => {
    if (!leaning.delete(card)) return;
    marks.style(card, '--hf-ry', '0deg');
    marks.style(card, '--hf-rx', '0deg');
  };
  const lean = (event: PointerEvent): void => {
    // A laptop with a touch screen has a mouse and fingers both.
    if (!alive || oneColumn || !plans || event.pointerType === 'touch') return;
    const over = event.target instanceof Element ? event.target.closest<HTMLElement>('.hf-plan') : null;
    if (!over || !plans.contains(over)) return;
    const box = over.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) return;
    const x = clamp((event.clientX - box.left) / box.width);
    const y = clamp((event.clientY - box.top) / box.height);
    if (Number.isNaN(x) || Number.isNaN(y)) return;
    leaning.add(over);
    marks.style(over, '--hf-ry', `${rounded((x - 0.5) * LEAN.across, 2)}deg`);
    marks.style(over, '--hf-rx', `${rounded((0.5 - y) * LEAN.up, 2)}deg`);
  };
  // Leaving is not passed up the page, so it is heard on the way down; and it is said of every
  // part of a card the pointer leaves, of which only the card itself counts.
  const left = (event: PointerEvent): void => {
    if (alive && event.target instanceof HTMLElement && event.target.matches('.hf-plan')) straighten(event.target);
  };
  const leans = env.leans === true && plans !== null;
  if (leans && plans) {
    plans.addEventListener('pointermove', lean, { passive: true });
    plans.addEventListener('pointerleave', left, true);
  }

  // ---- Headings. One that is still below the screen is held down, and let go when it is seen.
  // One already on the screen, or passed, is left as it is: taking it away to bring it back
  // would be a blink.
  const waiting = new Set<Element>();
  let seen: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== 'undefined') {
    const tall = view.innerHeight;
    // Not the ending's: that one is under the paper, and is let go by the paper opening (below).
    const below = [...root.querySelectorAll<HTMLElement>('h2[data-split]:not([data-split="late"])')].filter((heading) => heading.getBoundingClientRect().top >= tall);
    if (below.length > 0) {
      const watch = new IntersectionObserver(
        (entries) => {
          if (!alive) return;
          for (const entry of entries) {
            const heading = entry.target;
            if (!entry.isIntersecting || !heading || !waiting.delete(heading)) continue;
            marks.attr(heading, 'data-rise', 'go');
            watch.unobserve(heading);
          }
        },
        // Seen: its box has come 20px onto the screen. Not "so much of it is showing", which a
        // heading taller than the screen could never meet, and a held heading is out of sight.
        { rootMargin: '0px 0px -20px 0px', threshold: 0 },
      );
      seen = watch;
      for (const heading of below) {
        heading.querySelectorAll<HTMLElement>('.hf-w > span').forEach((word, n) => marks.style(word, 'transition-delay', `${n * WORD_GAP_MS}ms`));
        marks.attr(heading, 'data-rise', 'wait');
        waiting.add(heading);
        watch.observe(heading);
      }
    }
  }

  // ---- The price. React writes the new price when the cycle changes. That is seen here before
  // the browser paints: the number that was showing is put back, and counted to React's from the
  // next frame on.
  const prices = new Map<HTMLElement, Price>();
  /** A card's price, when it is a plain one. A live offer's is not counted to or from. */
  const plainPrice = (card: HTMLElement): Element | null => card.querySelector('[data-price=""]');
  // Written into the element found at the time of writing, never into a text node kept from
  // before: the browser, or a translator working on the page, may have put another in its place.
  const put = (el: Element, text: string): void => {
    el.textContent = text;
  };
  /** Takes up what React has done to the prices. `touched` holds every node React changed. */
  const sync = (touched: Node[] | null): void => {
    for (const card of cards) {
      const el = plainPrice(card);
      const price = prices.get(card);
      if (!el) {
        prices.delete(card);
        continue;
      }
      const text = el.textContent ?? '';
      if (!price) {
        prices.set(card, { el, shown: text, react: text, count: null });
        continue;
      }
      if (price.el === el && touched !== null && !touched.some((node) => el.contains(node))) continue;
      // React writes a price as plain text. The number that was showing, now inside an element,
      // is a translator's or an extension's doing, not the page changing its price: the count
      // goes on to the price React last wrote.
      if (price.el === el && price.count && text === price.shown && el.childElementCount > 0) continue;
      price.el = el;
      price.react = text;
      const from = readPrice(price.shown);
      const to = readPrice(text);
      if (text === price.shown || !from || !to || from.lead !== to.lead || from.value === to.value) {
        price.shown = text;
        price.count = null;
        marks.attr(el, 'aria-hidden', null);
        continue;
      }
      price.count = { from: from.value, to: to.value, lead: to.lead, t0: null };
      put(el, price.shown);
      // A number part-way through a count is not read out: a screen reader gets the price once
      // it is the real one.
      marks.attr(el, 'aria-hidden', 'true');
    }
  };
  let priceWatch: MutationObserver | null = null;
  if (plans && typeof MutationObserver !== 'undefined') {
    sync(null);
    const watch = new MutationObserver((records) => {
      if (!alive) return;
      sync(records.map((record) => record.target));
      // What was just written here is not news.
      watch.takeRecords();
    });
    watch.observe(plans, { childList: true, characterData: true, subtree: true });
    priceWatch = watch;
  }
  const count = (t: number): void => {
    if (!priceWatch) return;
    const news = priceWatch.takeRecords();
    if (news.length > 0) sync(news.map((record) => record.target));
    let wrote = false;
    for (const [card, price] of prices) {
      const counting = price.count;
      if (!counting) continue;
      const el = plainPrice(card);
      if (el !== price.el || !el) {
        price.count = null;
        continue;
      }
      counting.t0 ??= t;
      const through = (t - counting.t0) / COUNT_MS;
      const value = countTo(counting.from, counting.to, through);
      const done = !(through < 1) || value === counting.to;
      const text = done ? price.react : priceText(counting.lead, value);
      if (done) {
        price.count = null;
        marks.attr(el, 'aria-hidden', null);
      }
      if (text !== price.shown) {
        put(el, text);
        price.shown = text;
        wrote = true;
      }
    }
    if (wrote) priceWatch.takeRecords();
  };

  measure();

  return {
    frame(f) {
      if (!alive) return;
      const tall = view.innerHeight;

      moveMonths(tall);
      moveTiles(tall);
      moveEnding(tall);
      askInTurn(tall);
      askOnTrack(tall);
      sayInTurn(tall);
      turnPhone(tall, f.dt);
      countAnswer(f.t);

      if (band && rows.length > 0) {
        const box = band.getBoundingClientRect();
        if (box.top < tall && box.bottom > 0) {
          rows.forEach((row, i) => {
            if (widths[i] > 0) {
              running.add(row);
              marks.style(row, 'transform', `translate3d(${rounded(driftOffset(f.y, f.t / 1000, widths[i], i === 0 ? 0 : 1), 2)}px, 0px, 0px)`);
            } else if (running.delete(row)) {
              // It ran until the screen grew wider than its names: back to where it stands.
              marks.style(row, 'transform', 'none');
            }
          });
        }
      }

      for (const { line, words } of lines) {
        const top = line.getBoundingClientRect().top;
        // The lines stand one under another: below this one, all are further below the screen.
        if (!(top < tall * 1.1)) break;
        const { slide, fill } = neverReveal(top, tall);
        marks.style(line, 'transform', `translateX(${rounded((1 - slide) * -SLIDE_VW, 3)}vw)`);
        if (words) marks.style(words, '--hf-struck', String(rounded(fill, 4)));
      }

      if (reason && said.length > 0) {
        const top = reason.getBoundingClientRect().top;
        if (top < tall * 1.1) {
          said.forEach((word, i) => marks.style(word, '--hf-said', String(rounded(reasonReveal(top, tall, i, said.length), 3))));
        }
      }

      if (plans && cards.length > 0) {
        const top = plans.getBoundingClientRect().top;
        if (top < tall * 1.1) {
          // Side by side the cards come in turn. One above the other, each comes as it reaches
          // the screen itself.
          cards.forEach((card, i) => marks.style(card, '--hf-in', String(rounded(planEnter(top + drops[i], tall, oneColumn ? 0 : i), 4))));
        }
      }

      count(f.t);
    },

    covered: () => alive && papered,

    ending: () => (alive ? near : Number.NEGATIVE_INFINITY),

    resize(next) {
      if (!alive) return;
      if (next) oneColumn = next.sectionsOneColumn;
      if (oneColumn) for (const card of [...leaning]) straighten(card);
      measure();
    },

    stop() {
      if (!alive) return;
      if (priceWatch) {
        // The page is left with React's own prices, the very latest of them.
        const news = priceWatch.takeRecords();
        if (news.length > 0) sync(news.map((record) => record.target));
        priceWatch.disconnect();
        for (const [card, price] of prices) {
          const el = plainPrice(card);
          if (el && el === price.el && price.shown !== price.react) put(el, price.react);
        }
      }
      alive = false;
      prices.clear();
      seen?.disconnect();
      seen = null;
      waiting.clear();
      if (leans && plans) {
        plans.removeEventListener('pointermove', lean);
        plans.removeEventListener('pointerleave', left, true);
      }
      leaning.clear();
      tilesHeld.clear();
      barsHeld = false;
      pan = null;
      reach = null;
      lastHeld = false;
      endingSeen = false;
      askWatch?.disconnect();
      if (follows) root.removeEventListener('pointermove', follow);
      counting = null;
      phone = false;
      chat = false;
      marks.clear();
    },
  };
}
