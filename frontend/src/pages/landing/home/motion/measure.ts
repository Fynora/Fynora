import { BAR_PARTS, TOTALS } from '../sampleMonth';
import type { FilmLayout } from './filmPose';
import { FIT, findScale, startScale, type Probe } from './fit';
import { createMarks, type Marks } from './marks';
import { QUERIES, type LayoutMode } from './mode';

/**
 * Lays the film out on the stage and says whether everything found room.
 *
 * Nothing here trusts a guessed size. The words are measured as they wrap on this screen, in this
 * visitor's fonts, and the statement, the bar and the lists take what is left. `measureFilm` tries
 * the stage at full size first and then a little smaller (see fit.ts); where nothing fits at a
 * size that can still be read, the page stays plain.
 *
 * The stylesheet (home.css, "The film") gives everything its resting place; this file sets only
 * the lengths that depend on what was measured. All of them go through one list of marks, and
 * `clearLayout` takes every one off again.
 *
 * Measuring wants a stage that the film has not drawn on: the code that draws clears its own
 * marks first (index.ts sees to the order).
 */

/** What the header takes at the top of the screen, in px: 12 above it and its own 60. */
const HEADER = 72;
const ROWS = 12;
/**
 * The room Skip takes at the foot of the screen, in px of the screen: its 44px touch area and 2px
 * between it and what stands above. In one column it is kept under the statement and under the
 * list of the last picture, which would otherwise run to the foot. On a short wide screen it is
 * kept under the words and under that list: the statement there fills the screen's height, as in
 * the mock-up, and is left alone. A wide screen keeps a taller row under the words already, for
 * the rail, and Skip stands in that.
 */
const SKIP_ROOM = 46;
/** How much nearer a row at the height of a regrouping hop looks, from the stage's 1700px viewing distance. */
const HOP_ZOOM = 1700 / (1700 - 188);

const clamp = (x: number, lo: number, hi: number): number => Math.min(Math.max(x, lo), hi);

const layouts = new WeakMap<HTMLElement, Marks>();

/** Whether this browser has everything the film needs. */
export function supported(): boolean {
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || typeof CSS.supports !== 'function') return false;
  if (typeof ResizeObserver === 'undefined' || typeof IntersectionObserver === 'undefined') return false;
  if (typeof window.matchMedia !== 'function') return false;
  return (
    // The same question the stylesheet asks before it uses the film's rules...
    CSS.supports('(height: 100svh) and (overflow-x: clip)') &&
    // ...the colour of a row on its way into the bar...
    CSS.supports('background', 'color-mix(in srgb, red 50%, white)') &&
    // ...and the way the layout queries are written. A browser that cannot read it answers "no"
    // to all of them, and would be taken for a screen with no layout at all.
    window.matchMedia('(width >= 0px)').matches
  );
}

/** The layout the browser says the page is in. Asked, never worked out from a width and a height. */
export function readMode(): LayoutMode {
  const is = (query: string): boolean => window.matchMedia(query).matches;
  return {
    wide: is(QUERIES.wide),
    compact: is(QUERIES.compact),
    oneColumn: is(QUERIES.oneColumn),
    sectionsOneColumn: is(QUERIES.sectionsOneColumn),
    short: is(QUERIES.short),
  };
}

interface Parts {
  stage: HTMLElement;
  sheet: HTMLElement;
  rows: HTMLElement[];
  names: HTMLElement[];
  hero: HTMLElement;
  lead: HTMLElement;
  ctas: HTMLElement;
  ticks: HTMLElement;
  check: HTMLElement;
  sort: HTMLElement;
  see: HTMLElement;
  states: HTMLElement;
  stateWords: HTMLElement[];
  sortHeading: HTMLElement;
  sentence: HTMLElement;
  legend: HTMLElement;
  labels: HTMLElement[];
  probe: HTMLElement;
}

