import type { Frame } from './loop';
import { createMarks } from './marks';
import type { LayoutMode } from './mode';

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

  const measure = (): void => {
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
    const below = [...root.querySelectorAll<HTMLElement>('h2[data-split]')].filter((heading) => heading.getBoundingClientRect().top >= tall);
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
      marks.clear();
    },
  };
}
