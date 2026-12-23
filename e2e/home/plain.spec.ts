import { expect, test, type Page } from '@playwright/test';
import {
  covered,
  inPage,
  lineCount,
  offScreen,
  outsideScreen,
  overlaps,
  scrollsSideways,
  smallerThan,
  smallText,
  underHeader,
} from './geometry';
import { QUERIES, layoutMode } from '../../frontend/src/pages/landing/home/motion/mode';
import { SIZES, layoutOf } from './sizes';

/**
 * The new home page as a plain page, at every screen size in sizes.ts.
 *
 * Reduced motion is asked for throughout, so the page stays plain once the film exists too. Each
 * rule is a soft expectation: one run names every rule a size breaks, not only the first.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const ROOT = '[data-home-film]';
/** Everything a visitor reads or presses. */
const TEXT = ['h1', 'h2', 'h3', 'p', 'li', 'a', 'button', 'summary'].map((tag) => `${ROOT} ${tag}`).join(', ');
const CONTROLS = ['a', 'button', 'summary'].map((tag) => `${ROOT} ${tag}`).join(', ');
const HEADLINE = `${ROOT} .hf-hero h1`;
const FIRST_BUTTON = `${ROOT} .hf-hero .hf-btn:not(.hf-btn-quiet)`;
const HERO_WORDS = `${HEADLINE}, ${ROOT} .hf-hero .hf-lead, ${ROOT} .hf-hero .hf-btn, ${ROOT} .hf-hero .hf-ticks li`;
const STATEMENT = `${ROOT} .hf-sheet`;
/** All of the page's text except the statement, which has its own smaller limit. */
const WORDS = [`${ROOT} header`, `${ROOT} aside`, `${ROOT} footer`, `${ROOT} .hf-scene`, `${ROOT} main > section:not(.hf-film)`].join(', ');

/** The design doc's limits ("The two versions", condition 3). */
const SMALLEST_TEXT = 10.9;
const SMALLEST_STATEMENT_TEXT = 9.5;
const SMALLEST_TOUCH_TARGET = 44;

const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

interface Opened {
  /** Console errors, script errors, blocked scripts and requests to other hosts, as they happen. */
  problems: string[];
}

/**
 * Opens a page of the built site as a visitor who is not signed in, with no offer live.
 *
 * The page makes two API calls. Both are answered here, so no server is needed and nothing leaves
 * this machine: any request to another host is refused and reported.
 */
async function open(page: Page, path = '/', script = true): Promise<Opened> {
  const problems: string[] = [];
  const here = new URL(test.info().project.use.baseURL!).origin;
  const answered = (url: string) => url.includes('/api/v1/');

  page.on('console', (message) => {
    if (message.type() === 'error' && !answered(message.location().url)) problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`script error: ${error.message}`));

  await page.route(
    (url) => url.origin !== here && url.protocol.startsWith('http'),
    (route) => {
      problems.push(`asked another host: ${route.request().url()}`);
      return route.abort();
    },
  );
  await page.route('**/api/v1/**', (route) => {
    problems.push(`unexpected API call: ${route.request().url()}`);
    return route.fulfill({ status: 404, json: { success: false, message: 'Not answered by this test.' } });
  });
  // What a visitor with no session gets: the silent sign-in check is refused.
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ status: 401, json: { success: false, message: 'Please sign in again.', errorCode: 'AUTH_TOKEN_EXPIRED' } }),
  );
  await page.route('**/api/v1/billing/offers', (route) => route.fulfill({ json: { success: true, data: [] } }));

  // Not stopped by the page's content security policy, and reports what the policy stops.
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const list = ((window as unknown as { blockedByPolicy?: string[] }).blockedByPolicy ??= []);
      list.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });

  await page.goto(path);
  if (script) {
    // React has taken over the prerendered page once its elements carry React's own keys.
    await page.waitForFunction((root) => {
      const el = document.querySelector(root);
      return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
    }, ROOT);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() =>
      document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))),
    );
  } else {
    // With scripts off the page cannot be asked when its fonts are in: a promise made inside it
    // never settles. The load event has waited for the stylesheet; the fonts get a fixed moment.
    await page.waitForTimeout(500);
  }
  if (script) {
    const blocked = await page.evaluate(() => (window as unknown as { blockedByPolicy?: string[] }).blockedByPolicy ?? []);
    problems.push(...blocked.map((entry) => `blocked by the content security policy: ${entry}`));
  }
  return { problems };
}