function find(root: HTMLElement): Parts | null {
  const one = (selector: string): HTMLElement | null => root.querySelector<HTMLElement>(selector);
  const all = (selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)];
  const parts = {
    stage: one('[data-stage]'),
    sheet: one('[data-sheet]'),
    rows: all('[data-row]'),
    names: all('[data-row] > [data-cell="name"]'),
    hero: one('[data-scene="hero"]'),
    lead: one('[data-scene="hero"] .hf-lead'),
    ctas: one('[data-scene="hero"] .hf-ctas'),
    ticks: one('[data-scene="hero"] .hf-ticks'),
    check: one('[data-scene="check"]'),
    sort: one('[data-scene="sort"]'),
    see: one('[data-scene="see"]'),
    states: one('[data-scene="check"] .hf-states'),
    stateWords: all('[data-scene="check"] .hf-states :is(h3, p)'),
    sortHeading: one('[data-scene="sort"] h2'),
    sentence: one('[data-scene="see"] h2'),
    legend: one('[data-scene="see"] .hf-legend'),
    labels: all('[data-scene="see"] .hf-legend button'),
    probe: one('[data-detail-probe]'),
  };
  for (const part of Object.values(parts)) if (part === null) return null;
  if (parts.rows.length !== ROWS || parts.labels.length !== BAR_PARTS.length) return null;
  return parts as Parts;
}

type Anchor = NonNullable<FilmLayout['anchor']>;

/**
 * Where the browser's layout has an element on the page, in px: its place before any transform,
 * which is not where a tilted or moved element is drawn.
 */
