import type { Page } from '@playwright/test';

/**
 * Questions about where things are on the home page, asked of the browser's own layout and
 * hit-testing and never of the page's layout code.
 *
 * Every exported function below except `inPage` runs inside the page. It is sent there as text,
 * so it can use only its own arguments, the browser's globals and the three helpers `label`,
 * `shown` and `boxes`, which `inPage` sends along with it. Each returns the offenders, so a
 * failure names the element.
 */

/** A short name for an element in a failure message: tag, first class, first words, place, size. */
function label(el: Element): string {
  const r = el.getBoundingClientRect();
  const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(' ')[0]}` : '';
  const words = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32);
  return `${el.tagName.toLowerCase()}${cls} "${words}" at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
}

/** True when the element is drawn: it has a box, is not hidden and no ancestor is see-through. */
function shown(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width <= 1 || r.height <= 1) return false;
  // What a closed <details> holds still has a box in Chromium; the browser's own test knows it
  // is not drawn.
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
  if (getComputedStyle(el).visibility !== 'visible') return false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (Number(getComputedStyle(node).opacity) === 0) return false;
  }
  return true;
}

/** The boxes an element is drawn in: one per line for text that wraps inside a sentence. */
function boxes(el: Element): DOMRect[] {
  if (getComputedStyle(el).display !== 'inline') return [el.getBoundingClientRect()];
  return Array.from(el.getClientRects());
}

const HELPERS = [label, shown, boxes];

/** Runs one of the functions below inside the page and gives back what it returns. */
export function inPage<A extends unknown[], R>(page: Page, fn: (...args: A) => R, ...args: A): Promise<R> {
  const sent = args.map((arg) => JSON.stringify(arg)).join(', ');
  const helpers = HELPERS.map((helper) => helper.toString()).join('\n');
  return page.evaluate(`(() => {\n${helpers}\nreturn (${fn.toString()})(${sent});\n})()`) as Promise<R>;
}

/** Drawn elements that reach past the left or right edge of the page. */
export function offScreen(selector: string): string[] {
  const width = document.documentElement.clientWidth;
  const out: string[] = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el)) continue;
    if (boxes(el).some((r) => r.left < -0.5 || r.right > width + 0.5)) out.push(label(el));
  }
  return out;
}

/**
 * Pairs of drawn elements, one from each selector, whose boxes lie on each other by more than a
 * pixel each way. An element and something inside it are not a pair.
 */
export function overlaps(a: string, b: string): string[] {
  const first = Array.from(document.querySelectorAll(a)).filter(shown);
  const second = a === b ? first : Array.from(document.querySelectorAll(b)).filter(shown);
  const drawn = new Map<Element, DOMRect[]>();
  for (const el of [...first, ...second]) if (!drawn.has(el)) drawn.set(el, boxes(el));
  const out: string[] = [];
  for (const one of first) {
    for (const two of second) {
      if (one === two || one.contains(two) || two.contains(one)) continue;
      // With one list, look at each pair once: only when `two` comes later in the document.
      if (a === b && !(one.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const touching = drawn.get(one)!.some((p) =>
        drawn.get(two)!.some(
          (q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1,
        ),
      );
      if (touching) out.push(`${label(one)} ON ${label(two)}`);
    }
  }
  return out;
}

/** Drawn elements on the screen that sit under the page's header bar. */
export function underHeader(selector: string): string[] {
  const header = document.querySelector('[data-home-film] header');
  if (!header) return ['the page has no header'];
  const bar = header.getBoundingClientRect();
  const out: string[] = [];
  for (const el of document.querySelectorAll(selector)) {
    if (header.contains(el) || !shown(el)) continue;
    const under = boxes(el).some(
      (r) => r.bottom > 0 && r.top < window.innerHeight && r.top < bar.bottom - 0.5 && r.bottom > bar.top + 0.5 && r.right > bar.left && r.left < bar.right,
    );
    if (under) out.push(label(el));
  }
  return out;
}

/** Drawn text under `root` set smaller than `min` pixels. */
export function smallText(root: string, min: number): string[] {
  const out = new Set<string>();
  for (const top of document.querySelectorAll(root)) {
    const walker = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || !(node.textContent ?? '').trim() || !shown(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < min) out.add(`${label(el)} is ${size}px`);
    }
  }
  return Array.from(out);
}

/** True when the page can be scrolled sideways, or is wider than the screen. */
export function scrollsSideways(): boolean {
  const before = window.scrollX;
  window.scrollTo(before + 200, window.scrollY);
  const moved = window.scrollX !== before;
  window.scrollTo(before, window.scrollY);
  return moved || document.documentElement.scrollWidth > document.documentElement.clientWidth;
}

/**
 * Drawn elements that share screen with something inside `by`, whichever of the two is on top:
 * words drawn over a white sheet are as unreadable as words under it.
 *
 * Asked of the browser's hit-testing, so a tilted or transformed `by` is judged by where it
 * really is and not by the box around it. A link or a button is tested over its whole box;
 * anything else over each line of its text, so the empty end of a heading's row does not count.
 * Nine points of each are tried.
 */
export function covered(selector: string, by: string): string[] {
  const out: string[] = [];
  const startX = window.scrollX;
  const startY = window.scrollY;
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    let areas: DOMRect[] = [];
    if (el.matches('a, button, summary')) {
      areas = [el.getBoundingClientRect()];
    } else {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node.textContent ?? '').trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        areas.push(...Array.from(range.getClientRects()));
      }
    }
    let hit = false;
    for (const area of areas) {
      for (const fx of [0.02, 0.5, 0.98]) {
        for (const fy of [0.1, 0.5, 0.9]) {
          const x = area.left + area.width * fx;
          const y = area.top + area.height * fy;
          if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
          if (document.elementsFromPoint(x, y).some((at) => !el.contains(at) && at.closest(by))) hit = true;
        }
      }
    }
    if (hit) out.push(label(el));
  }
  window.scrollTo({ left: startX, top: startY, behavior: 'instant' });
  return out;
}

/** Drawn elements that are not wholly inside the screen as it is scrolled now. */
export function outsideScreen(selector: string): string[] {
  const out: string[] = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.top < -0.5 || r.left < -0.5 || r.bottom > window.innerHeight + 0.5 || r.right > window.innerWidth + 0.5) out.push(label(el));
  }
  return out;
}

/** Drawn elements narrower or shorter than `min` pixels. */
export function smallerThan(selector: string, min: number): string[] {
  const out: string[] = [];
  for (const el of document.querySelectorAll(selector)) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < min - 0.5 || r.height < min - 0.5) out.push(label(el));
  }
  return out;
}

/** How many lines the first match's text takes. */
export function lineCount(selector: string): number {
  const el = document.querySelector(selector);
  if (!el) return 0;
  // Each text node's own line boxes: a range over the whole element would also give the boxes
  // of the blocks inside it, which are as tall as all their lines together.
  const middles: number[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node.textContent ?? '').trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of Array.from(range.getClientRects())) {
      if (r.width < 1 || r.height < 1) continue;
      const middle = r.top + r.height / 2;
      if (!middles.some((seen) => Math.abs(seen - middle) < r.height / 2)) middles.push(middle);
    }
  }
  return middles.length;
}
