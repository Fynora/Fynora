import { expect, test } from '@playwright/test';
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
import { FONT_DRIFT, FONT_NUDGE, ROOT, open } from './open';
import { SIZES, layoutOf } from './sizes';

/**
 * The new home page as a plain page, at every screen size in sizes.ts.
 *
 * Reduced motion is asked for throughout, so the page stays plain once the film exists too. Each
 * rule is a soft expectation: one run names every rule a size breaks, not only the first.
 */
test.use({ contextOptions: { reducedMotion: 'reduce' } });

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
    test('a reload leaves the page where it was', async ({ page, browserName }) => {
      // What the page went through, kept for the message of a failure: when it moved, how tall it
      // was, how many fonts had arrived, whether the app had replaced the prerendered page and
      // whether the film was on. A failure seen only on the CI machine (4896 for 5000, in WebKit)
      // could not be explained from its two numbers alone.
      await page.addInitScript((root) => {
        const seen: string[] = [];
        (window as unknown as { reloadSeen: string[] }).reloadSeen = seen;
        const began = performance.now();
        const note = () => {
          const el = document.querySelector(root);
          const now = [
            `y${Math.round(window.scrollY)}`,
            `h${document.documentElement.scrollHeight}`,
            `f${[...document.fonts].filter((font) => font.status === 'loaded').length}`,
            !el ? 'none' : Object.keys(el).some((key) => key.startsWith('__react')) ? 'app' : 'pre',
            el?.getAttribute('data-film') ?? '-',
          ].join(' ');
          if (seen.length < 60 && seen[seen.length - 1]?.split('ms ')[1] !== now) seen.push(`${Math.round(performance.now() - began)}ms ${now}`);
        };
        setInterval(note, 10);
      }, ROOT);
      const seen = () => page.evaluate(() => (window as unknown as { reloadSeen: string[] }).reloadSeen.join(' | '));

      await open(page);
      await page.evaluate(() => window.scrollTo(0, 5000));
      await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(5000);
      // A browser notes the place for a reload a moment after the scrolling stops.
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => Math.round(window.scrollY)), `where the page was when it was reloaded: ${await seen()}`).toBe(5000);
      await page.reload();
      await page.waitForFunction((root) => {
        const el = document.querySelector(root);
        return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
      }, ROOT);
      // Long enough for a late move to show: the one this guards against came within 50ms.
      await page.waitForTimeout(500);
      const record = await seen();
      const y = await page.evaluate(() => Math.round(window.scrollY));
      // Where the page ends is what is checked. On the way a browser passes through other places
      // by itself: Chromium holds the page as far down as a half-arrived page allows (3611 of a
      // 6826px page, in this check's record) and goes to 5000 as the page finishes loading.
      if (browserName === 'chromium') {
        // Exact until the page's file carried its first rules. Now the page is laid out, and put
        // back, before its fonts are in, and the browser holds what is on the screen where it is
        // as they come (FONT_NUDGE says what was seen). The faults this check caught in Chromium
        // were 28px and 2530px.
        expect(Math.abs(y - 5000), `how far from 5000 the page ended, more than fonts can move it: ${record}`).toBeLessThanOrEqual(FONT_NUDGE);
      } else {
        // WebKit puts the page back as soon as it is tall enough, which on a slow machine is
        // before the fonts have arrived: the page is then laid out in the fallback font, taller,
        // and when the fonts come the browser keeps what is on the screen where it is, which
        // changes the number. Seen on the CI machine, in this check's own record: 5000 became
        // 4896 at 390x800 and 4946 at 1440x860 as the count of fonts went from 3 or 4 to 13, with
        // the prerendered page still in place. The faults this check is for were 2530px.
        expect(Math.abs(y - 5000), `how far from 5000 the page ended, more than fonts can move it: ${record}`).toBeLessThanOrEqual(FONT_DRIFT);
      }
    });

    // Seen in WebKit at 1440x860 and 390x800: as the app replaced the prerendered page, a reader
    // within the film section's height of the page's foot was moved up to exactly that far from
    // the foot (from 11149 to 8619 of a 12009px page whose film section is 2530px tall). The film
    // section is the one whose size the stylesheet asks about (`container-type`). Chromium left
    // the reader where they were.
    test('a reload at the foot of the page leaves it at the foot', async ({ page, browserName }) => {
      const fromFoot = () => page.evaluate(() => Math.round(document.documentElement.scrollHeight - window.innerHeight - window.scrollY));
      // What the page went through, for the message of a failure, as in the check above. Seen only
      // on the CI machine, in Chromium at 390x800: the page ended 1px from its foot, twice running,
      // and the two numbers alone could not say why.
      await page.addInitScript((root) => {
        const seen: string[] = [];
        (window as unknown as { footSeen: string[] }).footSeen = seen;
        const began = performance.now();
        const note = () => {
          const el = document.querySelector(root);
          const now = [
            `y${window.scrollY.toFixed(2)}`,
            `h${document.documentElement.scrollHeight}`,
            `d${document.documentElement.getBoundingClientRect().height.toFixed(2)}`,
            `i${window.innerHeight}`,
            `f${[...document.fonts].filter((font) => font.status === 'loaded').length}`,
            !el ? 'none' : Object.keys(el).some((key) => key.startsWith('__react')) ? 'app' : 'pre',
            el?.getAttribute('data-film') ?? '-',
          ].join(' ');
          if (seen.length < 60 && seen[seen.length - 1]?.split('ms ')[1] !== now) seen.push(`${Math.round(performance.now() - began)}ms ${now}`);
        };
        setInterval(note, 10);
      }, ROOT);
      const seen = () => page.evaluate(() => (window as unknown as { footSeen: string[] }).footSeen.join(' | '));
      await open(page);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await expect.poll(fromFoot).toBe(0);
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForFunction((root) => {
        const el = document.querySelector(root);
        return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
      }, ROOT);
      await page.waitForTimeout(500);
      // Late fonts may move a page WebKit has already put back: see the check above.
      const record = await seen();
      // Chromium was exact here until the CI machine showed otherwise, in this check's own record:
      // with the prerendered page still in place the page grew shorter three times as the fonts
      // came (10533, 10457, then 10429.95px as their count went 3, 8, 26). It followed its foot
      // the first two times and ended 1px above it the third, where the height is not a whole
      // number. On a Mac it ends on the foot. Fonts moving the page is what FONT_NUDGE allows for
      // in the check above; the fault this check is for was 2530px.
      expect(await fromFoot(), `how far from its foot the page ended: ${record}`).toBeLessThanOrEqual(browserName === 'chromium' ? FONT_NUDGE : FONT_DRIFT);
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