function laidOutAt(el: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = el; node; node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

/**
 * A place on the page as a place on the film's stage, which is drawn at `k` of full size from its
 * top left corner. Called with the film's rules on. The stage's top is taken from the section it
 * is the first thing in, not from the stage: the stage stays at the top of the screen while its
 * section passes, and the browser then gives its top as wherever it has got to.
 */
function onStage(stage: HTMLElement, at: Anchor, k: number): Anchor {
  const section = stage.parentElement;
  const px = (value: string): number => parseFloat(value) || 0;
  const left = laidOutAt(stage).x;
  const top = section ? laidOutAt(section).y + section.clientTop + px(getComputedStyle(section).paddingTop) + px(getComputedStyle(stage).marginTop) : 0;
  return { x: (at.x - left) / k, y: (at.y - top) / k, rowsY: at.rowsY / k, rows: at.rows.map((y) => y / k) };
}

/** Takes off everything measuring put on the page, and the film's rules with it. */
export function clearLayout(root: HTMLElement): void {
  layouts.get(root)?.clear();
  layouts.delete(root);
}

/**
 * Lays the stage out at `k` of full size. Leaves it laid out that way.
 * `layout` is given even when the film does not fit, so the search can go on to another size.
 */
function layOut(root: HTMLElement, parts: Parts, mode: LayoutMode, k: number, marks: Marks, plain: FilmLayout['rest'], anchor: Anchor | null): { fits: boolean; layout: FilmLayout } {
  const { stage, sheet, check, sort, see, states } = parts;
  const one = mode.oneColumn;
  const compact = mode.compact;
  const px = (n: number): string => `${Math.round(n * 100) / 100}px`;

  marks.attr(root, 'data-film', 'on');
  marks.style(stage, '--hf-k', String(k));
  const hb = HEADER / k;
  marks.style(stage, '--hf-hb', px(hb));
  marks.attr(stage, 'data-tier', null);
  marks.attr(sheet, 'data-small', null);

  // The stage's own measure: what a length of the screen comes to before the stage is drawn at k.
  const frame = stage.getBoundingClientRect();
  const fw = frame.width / k;
  const fh = frame.height / k;
  const bottom = (el: Element): number => (el.getBoundingClientRect().bottom - frame.top) / k;
  const right = (el: Element): number => (el.getBoundingClientRect().right - frame.left) / k;
  const top = (el: Element): number => (el.getBoundingClientRect().top - frame.top) / k;
  const tall = (el: Element): number => el.getBoundingClientRect().height / k;
  const wide = (el: Element): number => el.getBoundingClientRect().width / k;

  const W = Math.min(1240, fw - 40);
  const L = (fw - W) / 2;
  // What is kept clear at the foot of the stage for Skip, which is drawn at the same size on the
  // screen whatever `k` is. (Not used on a wide screen, whose foot row is taller than this and
  // written out where it is.)
  const under = SKIP_ROOM / k;
  const tiers = new Set<string>();
  const tier = (name: string, on: boolean): void => {
    if (on) tiers.add(name);
    else tiers.delete(name);
    marks.attr(stage, 'data-tier', tiers.size ? [...tiers].join(' ') : null);
  };

  // The three things the check can say share one box, as tall as the tallest of them.
  const sizeStates = (): number => {
    marks.style(states, 'height', 'auto');
    const from = top(states);
    const height = Math.max(0, ...parts.stateWords.map((el) => bottom(el) - from));
    marks.style(states, 'height', px(height));
    return height;
  };

  let fits: boolean;
  let sheetW: number;
  let headH: number;
  let footH: number;
  let rowH: number;
  let small = false;

  if (one) {
    // One column: the words sit at the top and the statement takes the room they leave. If that is
    // too little it takes smaller type, and then the small print of the words gives way. A
    // statement too narrow for its longest name takes the smaller type whatever the height.
    sheetW = Math.min(W, 560);
    marks.style(sheet, 'width', px(sheetW));
    marks.style(check, 'top', px(hb + 12));
    marks.style(sort, 'top', px(hb + 12));
    const narrow = parts.names.some((name) => name.scrollWidth > name.clientWidth);
    rowH = 0;
    for (const tucked of [false, true]) {
      tier('t1', tucked);
      sizeStates();
      // The foot of the words: of the tallest thing the check can say, and of the sort's heading.
      const words = Math.max(bottom(states), bottom(parts.sortHeading));
      const room = fh - 14 - under - words;
      rowH = (room - 106) / ROWS;
      small = narrow || rowH < 20;
      if (small) rowH = (room - 84) / ROWS;
      if (rowH >= 14) break;
    }
    fits = rowH >= 12.5;
    headH = small ? 54 : 70;
    footH = small ? 30 : 36;
    rowH = clamp(rowH, 12.5, 34);
  } else {
    // Beside the words: they must fit between the header and the foot of the screen. If they do
    // not, the counters give way, and then the small print.
    sheetW = compact ? clamp(W * 0.52, 326, 460) : Math.min(600, W * 0.5);
    marks.style(stage, '--hf-cw', px(compact ? Math.min(W * 0.42, W - sheetW - 28) : W * 0.42));
    headH = compact ? 52 : 92;
    footH = compact ? 28 : 48;
    rowH = compact ? (fh - hb - 16 - headH - footH) / ROWS : (fh - 250) / 13;
    // On a short wide screen Skip stands under the words, so they end above its room.
    const most = compact ? fh - hb - 8 - under : fh - 160;
    let wordsFit = false;
    for (const level of [0, 1, 2]) {
      tier('tm', level > 0);
      tier('t1', level > 1);
      sizeStates();
      wordsFit = Math.max(tall(check), tall(sort)) <= most;
      if (wordsFit) break;
    }
    fits = wordsFit && (!compact || rowH >= 12);
    small = compact && rowH < 14;
    rowH = compact ? clamp(rowH, 12, 28) : clamp(rowH, 24, 41);
    // The words, in the middle of the room they have. On a short wide screen that is the middle
    // of the screen under the header, as the mock-up has it, moved up only as far as it takes to
    // end above Skip's room.
    for (const scene of [check, sort]) {
      const t = tall(scene);
      marks.style(scene, 'top', px(compact ? Math.min(hb + (fh - hb - t) / 2, fh - under - t) : (fh - t) / 2));
    }
  }

  // The statement's height and the height of its rows are the drawing code's to write: in one
  // column they change on the way from the first screen to here.
  const sheetH = headH + ROWS * rowH + footH;
  marks.attr(sheet, 'data-small', small ? (one ? 'one' : 'compact') : null);
  marks.style(sheet, 'width', px(sheetW));

  // Where the statement lies on the first screen, and where it lies once flat. The first screen
  // is the plain page's first screen: the same words, with the statement where the stylesheet
  // had it.
  const hero = one
    ? { x: fw / 2, y: bottom(parts.hero) + 26 + sheetH / 2, s: 1 }
    : compact
      ? { x: L + W * 0.79, y: hb + (fh - hb) * 0.66, s: 0.8 }
      : { x: L + W * 0.79, y: fh * 0.7, s: clamp(fw / 1300, 0.85, 1.15) };
  // Flat, in one column the statement ends just above Skip's room. Beside the words Skip is under
  // the words, not under the statement, which lies where the mock-up has it.
  const flat = one ? { x: fw / 2, y: fh - under - sheetH / 2 } : { x: L + W - sheetW / 2, y: compact ? (hb + fh) / 2 : fh / 2 + 34 };
  // The film holds the screen still, so words of the first screen that are under its foot could
  // never be scrolled to. On a wide screen all of them must be on it. On a smaller one the two
  // short promises at the end may be under the foot (the trust section and the questions make
  // the same promises); the paragraph and both buttons may not.
  const lastWords = one || compact ? Math.max(bottom(parts.lead), bottom(parts.ctas)) : bottom(parts.ticks);
  fits = fits && lastWords <= fh - 8;

  // While the rows regroup they step sideways and towards the visitor; beside the words, only as
  // far as the gap between the two allows. The reading light overhangs the statement by as much
  // as the gap to the words allows.
  const hop = one ? 10 : clamp(flat.x - sheetW / 2 - fw / 2 - (right(sort) + 14 - fw / 2) / HOP_ZOOM, 6, 70);
  marks.style(sheet, '--hf-bo', px(one ? 30 : clamp(flat.x - sheetW / 2 - right(check) - 12, 6, 30)));

  // The bar sits under the sentence, with room kept below it for the names of its parts and the
  // longest list of payments.
  const { sentence, legend, labels, probe } = parts;
  let barY: number;
  let barH: number;
  let detailY: number;
  if (one) {
    const most = clamp(fh * 0.12, 64, 100);
    let room = 0;
    barY = 0;
    for (const tight of [false, true]) {
      tier('t2', tight);
      const rest = tall(probe) + tall(legend) + 10 + under;
      barY = Math.max(bottom(sentence) + 14, Math.min(fh * 0.41, fh - rest - most));
      room = fh - rest - barY;
      if (room >= 40) break;
    }
    barH = clamp(room, 36, most);
    fits = fits && room >= 36;
    detailY = barY + barH + tall(legend) + 10;
  } else {
    barY = compact ? Math.max(fh * 0.36, bottom(sentence) + 12) : fh * 0.5;
    const labelH = Math.max(0, ...labels.map(tall));
    marks.style(see, '--hf-lh', px(labelH));
    const listH = tall(probe);
    const end = fh - (compact ? under : 72);
    const room = end - listH - labelH - (compact ? 4 : 8) - barY;
    const cap = compact ? clamp(fh * 0.22, 44, 96) : clamp(fh * 0.2, 110, 190);
    const least = compact ? 44 : 90;
    barH = clamp(Math.min(room, cap), least, cap);
    const gap = labelH + clamp(end - listH - barY - barH - labelH, compact ? 4 : 8, compact ? 10 : 44);
    fits = fits && room >= least && bottom(sentence) + 12 <= barY;
    detailY = barY + barH + gap;

    // Each name sits under its own part of the bar, and steps aside where two would touch. The
    // last is set against the right edge by the stylesheet.
    let edge = -1e9;
    let before = 0;
    labels.forEach((label, i) => {
      if (i < labels.length - 1) {
        const x = Math.max(edge, (before / TOTALS.moneyIn) * W);
        marks.style(label, 'left', px(x));
        edge = x + wide(label) + 18;
      }
      before += BAR_PARTS[i].amount;
    });
    fits = fits && edge <= W - wide(labels[labels.length - 1]);
  }
  marks.style(see, '--hf-by', px(barY));
  marks.style(see, '--hf-bh', px(barH));
  marks.style(see, '--hf-dy', px(detailY));

  return {
    fits,
    layout: {
      oneColumn: one,
      compact,
      stageW: fw,
      stageH: fh,
      W,
      L,
      sheetW,
      sheetH,
      rowH,
      headH,
      rest: one ? { sheetH: plain.sheetH / k, rowH: plain.rowH / k, headH: plain.headH / k } : { sheetH, rowH, headH },
      ...(anchor ? { anchor: onStage(stage, anchor, k) } : {}),
      hero,
      check: flat,
      barY,
      barH,
      hop,
      nameShift: one ? (small ? 45 : 51) : compact ? 50 : 60,
      depth: clamp(rowH / 38, 0.45, 1),
    },
  };
}

/**
 * Whether the words on the stage can be read at `k`: nothing under 10.9px on the screen, and
 * nothing on the statement under 9.5px. Text that is tucked out of sight is not counted.
 */
function readable(parts: Parts, k: number): boolean {
  const walker = document.createTreeWalker(parts.stage, NodeFilter.SHOW_TEXT);
  const sizes = new Map<Element, number>();
  let words = Infinity;
  let figures = Infinity;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !node.nodeValue?.trim()) continue;
    let size = sizes.get(el);
    if (size === undefined) {
      const seen = el.getClientRects().length > 0 && !(el.offsetWidth <= 1 && el.offsetHeight <= 1) && !el.closest('.hf-sr, [data-detail-probe]');
      size = seen ? parseFloat(getComputedStyle(el).fontSize) : Infinity;
      sizes.set(el, size);
    }
    if (parts.sheet.contains(el)) figures = Math.min(figures, size);
    else words = Math.min(words, size);
  }
  return words * k >= FIT.minText && figures * k >= FIT.minSheetText;
}

