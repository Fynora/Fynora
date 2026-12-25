import { expect, test, type Page, type Route } from '@playwright/test';
import { open, ROOT } from './open';

/**
 * What the home page asks a visitor's browser for before it shows anything, and what it
 * shows meanwhile. Two things measured on a slow phone and line (measure.spec.ts) are held here:
 * the rupee sign brings no wide font file with it, and the first paint does not wait for the app's
 * whole stylesheet. The page file carries the rules it can use (frontend/scripts/firstPaintCss.mjs)
 * and links the full stylesheet at its end.
 */

/** The app's one stylesheet, as the build names it. */
const FULL_STYLESHEET = /\/assets\/index-[^/]*\.css$/;

/** Holds the full stylesheet back until the returned function is called. */
async function holdStylesheet(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  await page.route(FULL_STYLESHEET, async (route) => {
    asked += 1;
    await held;
    await route.continue().catch(() => {});
  });
  return { release, asked: () => asked };
}

test.describe('the rupee sign', () => {
  test('brings no wide font file with it, and is drawn from files of its own', async ({ page }) => {
    const fonts: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.endsWith('.woff2')) fonts.push(path);
    });
    const { problems } = await open(page);
    expect(problems).toEqual([]);

    // The file a browser fetched for the sign alone, for every weight the sign is set in.
    expect(fonts.filter((path) => path.includes('latin-ext'))).toEqual([]);
    expect(fonts.filter((path) => path.includes('inter-rupee-')).length).toBeGreaterThan(0);
    expect(fonts.filter((path) => path.includes('manrope-rupee-')).length).toBeGreaterThan(0);

    // The letters come from the files the home page before this one fetched, and one more: the 700 weight
    // of the heading font. Each further weight is some 14 to 24 KB begun before first paint.
    const letters = fonts.filter((path) => !path.includes('-rupee-')).map((path) => /\/assets\/(\w+-latin-\d+)-normal-/.exec(path)?.[1] ?? path);
    expect([...new Set(letters)].sort()).toEqual(['inter-latin-400', 'inter-latin-600', 'inter-latin-700', 'manrope-latin-700', 'manrope-latin-800']);

    const loaded = await page.evaluate(() =>
      [...document.fonts].filter((font) => font.family.includes('Rupee') && font.status === 'loaded').map((font) => font.unicodeRange),
    );
    expect(loaded.length).toBeGreaterThan(0);
    for (const range of loaded) expect(range.toUpperCase()).toBe('U+20B9');

    // Both families answer for the sign, in a weight the page sets it in.
    const sign = await page.evaluate(async () => {
      const ready = await Promise.all([document.fonts.load("400 16px 'Inter Rupee'", '₹'), document.fonts.load("800 16px 'Manrope Rupee'", '₹')]);
      return ready.map((faces) => faces.length > 0);
    });
    expect(sign).toEqual([true, true]);
  });
});

