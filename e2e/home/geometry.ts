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

export interface FilmQuestions {
  layout: 'wide' | 'compact' | 'oneColumn';
  /** The smallest text allowed on the screen, in px, outside the statement and on it. */
  minText: number;
  minStatementText: number;
  /** True at the film's last moment, when the bar must be whole and pressable. */
  atEnd: boolean;
  /** How far into the film the page is scrolled, in screens. Skip's place depends on it. */
  u: number;
  /** The step the film is at there: 0 Upload, 1 Check, 2 Sort, 3 See. The rail marks it. */
  step: number;
}

/**
 * Everything wrong with the film as it is drawn now, with the page scrolled somewhere inside it.
 *
 * The film fades one set of words out as the next comes in, so "drawn" here means clearly drawn:
 * at least half opaque, all the way up. Words fainter than that are on their way in or out.
 */
export function filmFaults(q: FilmQuestions): string[] {
  const out: string[] = [];
  const root = document.querySelector('[data-home-film]')!;
  const stage = root.querySelector<HTMLElement>('[data-stage]')!;
  const sheet = root.querySelector<HTMLElement>('[data-sheet]')!;
  const bar = root.querySelector('header')!.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const scale = Number(stage.style.getPropertyValue('--hf-k')) || 1;

  const strength = (el: Element): number => {
    let all = 1;
    for (let node: Element | null = el; node; node = node.parentElement) all *= Number(getComputedStyle(node).opacity);
    return all;
  };
  const clear = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    if (getComputedStyle(el).visibility !== 'visible') return false;
    return strength(el) >= 0.5;
  };
  const touching = (p: DOMRect, r: DOMRect): boolean =>
    Math.min(p.right, r.right) - Math.max(p.left, r.left) > 1 && Math.min(p.bottom, r.bottom) - Math.max(p.top, r.top) > 1;

  // 1. The words: on the screen, clear of the header, and not on each other.
  const words = Array.from(stage.querySelectorAll('h1, h2, h3, p, li, a, button, dt, dd')).filter(
    (el) => !sheet.contains(el) && !el.closest('.hf-sr, [data-detail-probe]') && clear(el),
  );
  // Between the headline leaving and the check's words arriving the statement has the screen to
  // itself, as in the mock-up. A screen with no words and next to no statement is an empty one.
  if (words.length === 0) {
    const s = sheet.getBoundingClientRect();
    const seen = Math.max(0, Math.min(s.bottom, height) - Math.max(s.top, bar.bottom));
    if (seen < height / 4) out.push(`the stage is empty: no words, and ${Math.round(seen)}px of the statement on a screen ${height}px tall`);
  }
  for (const el of words) {
    // On a small screen the two short promises under the buttons may be under the foot.
    const mayBeCut = q.layout !== 'wide' && !!el.closest('.hf-ticks');
    for (const r of boxes(el)) {
      if (r.left < -0.5 || r.right > width + 0.5) out.push(`off the side: ${label(el)}`);
      else if (r.bottom > height + 0.5 && !mayBeCut) out.push(`under the foot of the screen: ${label(el)}`);
      else if (r.top < bar.bottom - 0.5 && r.bottom > bar.top + 0.5 && r.right > bar.left && r.left < bar.right) out.push(`under the header: ${label(el)}`);
      else continue;
      break;
    }
  }
  const drawn = new Map(words.map((el) => [el, boxes(el)] as const));
  for (const one of words) {
    for (const two of words) {
      if (one === two || one.contains(two) || two.contains(one)) continue;
      if (!(one.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      if (drawn.get(one)!.some((p) => drawn.get(two)!.some((r) => touching(p, r)))) out.push(`words on words: ${label(one)} ON ${label(two)}`);
    }
  }

  // 2. The words and the statement: neither on the other. Asked of the browser's hit-testing, so
  // a tilted statement is judged by where it really is. A row counts by its paper (its face) and
  // by its own clear text; the sheet of paper behind the rows counts while it is still there.
  const paper = Number(getComputedStyle(sheet).getPropertyValue('--hf-paper') || '1');
  const isStatement = (at: Element): boolean => {
    if (at.matches('[data-face]')) return true;
    if (at.closest('[data-cell]')) return clear(at);
    return paper >= 0.5 && (at === sheet || !!at.closest('.hf-sheet-head, .hf-sheet-line, .hf-sheet-foot'));
  };
  for (const el of words) {
    let areas: DOMRect[] = [];
    if (el.matches('a, button')) areas = [el.getBoundingClientRect()];
    else {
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
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          if (document.elementsFromPoint(x, y).some((at) => !el.contains(at) && sheet.contains(at) && isStatement(at))) hit = true;
        }
      }
    }
    if (hit) out.push(`the statement and words share the screen: ${label(el)}`);
  }

  // 3. The statement's own text: whole, inside its row, and no category on an amount.
  //
  // Chromium on Linux, on an ordinary screen, draws every letter a whole number of pixels wide. A
  // number is then as wide at 11.7px as at 12.5px, and one that fits here can be cut there: CI's
  // first run of these checks found exactly that, at eleven sizes, and no run on a Mac could. So
  // the dates and numbers are also measured the way that browser draws them: each letter's width
  // per em is read off a very large copy, then rounded at the size the text really has. (Not the
  // names: letters in a word are moved closer in pairs, which this sum knows nothing about.)
  const perEm = new Map<string, number>();
  const ruler = document.createElement('span');
  ruler.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;white-space:pre;font-size:1000px;letter-spacing:0';
  document.body.appendChild(ruler);
  const inWholePixels = (el: HTMLElement): number => {
    const style = getComputedStyle(el);
    const face = [style.fontFamily, style.fontWeight, style.fontStyle, style.fontVariantNumeric, style.fontFeatureSettings];
    [ruler.style.fontFamily, ruler.style.fontWeight, ruler.style.fontStyle, ruler.style.fontVariantNumeric, ruler.style.fontFeatureSettings] = face;
    const size = parseFloat(style.fontSize);
    let sum = 0;
    for (const letter of el.textContent ?? '') {
      const key = `${face.join('|')}|${letter}`;
      let em = perEm.get(key);
      if (em === undefined) {
        ruler.textContent = letter;
        em = ruler.getBoundingClientRect().width / 1000;
        perEm.set(key, em);
      }
      sum += Math.round(em * size);
    }
    return sum;
  };
  const rows = Array.from(sheet.querySelectorAll('[data-row]'));
  rows.forEach((row, i) => {
    const face = row.querySelector('[data-face]')!.getBoundingClientRect();
    const cell = (name: string) => row.querySelector<HTMLElement>(`[data-cell="${name}"]`)!;
    for (const name of ['date', 'name', 'amount', 'balance']) {
      const el = cell(name);
      if (!clear(el)) continue;
      if (el.scrollWidth > el.clientWidth + 0.5) out.push(`row ${i}: the ${name} is cut (${el.scrollWidth} in ${el.clientWidth})`);
      else if (name !== 'name' && inWholePixels(el) > el.clientWidth + 0.5) out.push(`row ${i}: the ${name} is cut where letters are whole pixels wide (${inWholePixels(el)} in ${el.clientWidth})`);
      const r = el.getBoundingClientRect();
      if (r.top < face.top - 2 || r.bottom > face.bottom + 2 || r.left < face.left - 2 || r.right > face.right + 2) out.push(`row ${i}: the ${name} is outside its row`);
    }
    const tag = cell('tag');
    const amount = cell('amount');
    if (clear(tag) && clear(amount) && touching(tag.getBoundingClientRect(), amount.getBoundingClientRect())) out.push(`row ${i}: the category is on the amount`);
  });
  ruler.remove();

  // 4. Nothing too small to read. The stage may be drawn a little under full size.
  const tooSmall = new Set<string>();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !(node.textContent ?? '').trim() || el.closest('.hf-sr, [data-detail-probe]') || !clear(el)) continue;
    const size = parseFloat(getComputedStyle(el).fontSize) * scale;
    if (size < (sheet.contains(el) ? q.minStatementText : q.minText) - 0.01) tooSmall.add(`too small at ${size.toFixed(2)}px: ${label(el)}`);
  }
  out.push(...tooSmall);

  // 5. Links and buttons: within reach exactly while their words are on the screen.
  for (const el of stage.querySelectorAll('.hf-scene a[href], .hf-scene button')) {
    if (el.closest('[data-detail-probe]')) continue;
    const away = el.getAttribute('tabindex') === '-1';
    const faint = strength(el) < 0.01;
    if (faint && !away) out.push(`can be tabbed to while it is not on the screen: ${label(el)}`);
    if (clear(el) && away) out.push(`cannot be tabbed to while it is on the screen: ${label(el)}`);
    if (clear(el) && getComputedStyle(el).pointerEvents === 'none') out.push(`cannot be pressed while it is on the screen: ${label(el)}`);
  }

  // 6. At the end: the bar is whole, from edge to edge of its strip, and its names can be pressed.
  if (q.atEnd) {
    const strip = root.querySelector('[data-strip]')!.getBoundingClientRect();
    const faces = rows.map((row) => row.querySelector('[data-face]')!.getBoundingClientRect());
    const left = Math.min(...faces.map((r) => r.left));
    const right = Math.max(...faces.map((r) => r.right));
    if (Math.abs(left - strip.left) > 1.5 || Math.abs(right - strip.right) > 1.5) out.push(`the bar runs ${left.toFixed(1)} to ${right.toFixed(1)}, its strip ${strip.left.toFixed(1)} to ${strip.right.toFixed(1)}`);
    faces.forEach((r, i) => {
      if (r.top < strip.top - 1.5 || r.bottom > strip.bottom + 1.5) out.push(`row ${i} is not in the bar (${r.top.toFixed(1)} to ${r.bottom.toFixed(1)}, bar ${strip.top.toFixed(1)} to ${strip.bottom.toFixed(1)})`);
    });
    if (!stage.hasAttribute('data-bar-live')) out.push('the bar cannot be pressed yet');
    const names = Array.from(root.querySelectorAll('[data-scene="see"] .hf-legend button'));
    if (names.length !== 6 || names.some((el) => strength(el) < 0.99)) out.push('the names under the bar are not all there');
    for (const el of names) {
      const r = el.getBoundingClientRect();
      if (r.width < 43.5 && r.height < 43.5) out.push(`too small to press: ${label(el)}`);
    }
  }

  // 7. Skip. On a wide screen it comes with the foot row once the headline has left (from 0.2 of
  // a screen, whole by 0.5). On a smaller one the first screen's words and the statement use the
  // foot of the screen, and it comes once the statement lies flat (from 0.95, whole by 1). Before
  // that it is out of reach altogether; once whole it is on the screen, large enough to press, and
  // reachable. That it lies on no word and not on the statement or the bar is asked above, with
  // every other button. (The page comes to rest within a pixel of the moment asked for, so the
  // very moment it starts to come in is neither before nor after.)
  const skips = Array.from(stage.querySelectorAll<HTMLElement>('[data-foot] .hf-skip-part'));
  if (skips.length !== 1) out.push(`${skips.length} Skip buttons on the stage`);
  for (const skip of skips) {
    const [from, whole] = q.layout === 'wide' ? [0.2, 0.5] : [0.95, 1];
    const reachable = getComputedStyle(skip).visibility === 'visible' && getComputedStyle(skip).pointerEvents !== 'none';
    if (q.u < from - 0.005) {
      if (reachable) out.push('Skip is within reach before its place is clear');
    } else if (q.u >= whole) {
      const r = skip.getBoundingClientRect();
      if (!clear(skip) || strength(skip) < 0.99) out.push('Skip is not drawn');
      if (!reachable) out.push('Skip cannot be reached');
      if (r.width < 43.5 || r.height < 43.5) out.push(`Skip is too small to press: ${r.width.toFixed(1)} by ${r.height.toFixed(1)}`);
      if (r.left < -0.5 || r.right > width + 0.5 || r.bottom > height + 0.5 || r.top < bar.bottom) out.push(`Skip is not on the screen: ${[r.left, r.top, r.right, r.bottom].map((n) => n.toFixed(1)).join(' ')}`);
      // A press on its middle reaches it: nothing is drawn over it.
      if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') !== skip) out.push(`Skip is under ${label(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) ?? stage)}`);
    }
  }

  // 8. The rail: four buttons, Upload, Check, Sort, See. Only beside the words on a wide screen:
  // on a short wide screen and in one column it is not drawn at all, and what is not drawn is not
  // there for a keyboard or a screen reader either. Where it shows it comes with the foot row,
  // once the headline has left (from 0.2 of a screen, whole by 0.5), and from then on each button
  // is on the screen, tall enough to press, reachable, left to right in order, and one of them is
  // the current step: the one the film is at. The line of a step that has run is full, and of
  // one not yet begun is empty. That no word touches a button is asked above, with every other
  // button.
  const rail = Array.from(stage.querySelectorAll<HTMLElement>('[data-foot] [data-rail]'));
  if (rail.length !== 4) out.push(`${rail.length} rail buttons on the stage`);
  if (q.layout !== 'wide') {
    for (const el of rail) if (el.getClientRects().length > 0) out.push(`the rail is drawn in a layout that has none: ${label(el)}`);
  } else {
    const reachable = (el: Element): boolean => getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).pointerEvents !== 'none';
    if (q.u < 0.2 - 0.005) {
      for (const el of rail) if (reachable(el)) out.push(`within reach before the headline has left: ${label(el)}`);
    } else if (q.u >= 0.5) {
      rail.forEach((el, i) => {
        const r = el.getBoundingClientRect();
        if (!clear(el) || strength(el) < 0.99) out.push(`not drawn: rail ${label(el)}`);
        if (!reachable(el)) out.push(`cannot be reached: rail ${label(el)}`);
        if (r.width < 43.5 || r.height < 43.5) out.push(`too small to press: rail ${label(el)}, ${r.width.toFixed(1)} by ${r.height.toFixed(1)}`);
        if (r.left < -0.5 || r.right > width + 0.5 || r.bottom > height + 0.5 || r.top < bar.bottom) out.push(`not on the screen: rail ${label(el)}`);
        if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') !== el) out.push(`rail ${label(el)} is under ${label(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) ?? stage)}`);
        const next = rail[i + 1]?.getBoundingClientRect();
        if (next && next.left < r.right - 0.5) out.push(`rail ${label(el)} is not to the left of the next step`);
        // The line: full for a step that has run, empty for one not begun.
        const line = el.querySelector('i');
        const run = line ? new DOMMatrixReadOnly(getComputedStyle(line).transform).a : Number.NaN;
        if (i < q.step && Math.abs(run - 1) > 0.01) out.push(`rail ${label(el)} has run, and its line is ${run.toFixed(2)} full`);
        if (i > q.step && Math.abs(run) > 0.01) out.push(`rail ${label(el)} has not begun, and its line is ${run.toFixed(2)} full`);
      });
      const current = rail.map((el) => el.getAttribute('aria-current'));
      const want = rail.map((_, i) => (i === q.step ? 'step' : null));
      if (current.join() !== want.join()) out.push(`the rail's current step is [${current.join()}], and the film is at step ${q.step}`);
    }
  }
  return out;
}

