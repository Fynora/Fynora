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
 */
export function sectionFaults(id: 'categories' | 'trust' | 'pricing'): string[] {
  const out: string[] = [];
  const section = document.getElementById(id);
  if (!section) return [`there is no #${id}`];
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;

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
  return out;
}