test.describe('when the full stylesheet arrives', () => {
  // The page file and the full stylesheet both declare the page's fonts, so for a moment each font
  // is declared twice. Asked here, frame by frame: does any text change size as that happens, as
  // it would if a browser drew a frame in a stand-in font while it took up the second declaration?
  test('no text on the page changes size, in any frame', async ({ page }) => {
    // The page's script is kept away: this is about the stylesheet alone.
    await page.route(/\/assets\/index-[^/]*\.js$/, (route) => route.abort());
    const sheet = await holdStylesheet(page);
    await page.goto('/', { waitUntil: 'commit' });
    await page.waitForFunction(() => document.fonts.status === 'loaded' && [...document.fonts].filter((font) => font.status === 'loaded').length >= 4);
    await page.waitForTimeout(300);

    type Frame = { same: boolean; loading: number; sheets: number };
    await page.evaluate(() => {
      const texts = [...document.querySelectorAll('[data-home-film] :is(h1, h2, h3, p, a, dd, dt, li, b, span)')].filter((el) => el.getClientRects().length > 0).slice(0, 500);
      const read = () =>
        texts
          .map((el) => {
            const box = el.getBoundingClientRect();
            return `${box.width.toFixed(1)}x${box.height.toFixed(1)}`;
          })
          .join(' ');
      const kept = window as unknown as { frames: { same: boolean; loading: number; sheets: number }[]; measured: number };
      kept.frames = [];
      kept.measured = texts.length;
      const first = read();
      const tick = () => {
        kept.frames.push({ same: read() === first, loading: [...document.fonts].filter((font) => font.status === 'loading').length, sheets: document.styleSheets.length });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.waitForTimeout(300);
    expect(sheet.asked()).toBe(1);
    sheet.release();
    await page.waitForFunction(() => document.styleSheets.length === 2);
    await page.waitForTimeout(1200);

    const { frames, measured } = await page.evaluate(() => {
      const kept = window as unknown as { frames: Frame[]; measured: number };
      return { frames: kept.frames, measured: kept.measured };
    });
    expect(measured).toBeGreaterThan(100);
    expect(frames.filter((frame) => frame.sheets === 1).length).toBeGreaterThan(5);
    expect(frames.filter((frame) => frame.sheets === 2).length).toBeGreaterThan(20);
    test.info().annotations.push({ type: 'fonts loading at once, most', description: String(Math.max(...frames.map((frame) => frame.loading))) });
    expect(frames.filter((frame) => !frame.same).length).toBe(0);
  });
});

test.describe('before the full stylesheet is in, with scripts off', () => {
  test.use({ javaScriptEnabled: false });

  for (const size of [
    { width: 390, height: 800 },
    { width: 820, height: 1100 },
    { width: 1440, height: 900 },
  ]) {
    test(`every element is styled as it will be, at ${size.width} wide`, async ({ page }) => {
      await page.setViewportSize(size);
      // No font file in either reading: the two are then laid out in the same stand-in fonts, and
      // differ only if a rule does.
      await page.route('**/*.woff2', (route) => route.abort());
      const sheet = await holdStylesheet(page);
      await page.goto('/', { waitUntil: 'commit' });
      await page.waitForTimeout(1500);

      // Every computed property of every element and its two pseudo-elements, kept in the page.
      const read = () => {
        const lines = new Map<string, string>();
        document.querySelectorAll('html, html *').forEach((el, index) => {
          for (const pseudo of ['', '::before', '::after']) {
            const style = getComputedStyle(el, pseudo || null);
            let line = '';
            for (let i = 0; i < style.length; i += 1) line += `${style[i]}:${style.getPropertyValue(style[i])};`;
            lines.set(`${index} ${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}${pseudo}`, line);
          }
        });
        return lines;
      };
      const before = await page.evaluate(
        ([source]) => {
          const lines = (0, eval)(`(${source})`)() as Map<string, string>;
          (window as unknown as { firstReading: Map<string, string> }).firstReading = lines;
          return {
            elements: lines.size / 3,
            sheets: [...document.styleSheets].map((s) => (s.href ? 'linked' : 'in the page')),
            painted: performance.getEntriesByType('paint').map((entry) => entry.name),
            root: !!document.querySelector('[data-home-film]'),
            footer: !!document.querySelector('[data-home-film] footer'),
          };
        },
        [read.toString()],
      );
      // The whole page is there and the stylesheet is not.
      expect(before.root && before.footer).toBe(true);
      expect(before.elements).toBeGreaterThan(300);
      expect(sheet.asked()).toBe(1);
      expect(before.sheets).toEqual(['in the page']);
      // Chromium paints what is above a stylesheet link in the body without waiting for it. WebKit
      // may wait; it then shows the page as it did before this change, no later.
      if (test.info().project.name === 'chromium') expect(before.painted).toContain('first-contentful-paint');

      sheet.release();
      await page.waitForLoadState('load');
      await page.waitForTimeout(500);
      const after = await page.evaluate(
        ([source]) => {
          const lines = (0, eval)(`(${source})`)() as Map<string, string>;
          const first = (window as unknown as { firstReading: Map<string, string> }).firstReading;
          const changed: string[] = [];
          for (const [key, line] of lines) {
            const was = first.get(key);
            if (was === line) continue;
            if (was === undefined) {
              changed.push(`${key}: not there before`);
              continue;
            }
            const then = new Map(was.split(';').map((pair) => [pair.slice(0, pair.indexOf(':')), pair.slice(pair.indexOf(':') + 1)] as const));
            const now = line.split(';').map((pair) => [pair.slice(0, pair.indexOf(':')), pair.slice(pair.indexOf(':') + 1)] as const);
            const properties = now.filter(([name, value]) => then.get(name) !== value).map(([name, value]) => `${name} ${then.get(name)} -> ${value}`);
            changed.push(`${key}: ${properties.slice(0, 4).join(' | ')}`);
          }
          return { changed: changed.slice(0, 12), count: changed.length, elements: lines.size / 3, sheets: document.styleSheets.length };
        },
        [read.toString()],
      );
      // Now both are applied, and nothing moved or changed.
      expect(after.sheets).toBe(2);
      expect(after.elements).toBe(before.elements);
      expect(after.changed).toEqual([]);
    });
  }
});

test.describe('the page’s scripts', () => {
  // The rules in the page file are the ones the prerendered markup can use. A script that ran
  // before the full stylesheet could draw something those rules do not cover.
  /** Whether the app has drawn the page: React has taken the prerendered root for its own. */
  const taken = (page: Page) =>
    page.evaluate((root) => {
      const el = document.querySelector(root);
      return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
    }, ROOT);

  test('do not run before the full stylesheet is in', async ({ page }) => {
    await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 401, json: { success: false } }));
    await page.route('**/api/v1/billing/offers', (route) => route.fulfill({ json: { success: true, data: [] } }));
    const sheet = await holdStylesheet(page);
    await page.goto('/', { waitUntil: 'commit' });
    await page.waitForTimeout(2500);
    expect(sheet.asked()).toBe(1);
    expect(await taken(page)).toBe(false);
    sheet.release();
    await expect.poll(() => taken(page)).toBe(true);
  });

  // The wait must end when the stylesheet fails, not only when it arrives: a visitor whose
  // stylesheet is refused still gets the app, and well inside the 10 s the wait gives one that
  // reports nothing (src/lib/stylesReady.ts). Measured at about 1.5 s here, with or without it.
  for (const [how, answer] of [
    ['is refused', (route: Route) => route.abort()],
    ['is not found', (route: Route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' })],
  ] as const) {
    test(`run without the full stylesheet when it ${how}`, async ({ page }) => {
      await page.route('**/api/v1/auth/refresh', (route) => route.fulfill({ status: 401, json: { success: false } }));
      await page.route('**/api/v1/billing/offers', (route) => route.fulfill({ json: { success: true, data: [] } }));
      await page.route(FULL_STYLESHEET, answer);
      await page.goto('/', { waitUntil: 'commit' });
      await expect.poll(() => taken(page), { timeout: 7000 }).toBe(true);
    });
  }
});