/**
 * The sections after the film, with the film on and one of them brought onto the screen: what
 * their own movement must never leave a visitor looking at. Runs in the page.
 *
 * - categories: each row of names is one line, covers the screen from edge to edge, and is moving.
 * - any section: a heading that is on the screen is not held down out of sight.
 * - trust: a line that has crossed the screen is in place and struck; no word of the reason is
 *   too faint to read, and all are lit once the paragraph is high on the screen.
 * - pricing: a card that is well onto the screen is there to be read.
 * - features (the months), `at` of the way through their pin: no card is cut off or under the
 *   header, the heading is on no card, Skip is there and on no card; the pin starts with the first
 *   card whole and ends with the last whole and every category filled in. Where the months are
 *   not pinned they are the plain grid.
 * - more-features (the block the Features link opens): seven tiles, each drawn whole inside the
 *   screen with its name, its sentence and anything drawn under them inside it and not on top of
 *   one another; no two tiles overlap, every row of tiles fills the grid from edge to edge at one
 *   height, no budget bar is wider than its row, and the one link is tall enough to press. A tile
 *   is never drawn further than 48px below where it stands, and one that has reached the screen
 *   has come up whole; bars on the screen are not held empty. Tiles take up to a second to come
 *   up, so ask until the answer is clean.
 * - final (the ending), at the end of its pin: the paper is whole, the heading is up, the button
 *   is on the screen and can be pressed.
 * - ask-fyn, with question `at` brought to the middle of the screen (-1: none asked yet): the
 *   phone is whole, on the screen and clear of the header, with its name and its box to type in;
 *   it shows that question and its whole answer between them, the ones asked before it fainter
 *   above it, and none of those after it. Where the questions are a list, every answer is shown
 *   under its own question.
 */