/**
 * Finds the size the film fits at on this screen, and leaves the stage laid out at that size.
 * `scale` 0 means it does not fit: the page is then left as the plain page.
 */
export function measureFilm(root: HTMLElement, mode: LayoutMode): { scale: number; layout: FilmLayout | null } {
  clearLayout(root);
  const parts = find(root);
  const film = root.querySelector<HTMLElement>('.hf-film');
  if (!parts || !film || !(mode.wide || mode.compact || mode.oneColumn)) return { scale: 0, layout: null };

  // The statement as the plain page draws it, read before anything is changed. Only one column
  // uses it, and there the plain statement lies flat, so its box is its size.
  const sheetBox = parts.sheet.getBoundingClientRect();
  const firstRow = parts.rows[0].getBoundingClientRect();
  const plain = { sheetH: sheetBox.height, rowH: firstRow.height, headH: firstRow.top - sheetBox.top };
  // Beside the words: where the plain page's layout has the statement (on the page), the box of
  // its rows (on the statement) and each row (in that box), before any transform. The film leaves
  // them there (see `anchor` in filmPose.ts). The statement's place is kept as a place on the
  // page, not on the stage: the film's stage is not where the plain one is (it is the whole
  // width of the screen, the plain one the width of the words), so `layOut` works out where on
  // its own stage that place is.
  const rowsBox = parts.rows[0].parentElement;
  const sheetAt = laidOutAt(parts.sheet);
  const rowsAt = rowsBox ? laidOutAt(rowsBox) : null;
  const anchor: Anchor | null =
    mode.oneColumn || !rowsAt
      ? null
      : {
          x: sheetAt.x,
          y: sheetAt.y,
          rowsY: rowsAt.y - sheetAt.y,
          rows: parts.rows.map((row) => laidOutAt(row).y - rowsAt.y),
        };

  const marks = createMarks();
  layouts.set(root, marks);
  // The film's section is a different height from the plain one. While sizes are tried the
  // section is held at least as tall as it was, so the page under the visitor cannot get shorter
  // and take their place on it away.
  marks.style(film, 'min-height', `${film.getBoundingClientRect().height}px`);

  const width = root.getBoundingClientRect().width;
  let last: { k: number; layout: FilmLayout } | null = null;
  const scale = findScale(startScale(mode, width), (k): Probe => {
    const { fits, layout } = layOut(root, parts, mode, k, marks, plain, anchor);
    last = { k, layout };
    return { fits, readable: fits && readable(parts, k) };
  });

  if (!(scale > 0)) {
    clearLayout(root);
    return { scale: 0, layout: null };
  }
  // The search may have ended on another size than the one it chose.
  const found = last as { k: number; layout: FilmLayout } | null;
  const layout = found && found.k === scale ? found.layout : layOut(root, parts, mode, scale, marks, plain, anchor).layout;
  return { scale, layout };
}

/**
 * Called once the film is going ahead: lets the film's section take its own height. (Until then
 * `measureFilm` holds it at least as tall as the plain section was.)
 */
export function settleLayout(root: HTMLElement): void {
  const film = root.querySelector<HTMLElement>('.hf-film');
  const marks = layouts.get(root);
  if (film && marks) marks.style(film, 'min-height', '0px');
}