for (const [width, height] of SIZES) {
  test.describe(`${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test('the plain page is sound', async ({ page }) => {
      const { problems } = await open(page);

      expect.soft(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
      expect.soft(await inPage(page, offScreen, TEXT), 'runs off the side').toEqual([]);
      expect.soft(await inPage(page, overlaps, TEXT, TEXT), 'text sits on text').toEqual([]);
      expect.soft(await inPage(page, covered, HERO_WORDS, STATEMENT), 'the statement covers the first words').toEqual([]);
      expect.soft(await inPage(page, underHeader, HERO_WORDS), 'under the header at the top of the page').toEqual([]);
      expect.soft(await inPage(page, outsideScreen, FIRST_BUTTON), 'the first button is not on the first screen').toEqual([]);
      expect.soft(await inPage(page, smallText, WORDS, SMALLEST_TEXT), 'text too small').toEqual([]);
      expect.soft(await inPage(page, smallText, STATEMENT, SMALLEST_STATEMENT_TEXT), 'statement text too small').toEqual([]);
      expect.soft(await inPage(page, smallerThan, CONTROLS, SMALLEST_TOUCH_TARGET), 'a link or button under 44px').toEqual([]);
      if (layoutOf(width, height) === 'wide') {
        expect.soft(await inPage(page, lineCount, HEADLINE), 'lines the headline takes').toBeLessThanOrEqual(2);
      }

      // The layout rule three ways: as a sum (layoutMode), as the questions the movement asks the
      // browser (QUERIES), and as what the stylesheet drew. All three must agree at this size.
      const mode = layoutMode(width, height);
      const drawn = await page.evaluate(
        ({ queries, statement }) => ({
          asked: Object.fromEntries(Object.entries(queries).map(([name, query]) => [name, window.matchMedia(query).matches])),
          statementBeside: getComputedStyle(document.querySelector(statement)!).position === 'absolute',
          planColumns: getComputedStyle(document.querySelector('.hf-plans')!).gridTemplateColumns.split(' ').length,
        }),
        { queries: QUERIES, statement: STATEMENT },
      );
      expect.soft(drawn.asked, 'what the browser answers to the layout questions').toEqual(mode);
      expect.soft(drawn.statementBeside, 'the statement lies beside the words').toBe(mode.wide || mode.compact);
      expect.soft(drawn.planColumns, 'columns the plans are drawn in').toBe(mode.sectionsOneColumn ? 1 : 2);

      expect.soft(problems, 'errors while the page loaded').toEqual([]);
    });

    test.describe('on an Android phone browser', () => {
      test.use({ userAgent: ANDROID_PHONE });

      test('the app strip leaves the headline and first button on the first screen', async ({ page }) => {
        const { problems } = await open(page);

        await expect(page.getByRole('region', { name: 'Get the Fynora app' })).toBeVisible();
        expect.soft(await inPage(page, outsideScreen, `${HEADLINE}, ${FIRST_BUTTON}`), 'not on the first screen').toEqual([]);
        expect.soft(await inPage(page, underHeader, HERO_WORDS), 'under the header at the top of the page').toEqual([]);
        expect.soft(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
        expect.soft(problems, 'errors while the page loaded').toEqual([]);
      });
    });
  });
}

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`${width}x${height}, once`, () => {
    test.use({ viewport: { width, height } });

    test('without JavaScript the same words are there', async ({ browser, page }) => {
      await open(page);
      const words = () => document.querySelector('[data-home-film]')!.textContent!.replace(/\s+/g, ' ').trim();
      const withScript = await page.evaluate(words);

      const context = await browser.newContext({ viewport: { width, height }, javaScriptEnabled: false, reducedMotion: 'reduce' });
      const plain = await context.newPage();
      await open(plain, '/', false);
      expect(await plain.evaluate(words)).toBe(withScript);

      if (layoutOf(width, height) === 'oneColumn') {
        await plain.locator(`${ROOT} .hf-menu summary`).click();
        await expect(plain.locator(`${ROOT} .hf-menu-panel a`).first()).toBeVisible();
        expect(await inPage(plain, outsideScreen, `${ROOT} .hf-menu-panel a`), 'menu links off the screen').toEqual([]);
      }
      await context.close();
    });

    // The build's page for "/" is prerendered, and the app replaces it when it starts. Seen in
    // WebKit: on that replacement the browser's scroll anchoring moved the page 2530px down (at
    // 1440x860). A reload from 5000px ended at 7530px every time, and a link to a section ended
    // 2512px past it in about one load in six. A first fix, anchoring off on the prerendered page
    // as well, cost Chromium 28px on a reload in about half the loads: this check caught that too.
    test('a reload leaves the page where it was', async ({ page }) => {
      await open(page);
      await page.evaluate(() => window.scrollTo(0, 5000));
      await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(5000);
      // A browser notes the place for a reload a moment after the scrolling stops.
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForFunction((root) => {
        const el = document.querySelector(root);
        return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
      }, ROOT);
      // Long enough for a late move to show: the one this guards against came within 50ms.
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(5000);
    });

    for (const id of ['pricing', 'faq', 'how']) {
      test(`/#${id} lands with its heading at the top, below the header`, async ({ page }) => {
        // Every place the page is at from the first move on, read whenever the page's elements
        // change and on every frame: a jump away and back is a fault too, and shows here.
        await page.addInitScript(() => {
          const seen: number[] = [];
          (window as unknown as { placesSeen: number[] }).placesSeen = seen;
          const note = () => {
            const y = Math.round(window.scrollY);
            if (y !== 0 && seen[seen.length - 1] !== y) seen.push(y);
          };
          new MutationObserver(note).observe(document, { childList: true, subtree: true });
          const frame = () => {
            note();
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        await open(page, `/#${id}`);
        await page.waitForTimeout(300);
        const place = await page.evaluate((target) => {
          const el = document.getElementById(target)!;
          const heading = el.querySelector('h2')!.getBoundingClientRect();
          const header = document.querySelector('[data-home-film] header')!.getBoundingClientRect();
          return { top: el.getBoundingClientRect().top, headingTop: heading.top, headingBottom: heading.bottom, headerBottom: header.bottom, screen: window.innerHeight };
        }, id);
        const seen = await page.evaluate(() => ({ places: (window as unknown as { placesSeen: number[] }).placesSeen, now: Math.round(window.scrollY) }));
        // Fonts and pictures arriving may nudge the place by a few pixels; nothing moves it far.
        expect.soft(seen.places.filter((y) => Math.abs(y - seen.now) > 40), 'places the page jumped to on the way').toEqual([]);
        // The stylesheet leaves 18px of air between the header and a section a link lands on.
        expect.soft(place.top - place.headerBottom, 'how far the section starts below the header').toBeGreaterThanOrEqual(0);
        expect.soft(place.top - place.headerBottom, 'how far the section starts below the header').toBeLessThanOrEqual(20);
        expect.soft(place.headingTop - place.headerBottom, 'how far the heading is below the header').toBeGreaterThanOrEqual(0);
        expect.soft(place.headingBottom, 'where the heading ends, against the height of the screen').toBeLessThanOrEqual(place.screen);
      });
    }
  });
}