export function sectionFaults(id: 'categories' | 'trust' | 'pricing' | 'features' | 'more-features' | 'final' | 'ask-fyn', at = 0): string[] {
  const out: string[] = [];
  const section = document.getElementById(id);
  if (!section) return [`there is no #${id}`];
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;

  if (id === 'more-features') {
    const grid = section.querySelector<HTMLElement>('.hf-more-grid');
    const tiles = [...section.querySelectorAll<HTMLElement>('[data-tile]')];
    if (!grid || tiles.length !== 7) return [...out, `${tiles.length} tiles, not 7, or no grid for them`];
    const edge = grid.getBoundingClientRect();
    // A tile that waits below the screen, or is on its way up, is drawn below where it stands.
    // `drawn` is where it is on the screen, `boxes` where it stands in the grid: the same box,
    // moved back up.
    const drawn = tiles.map((tile) => tile.getBoundingClientRect());
    const lifts = tiles.map((tile) => new DOMMatrixReadOnly(getComputedStyle(tile).transform).m42);
    const boxes = drawn.map((box, i) => new DOMRect(box.x, Math.round((box.y - lifts[i]) * 100) / 100, box.width, box.height));
    const name = (i: number) => `the ${tiles[i].getAttribute('data-tile')} tile`;
    tiles.forEach((tile, i) => {
      const box = drawn[i];
      if (box.width < 1 || box.height < 1) return void out.push(`${name(i)} is not drawn`);
      if (box.left < -0.5 || box.right > vw + 0.5) out.push(`${name(i)} runs off the side of the screen`);
      const opacity = Number(getComputedStyle(tile).opacity);
      if (lifts[i] < -0.5 || lifts[i] > 48.5) out.push(`${name(i)} is drawn ${lifts[i].toFixed(0)}px from where it stands`);
      // A tile that has reached the screen (tileSeen: its top more than 8% up it) has come up.
      if (boxes[i].top < vh * 0.92 - 1 && (opacity < 0.999 || Math.abs(lifts[i]) > 0.5)) {
        out.push(`${name(i)} stands ${boxes[i].top.toFixed(0)}px down a ${vh}px screen and is at ${opacity} of its strength, ${lifts[i].toFixed(0)}px low`);
      }
      const parts = [...tile.querySelectorAll<HTMLElement>('h3, p, li, a, b, i')];
      if (!tile.querySelector('h3') || !tile.querySelector('p')) out.push(`${name(i)} has no name or no sentence`);
      for (const part of parts) {
        const inner = part.getBoundingClientRect();
        // A budget bar that waits to fill is drawn with no width: its own width is what counts.
        if ((part.tagName === 'I' ? part.offsetWidth : inner.width) < 1 || inner.height < 1) out.push(`${name(i)}: <${part.tagName.toLowerCase()}> is not drawn`);
        if (inner.left < box.left - 0.5 || inner.right > box.right + 0.5 || inner.top < box.top - 0.5 || inner.bottom > box.bottom + 0.5) {
          out.push(`${name(i)}: <${part.tagName.toLowerCase()}> "${(part.textContent ?? '').trim().slice(0, 20)}" reaches outside it`);
        }
        if (part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline') out.push(`${name(i)}: "${(part.textContent ?? '').trim().slice(0, 20)}" is cut off`);
      }
      // The name and the sentence of a tile are never on top of its sample rows or its link.
      const blocks = ([...tile.children] as HTMLElement[]).map((child) => child.getBoundingClientRect());
      blocks.forEach((a, n) => {
        if (n > 0 && a.top < blocks[n - 1].bottom - 0.5) out.push(`${name(i)}: its parts overlap`);
      });
      for (let j = i + 1; j < tiles.length; j++) {
        const [one, other] = [boxes[i], boxes[j]];
        if (one.left < other.right - 0.5 && other.left < one.right - 0.5 && one.top < other.bottom - 0.5 && other.top < one.bottom - 0.5) out.push(`${name(i)} and ${name(j)} overlap`);
      }
    });
    // Every row of tiles runs from one edge of the grid to the other: no cell is left empty.
    const rows = new Map<number, DOMRect[]>();
    for (const box of boxes) rows.set(Math.round(box.top), [...(rows.get(Math.round(box.top)) ?? []), box]);
    for (const [top, row] of rows) {
      const left = Math.min(...row.map((box) => box.left));
      const right = Math.max(...row.map((box) => box.right));
      if (Math.abs(left - edge.left) > 1 || Math.abs(right - edge.right) > 1) out.push(`the row of tiles at ${top} leaves a gap: it runs from ${left.toFixed(0)} to ${right.toFixed(0)}, the grid from ${edge.left.toFixed(0)} to ${edge.right.toFixed(0)}`);
      // Within half a pixel: a tile that is still coming up is reported a hair shorter or taller
      // than it stands (WebKit, 172.4995 for 172.5), which whole numbers would call two heights.
      const heights = row.map((box) => box.height);
      if (Math.max(...heights) - Math.min(...heights) > 0.5) out.push(`the tiles of the row at ${top} are not one height: ${heights.map((h) => h.toFixed(2)).join(', ')}`);
    }
    // A bar is never wider than its row (its own width: while it fills it is drawn shorter), the
    // bars are not held empty once they are on the screen, and the link is tall enough for a finger.
    for (const bar of section.querySelectorAll<HTMLElement>('.hf-more-bars i')) {
      const row = bar.parentElement!.offsetWidth;
      if (bar.offsetWidth < 4 || bar.offsetWidth > row - 2) out.push(`a budget bar is ${bar.offsetWidth}px wide in a row of ${row}px`);
    }
    const bars = section.querySelector<HTMLElement>('.hf-more-bars');
    if (bars?.getAttribute('data-fill') === 'wait' && bars.getBoundingClientRect().top < vh * 0.88 - 1) out.push('the budget bars are on the screen and still held empty');
    const link = section.querySelector<HTMLElement>('a');
    if (!link || link.getBoundingClientRect().height < 44) out.push('the converter link is under 44px tall, or missing');
  }

  if (id === 'categories') {
    const rows = [...section.querySelectorAll<HTMLElement>('[data-drift]')];
    if (rows.length !== 2) out.push(`${rows.length} rows of names, not 2`);
    rows.forEach((row, i) => {
      const names = [...row.children] as HTMLElement[];
      if (names.some((name) => name.getClientRects().length === 0)) out.push(`row ${i}: a name is not drawn`);
      const lines = new Set(names.filter((name) => name.getClientRects().length > 0).map((name) => Math.round(name.getBoundingClientRect().top)));
      if (lines.size !== 1) out.push(`row ${i} of names is on ${lines.size} lines`);
      const box = row.getBoundingClientRect();
      if (box.left > 0.5 || box.right < vw - 0.5) out.push(`row ${i} leaves the screen bare: it runs from ${box.left.toFixed(0)} to ${box.right.toFixed(0)} of ${vw}`);
      if (!row.style.transform) out.push(`row ${i} of names is not moving`);
    });
    if (rows.length === 2 && rows[0].getBoundingClientRect().bottom > rows[1].getBoundingClientRect().top + 1) out.push('the two rows of names overlap');
  }

  for (const heading of document.querySelectorAll<HTMLElement>('[data-home-film] h2[data-split]')) {
    const box = heading.getBoundingClientRect();
    const seen = Math.min(box.bottom, vh) - Math.max(box.top, 0);
    if (box.height > 0 && seen >= box.height * 0.5 && heading.getAttribute('data-rise') === 'wait') {
      out.push(`"${heading.getAttribute('aria-label')}" is on the screen and held down`);
    }
  }

  if (id === 'trust') {
    for (const line of section.querySelectorAll<HTMLElement>('[data-never]')) {
      const box = line.getBoundingClientRect();
      if (box.top > vh * 0.44 || box.bottom < 0) continue;
      const name = (line.textContent ?? '').trim().slice(0, 24);
      if (Math.abs(new DOMMatrixReadOnly(getComputedStyle(line).transform).e) > 0.5) out.push(`"${name}" has crossed the screen and is not in place`);
      const struck = getComputedStyle(line.querySelector('span')!).getPropertyValue('--hf-struck').trim();
      if (struck !== '' && Number(struck) < 0.999) out.push(`"${name}" has crossed the screen and is struck only ${struck}`);
      if (box.left < -0.5 || box.right > vw + 0.5) out.push(`"${name}" reaches off the screen`);
    }
    // The reason: no word is ever too faint to read, and once the paragraph is a quarter of the
    // way down the screen or higher, every word is lit.
    const reason = section.querySelector<HTMLElement>('.hf-why');
    if (reason) {
      const high = reason.getBoundingClientRect().top <= vh * 0.25;
      const strengths = [...reason.querySelectorAll(':scope > span')].map((word) => Number(getComputedStyle(word).opacity));
      if (strengths.length === 0) out.push('the reason is not drawn word by word');
      if (strengths.some((s) => s < 0.25)) out.push(`a word of the reason is too faint to read (${Math.min(...strengths)})`);
      if (high && strengths.some((s) => s < 0.999)) out.push(`the reason is high on the screen and not all lit (${Math.min(...strengths)})`);
    }
  }

  if (id === 'pricing') {
    const plans = section.querySelector('.hf-plans');
    const cards = [...section.querySelectorAll<HTMLElement>('.hf-plan')];
    if (!plans || cards.length === 0) return [...out, 'there are no plan cards'];
    const top = plans.getBoundingClientRect().top;
    if (top > vh * 0.4) out.push(`the cards start ${top.toFixed(0)}px down a screen ${vh}px tall: they were not brought far enough to judge`);
    else {
      // One above the other, a card comes in as it reaches the screen itself, so one lower down
      // may still be on its way. A card whose top is in the upper two fifths of the screen is in.
      for (const card of cards) {
        const box = card.getBoundingClientRect();
        if (box.top > vh * 0.4 || box.bottom < 0) continue;
        const opacity = Number(getComputedStyle(card).opacity);
        if (opacity < 0.999) out.push(`the ${card.getAttribute('data-plan')} card is on the screen at ${opacity} of its strength`);
      }
    }
  }

  if (id === 'features') {
    const cards = [...section.querySelectorAll<HTMLElement>('[data-month]')];
    const head = section.querySelector('.hf-pin > .hf-wrap');
    const track = section.querySelector<HTMLElement>('[data-months]');
    const skip = section.querySelector<HTMLElement>('.hf-skip-part');
    if (cards.length !== 6 || !head || !track) return [...out, `${cards.length} month cards, not 6, or no heading over them`];
    const header = document.querySelector('[data-home-film] header')?.getBoundingClientRect().bottom ?? 0;
    const name = (card: Element) => `month ${card.getAttribute('data-month')}`;

    if (!section.hasAttribute('data-pinned')) {
      // Flat: the plain page's grid, every category filled in, and nothing to skip.
      for (const card of cards) {
        const box = card.getBoundingClientRect();
        if (card.hasAttribute('data-off')) out.push(`${name(card)} is not filled in, though the months are not pinned`);
        if (box.left < -0.5 || box.right > vw + 0.5) out.push(`${name(card)} runs off the side of the screen`);
      }
      if (getComputedStyle(track).transform !== 'none') out.push('the row of months is moved, though the months are not pinned');
      if (skip && getComputedStyle(skip).display !== 'none') out.push('Skip is shown, though nothing is pinned');
      return out;
    }

    const pinTop = section.querySelector('.hf-pin')!.getBoundingClientRect().top;
    if (Math.abs(pinTop) > 1) out.push(`the pinned months are ${pinTop.toFixed(0)}px from the top of the screen`);
    const headBox = head.getBoundingClientRect();
    if (headBox.top < header - 0.5) out.push(`the heading is under the header by ${(header - headBox.top).toFixed(0)}px`);
    const size = new DOMMatrixReadOnly(getComputedStyle(track).transform).a;
    if (size < 0.84 - 0.001 || size > 1.001) out.push(`the months are drawn at ${size.toFixed(3)} of full size`);
    if (Number(getComputedStyle(track).opacity) < 0.999) out.push('the pinned months are not at full strength');
    const skipBox = skip && getComputedStyle(skip).display !== 'none' && getComputedStyle(skip).visibility === 'visible' ? skip.getBoundingClientRect() : null;
    if (!skipBox || skipBox.width < 43.5 || skipBox.height < 43.5) out.push('Skip is missing from the pinned months, or smaller than 44px');
    else if (skipBox.left < -0.5 || skipBox.right > vw + 0.5 || skipBox.bottom > vh + 0.5) out.push('Skip is off the screen');
    for (const card of cards) {
      const box = card.getBoundingClientRect();
      if (box.top < header - 0.5) out.push(`${name(card)} is under the header by ${(header - box.top).toFixed(0)}px`);
      if (box.bottom > vh + 0.5) out.push(`${name(card)} is cut off at the foot of the screen by ${(box.bottom - vh).toFixed(0)}px`);
      if (box.top < headBox.bottom - 0.5) out.push(`the heading is on ${name(card)}`);
      if (skipBox && box.bottom > skipBox.top + 0.5 && box.right > skipBox.left + 0.5 && box.left < skipBox.right - 0.5) out.push(`Skip is on ${name(card)}`);
    }
    // The pin starts with the first card whole and nothing filled in, and ends with the last
    // card whole and everything filled in.
    const whole = (card: HTMLElement) => card.getBoundingClientRect().left >= -0.5 && card.getBoundingClientRect().right <= vw + 0.5;
    const blank = cards.filter((card) => card.hasAttribute('data-off')).length;
    if (at === 0) {
      if (!whole(cards[0])) out.push('the first month is not whole on the screen at the start of the pin');
      if (blank !== 6) out.push(`${6 - blank} categories are filled in at the start of the pin`);
    }
    if (at === 1) {
      if (!whole(cards[5])) out.push('the last month is not whole on the screen at the end of the pin');
      if (blank !== 0) out.push(`${blank} categories are still empty at the end of the pin`);
      for (const card of cards) {
        const category = card.querySelector('.hf-month-category')!;
        if (category.getBoundingClientRect().height < 30) out.push(`the category of ${name(card)} is not facing the visitor at the end of the pin`);
        if (Number(getComputedStyle(card.querySelector('.hf-month-note')!).opacity) < 0.999) out.push(`the note of ${name(card)} is faint at the end of the pin`);
      }
    }
  }

  if (id === 'final') {
    const flood = section.querySelector<HTMLElement>('[data-flood]');
    const button = flood?.querySelector('a');
    const heading = flood?.querySelector('h2');
    if (!flood || !button || !heading) return [...out, 'the ending has no paper, heading or button'];
    const header = document.querySelector('[data-home-film] header')?.getBoundingClientRect().bottom ?? 0;
    // Judged at the end of the pin, or with the button brought onto the screen where nothing is pinned.
    if (heading.getAttribute('data-rise') === 'wait') out.push('the last heading is still held down');
    const clip = getComputedStyle(flood).clipPath;
    if (clip !== 'none') out.push(`the paper is not whole: ${clip}`);
    const box = button.getBoundingClientRect();
    if (box.top < header - 0.5 || box.bottom > vh + 0.5 || box.left < -0.5 || box.right > vw + 0.5) {
      out.push(`the last button is not whole on the screen: ${box.left.toFixed(0)},${box.top.toFixed(0)} to ${box.right.toFixed(0)},${box.bottom.toFixed(0)}`);
    } else {
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!hit || !button.contains(hit)) out.push('the last button is covered');
    }
    const headBox = heading.getBoundingClientRect();
    if (section.hasAttribute('data-pinned') && (headBox.top < header - 0.5 || headBox.bottom > box.top + 0.5)) out.push('the last heading is under the header or on the button');
  }

  if (id === 'ask-fyn') {
    const list = section.querySelector<HTMLElement>('.hf-questions');
    const questions = [...section.querySelectorAll<HTMLElement>('.hf-question')];
    const frame = list?.querySelector<HTMLElement>('.hf-phone');
    if (!list || !frame || questions.length !== 4) return [...out, 'there are not four questions and a phone frame'];
    const header = document.querySelector('[data-home-film] header')?.getBoundingClientRect().bottom ?? 0;
    const drawn = (el: Element | null) => !!el && getComputedStyle(el).display !== 'none';
    const strength = (el: Element) => Number(getComputedStyle(el).opacity);
    const turns = questions.map((question, i) => (question.hasAttribute('data-turn') ? i : -1)).filter((i) => i >= 0);

    if (list.hasAttribute('data-chat')) {
      // One column: the whole conversation inside the phone, each question on the right with its
      // answer under it on the left. A question that has come up the screen is said, and stays.
      const phone = frame.getBoundingClientRect();
      if (list.hasAttribute('data-phone')) out.push('the questions are marked as a chat and as beside a phone at once');
      if (!drawn(frame) || phone.height < 300) out.push('the phone frame is not drawn round the chat');
      if (phone.left < -0.5 || phone.right > vw + 0.5) out.push('the phone runs off the side of the screen');
      if (phone.width > 304.5) out.push(`the phone is ${phone.width.toFixed(0)}px wide`);
      // The chat is between the phone's name and its box to type in.
      const name = frame.querySelector('b')?.getBoundingClientRect();
      const field = frame.querySelector('span')?.getBoundingClientRect();
      if (!name || !field || name.height < 10 || field.height < 20) out.push('the phone’s name or its box to type in is not drawn');
      for (const [what, part] of [['name', name], ['box to type in', field]] as const) {
        if (part && (part.top < phone.top + 8 || part.bottom > phone.bottom - 8 || part.left < phone.left + 8 || part.right > phone.right - 8)) out.push(`the phone’s ${what} is not inside the phone`);
      }

      if (list.hasAttribute('data-fit')) {
        // The phone that fits: no taller than the screen has under the header, and whole on the
        // screen for as long as its track holds it. The newest question is at the foot of its
        // screen with its answer; those before it stand above, fainter; the rest are not drawn.
        const track = list.getBoundingClientRect();
        if (phone.height > vh - header + 0.5) out.push(`the phone is ${phone.height.toFixed(0)}px tall, and the screen has ${(vh - header).toFixed(0)}px under the header`);
        const stays = phone.top > track.top + 0.5 && phone.bottom < track.bottom - 0.5;
        if (stays && (phone.top < header - 0.5 || phone.bottom > vh + 0.5)) out.push(`the phone stays at ${phone.top.toFixed(0)} to ${phone.bottom.toFixed(0)}: not whole on the screen under the header`);
        if (questions.some((question) => question.hasAttribute('data-said'))) out.push('a question of the phone that fits is marked as said');
        if (turns.length > 1) out.push('more than one question is the newest');
        const turn = turns.length === 1 ? turns[0] : -1;
        // A question the keyboard is on. One pressed with a mouse or a finger may keep the focus in
        // some browsers, and is not held: the questions after it must still come.
        const held = questions.findIndex((question) => question.contains(document.activeElement) && !!document.activeElement?.matches(':focus-visible'));
        if (turn < 0 && phone.bottom <= vh + 0.5 && track.bottom > 0) out.push('the whole phone is on the screen and nothing has been asked');
        if (held >= 0 && turn !== held) out.push(`question ${held} has the keyboard and question ${turn} is the newest`);
        const floor = field ? field.top : phone.bottom - 89;
        let under = Number.NEGATIVE_INFINITY;
        questions.forEach((question, i) => {
          const button = question.querySelector<HTMLElement>('button')!;
          const reply = question.querySelector<HTMLElement>('p')!;
          const asked = button.getBoundingClientRect();
          const box = reply.getBoundingClientRect();
          const faintest = Math.min(strength(button), strength(reply));
          const strongest = Math.max(strength(button), strength(reply));
          if (drawn(question.querySelector('.hf-me'))) out.push(`question ${i} is said twice in the phone`);
          if (i > turn) {
            if (strongest > 0.001) out.push(`question ${i} shows before it has been asked`);
            if (question.hasAttribute('data-old')) out.push(`question ${i} is marked as an earlier one, after the newest`);
            return;
          }
          if (asked.height < 43.5) out.push(`question ${i} is ${asked.height.toFixed(0)}px tall: too small to press`);
          if (box.height < 20) out.push(`answer ${i} is not drawn in the phone`);
          if (asked.top < under + 8) out.push(`question ${i} is on what stands above it in the phone`);
          if (box.top < asked.bottom - 0.5) out.push(`answer ${i} is on its question in the phone`);
          under = box.bottom;
          for (const [what, part] of [['question', asked], ['answer', box]] as const) {
            if (part.left < phone.left + 8 || part.right > phone.right - 8) out.push(`${what} ${i} is not inside the phone: ${part.left.toFixed(0)} to ${part.right.toFixed(0)}`);
          }
          if (asked.right < box.right - 0.5 || asked.left < box.left - 0.5) out.push(`question ${i} is not to the right of its answer`);
          for (const [what, el] of [['question', button], ['answer', reply]] as const) {
            if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) out.push(`${what} ${i} is cut off in its bubble`);
          }
          if (i === turn) {
            if (faintest < 0.999) out.push(`question ${i} is the newest and is faint`);
            // Clear of the fade under the phone's name, and of its field.
            if (asked.top < phone.top + 127.5) out.push(`the newest question starts ${(asked.top - phone.top).toFixed(0)}px down the phone: in the fade under its name`);
            if (box.bottom > floor - 8) out.push('the newest answer runs on to the phone’s box to type in');
            // What a press would land on, in the middle of the question.
            const hit = document.elementFromPoint(asked.left + asked.width / 2, asked.top + asked.height / 2);
            if (stays && hit !== button && !button.contains(hit)) out.push(`a press on the newest question would land on ${hit ? hit.tagName.toLowerCase() : 'nothing'}`);
          } else {
            if (!question.hasAttribute('data-old')) out.push(`question ${i} is before the newest and is not marked as an earlier one`);
            if (strongest > 0.7 || faintest < 0.4) out.push(`question ${i} is an earlier one and is drawn at ${faintest} to ${strongest}`);
          }
        });
        return out;
      }

      if (turns.length > 0) out.push('a question is marked as the phone’s one answer, though the chat shows them all');
      let foot = name ? name.bottom : phone.top + 40;
      questions.forEach((question, i) => {
        const button = question.querySelector<HTMLElement>('button')!;
        const reply = question.querySelector<HTMLElement>('p')!;
        const asked = button.getBoundingClientRect();
        const box = reply.getBoundingClientRect();
        if (drawn(question.querySelector('.hf-me'))) out.push(`question ${i} is said twice in the chat`);
        if (asked.height < 43.5) out.push(`question ${i} is ${asked.height.toFixed(0)}px tall: too small to press`);
        if (box.height < 20) out.push(`answer ${i} is not drawn in the chat`);
        if (asked.top < foot - 0.5) out.push(`question ${i} is on what stands above it in the chat`);
        if (box.top < asked.bottom - 0.5) out.push(`answer ${i} is on its question in the chat`);
        foot = box.bottom;
        for (const [name, part] of [['question', asked], ['answer', box]] as const) {
          if (part.left < phone.left + 8 || part.right > phone.right - 8) out.push(`${name} ${i} is not inside the phone: ${part.left.toFixed(0)} to ${part.right.toFixed(0)}`);
        }
        if (asked.right < box.right - 0.5 || asked.left < box.left - 0.5) out.push(`question ${i} is not to the right of its answer`);
        for (const [name, el] of [['question', button], ['answer', reply]] as const) {
          if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) out.push(`${name} ${i} is cut off in its bubble`);
        }
        const said = question.hasAttribute('data-said') || question.contains(document.activeElement);
        const shown = Math.min(strength(button), strength(reply));
        const hidden = Math.max(strength(button), strength(reply));
        if (said && shown < 0.999) out.push(`question ${i} has been said and is faint`);
        if (!said && hidden > 0.001) out.push(`question ${i} shows before it has been said`);
        if (!said && asked.top <= vh * 0.86 - 2) out.push(`question ${i} is ${asked.top.toFixed(0)}px down the screen and has not been said`);
      });
      if (foot > (field ? field.top : phone.bottom - 8)) out.push('the last answer runs on to the phone’s box to type in');
      return out;
    }

    if (!list.hasAttribute('data-phone')) {
      // The plain page's list: no phone, and every answer under its own question.
      if (drawn(frame)) out.push('the phone frame is drawn, though the questions are a list');
      if (turns.length > 0) out.push('a question is marked as the phone’s, though there is no phone');
      questions.forEach((question, i) => {
        const button = question.querySelector('button')!.getBoundingClientRect();
        const reply = question.querySelector<HTMLElement>('.hf-fyn')!;
        const box = reply.getBoundingClientRect();
        if (!drawn(reply) || strength(reply) < 0.999 || box.height < 20) out.push(`answer ${i} is not shown in the list`);
        if (drawn(question.querySelector('.hf-me'))) out.push(`question ${i} is said twice in the list`);
        if (box.top < button.bottom - 0.5) out.push(`answer ${i} is on its question`);
        if (box.left < -0.5 || box.right > vw + 0.5) out.push(`answer ${i} runs off the side of the screen`);
      });
      return out;
    }

    // The phone: `at` is the question that was brought to the middle of the screen.
    const phone = frame.getBoundingClientRect();
    if (!drawn(frame) || phone.height < 300) out.push('the phone frame is not drawn');
    // Before the first question is asked the phone is still coming up the screen with the section.
    if (at >= 0 && phone.top < header - 0.5) out.push(`the phone is under the header by ${(header - phone.top).toFixed(0)}px`);
    if (at >= 0 && phone.bottom > vh + 0.5) out.push(`the phone is cut off at the foot of the screen by ${(phone.bottom - vh).toFixed(0)}px`);
    if (phone.left < -0.5 || phone.right > vw + 0.5) out.push('the phone runs off the side of the screen');
    if (at < 0 ? turns.length > 0 : turns.length !== 1 || turns[0] !== at) out.push(`the phone's newest question is ${turns.join(' and ') || 'none'}, not ${at < 0 ? 'none' : at}`);
    // Its name at the top of its screen and its box to type in at the foot: the chat is between them.
    const name = frame.querySelector('b')?.getBoundingClientRect();
    const field = frame.querySelector('span')?.getBoundingClientRect();
    if (!name || !field || name.height < 10 || field.height < 20) out.push('the phone’s name or its box to type in is not drawn');
    for (const [what, part] of [['name', name], ['box to type in', field]] as const) {
      if (part && (part.top < phone.top + 8 || part.bottom > phone.bottom - 8 || part.left < phone.left + 8 || part.right > phone.right - 8)) out.push(`the phone’s ${what} is not inside the phone`);
    }
    // The phone is turned, so what stands on what inside it is asked of the layout, not of the
    // boxes on the screen: the four answers lie in boxes of one size in one place.
    const newest = questions[at]?.querySelector<HTMLElement>('.hf-me');
    const lower = (el: HTMLElement) => el.offsetTop + el.offsetHeight;
    questions.forEach((question, i) => {
      const said = question.querySelector<HTMLElement>('.hf-me')!;
      const reply = question.querySelector<HTMLElement>('.hf-fyn')!;
      if (i > at) {
        if (strength(said) > 0.001 || strength(reply) > 0.001) out.push(`answer ${i} shows in the phone before its question is asked`);
        return;
      }
      if (i < at) {
        // Asked before: it stays, fainter, above the newest.
        for (const [what, el] of [['question', said], ['answer', reply]] as const) {
          const faint = strength(el);
          if (faint < 0.44 || faint > 0.46) out.push(`earlier ${what} ${i} is drawn at ${faint} in the phone, not faintly`);
        }
        const up = Number.parseFloat(question.querySelector<HTMLElement>('p')!.style.getPropertyValue('--hf-up'));
        if (!(up < 0)) out.push(`earlier answer ${i} is not moved up in the phone`);
        if (newest && lower(reply) + up > newest.offsetTop - 8) out.push(`earlier answer ${i} is on the newest question in the phone`);
        if (lower(said) > reply.offsetTop + 0.5) out.push(`earlier question ${i} is on its answer in the phone`);
        return;
      }
      if (strength(said) < 0.999 || strength(reply) < 0.999) out.push(`answer ${i} is faint in the phone`);
      if (name && said.getBoundingClientRect().top < name.bottom - 2) out.push(`question ${i} is on the phone’s name`);
      if (field && reply.getBoundingClientRect().bottom > field.top + 2) out.push(`answer ${i} is on the phone’s box to type in`);
      for (const [name, el] of [['the question', said], ['the answer', reply]] as const) {
        const box = el.getBoundingClientRect();
        if (box.height < 20) out.push(`${name} ${i} is not drawn in the phone`);
        if (box.top < phone.top + 40 || box.bottom > phone.bottom - 8 || box.left < phone.left + 8 || box.right > phone.right - 8) {
          out.push(`${name} ${i} is not inside the phone: ${box.left.toFixed(0)},${box.top.toFixed(0)} to ${box.right.toFixed(0)},${box.bottom.toFixed(0)}`);
        }
        // Every line of it is inside its bubble.
        if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) out.push(`${name} ${i} is cut off in its bubble`);
      }
      if (lower(said) > reply.offsetTop + 0.5) out.push(`question ${i} is on its answer in the phone`);
      const button = question.querySelector('button')!.getBoundingClientRect();
      if (button.right > phone.left + 0.5) out.push(`question ${i} runs under the phone`);
      if (button.left < -0.5) out.push(`question ${i} runs off the side of the screen`);
    });
  }
  return out;
}
