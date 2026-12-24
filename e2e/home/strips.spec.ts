import { expect, test, type Page } from '@playwright/test';
import { inPage, outsideScreen, scrollsSideways, underHeader } from './geometry';
import { ROOT, open } from './open';
import { SIZES } from './sizes';

/**
 * The two strips at the top of the page: the offer strip, which is the page's own and waits for
 * the server's answer, and the "Get the app" strip the app shell puts above every page for a
 * visitor on an Android phone browser, which can only appear once the script has run.
 *
 * Either may arrive after the visitor has scrolled. It takes its place at the top, and what the
 * visitor is reading stays where it is on the screen.
 */
const FILM_ON = `${ROOT}[data-film="on"]`;
const HEADLINE = `${ROOT} .hf-hero h1`;
const FIRST_BUTTON = `${ROOT} .hf-hero .hf-btn:not(.hf-btn-quiet)`;
const HERO_WORDS = `${HEADLINE}, ${ROOT} .hf-hero .hf-lead, ${ROOT} .hf-hero .hf-btn, ${ROOT} .hf-hero .hf-ticks li`;
const OFFER_STRIP = `${ROOT} .hf-strips`;

const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

// A synthetic offer, shaped like the server's answer. Its end is far in the future.
const OFFER = {
  planCode: 'PLUS', billingCycle: 'YEARLY', code: 'SAMPLE2099', label: 'Sample offer',
  firstPeriodPrice: 999, regularPrice: 1999, endsAt: '2099-11-07T18:30:00Z',
};

/** An offers answer the test lets through when it chooses. */
function heldOffer(): { offers: Promise<unknown[]>; arrive: () => void } {
  let arrive!: () => void;
  const offers = new Promise<unknown[]>((done) => {
    arrive = () => done([OFFER]);
  });
  return { offers, arrive };
}

/**
 * Notes, after every frame is drawn from now on, where a few things are on the screen: whatever
 * is at the middle of it, and the statement and two of its rows. Read after the frame and not in
 * it, so what is noted is what was drawn, with any correction the page made on the way.
 */
const watchPlaces = (page: Page) =>
  page.evaluate(() => {
    const middle = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)!;
    const watched = [middle, ...document.querySelectorAll('[data-sheet], [data-row="0"], [data-row="6"]')];
    const seen: number[][] = [];
    const store = window as unknown as { placesMiddle: Element; placesWatched: Element[]; placesSeen: number[][] };
    store.placesMiddle = middle;
    store.placesWatched = watched;
    store.placesSeen = seen;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => seen.push(watched.map((el) => el.getBoundingClientRect().top));
    const tick = () => {
      channel.port2.postMessage(0);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

/** What was noted: how far each thing ever was from where it began, and whether the middle is still the same thing. */
const places = (page: Page) =>
  page.evaluate(() => {
    const store = window as unknown as { placesMiddle: Element; placesWatched: Element[]; placesSeen: number[][] };
    const first = store.placesSeen[0];
    const moved = store.placesWatched.map((_, i) => Math.max(...store.placesSeen.map((frame) => Math.abs(frame[i] - first[i]))));
    return {
      frames: store.placesSeen.length,
      moved: Math.max(...moved),
      sameMiddle: document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2) === store.placesMiddle,
      scrollY: window.scrollY,
    };
  });

const stripHeight = (page: Page) => page.evaluate((sel) => document.querySelector(sel)!.getBoundingClientRect().height, OFFER_STRIP);

/** The offer arrives; the test then waits for the page to have drawn it and settled. */
async function offerArrives(page: Page, arrive: () => void): Promise<void> {
  arrive();
  await expect.poll(() => stripHeight(page), 'the height of the offer strip').toBeGreaterThan(20);
  await page.waitForTimeout(600);
}

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`a strip that arrives late, at ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });

    test.describe('on the plain page', () => {
      test.use({ contextOptions: { reducedMotion: 'reduce' } });

      test('an offer leaves what the visitor is reading where it is', async ({ page }) => {
        const late = heldOffer();
        const { problems } = await open(page, '/', true, late.offers);
        expect(await stripHeight(page), 'the offer strip before the offer').toBe(0);
        await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }));
        await page.waitForTimeout(300);

        await watchPlaces(page);
        await page.waitForTimeout(100);
        await offerArrives(page, late.arrive);

        const after = await places(page);
        expect(after.frames, 'frames watched').toBeGreaterThan(10);
        expect(after.sameMiddle, 'the same thing is at the middle of the screen').toBe(true);
        expect(after.moved, 'px anything watched ever moved').toBeLessThan(1);
        // The strip took its place: the page is taller above the visitor by the strip's height.
        expect(Math.abs(after.scrollY - 600 - (await stripHeight(page))), 'px the scroll position is from 600 plus the strip').toBeLessThan(1);
        expect(problems).toEqual([]);
      });
    });

    test.describe('with the film on', () => {
      test.use({ contextOptions: { reducedMotion: 'no-preference' } });

      test('an offer that arrives during Check leaves the film where it is', async ({ page }) => {
        const late = heldOffer();
        const { problems } = await open(page, '/', true, late.offers);
        await expect(page.locator(FILM_ON)).toHaveCount(1);
        // Part-way into Check, where the statement is on the move: a film that lost its place by
        // the strip's height would draw it somewhere else.
        await page.evaluate(() => {
          const top = document.getElementById('film')!.getBoundingClientRect().top + window.scrollY;
          const screen = document.querySelector('[data-screen]')!.getBoundingClientRect().height;
          window.scrollTo({ top: top + 1.2 * screen, behavior: 'instant' });
        });
        await page.waitForTimeout(1200);
        const before = await page.evaluate(() => window.scrollY);

        await watchPlaces(page);
        await page.waitForTimeout(100);
        await offerArrives(page, late.arrive);

        const after = await places(page);
        expect(after.frames, 'frames watched').toBeGreaterThan(10);
        expect(after.sameMiddle, 'the same thing is at the middle of the screen').toBe(true);
        expect(after.moved, 'px anything watched ever moved').toBeLessThan(1);
        expect(Math.abs(after.scrollY - before - (await stripHeight(page))), 'px the scroll position is from where it was plus the strip').toBeLessThan(1);
        await expect(page.locator(FILM_ON)).toHaveCount(1);
        expect(problems).toEqual([]);
      });
    });
  });
}

test.describe('on an Android phone browser, at 390x800', () => {
  test.use({ viewport: { width: 390, height: 800 }, userAgent: ANDROID_PHONE });

  for (const motion of ['reduce', 'no-preference'] as const) {
    test.describe(motion === 'reduce' ? 'on the plain page' : 'where the film may run', () => {
      test.use({ contextOptions: { reducedMotion: motion } });

      test('an offer that arrives under the app strip leaves what the visitor is reading where it is', async ({ page }) => {
        const late = heldOffer();
        const { problems } = await open(page, '/', true, late.offers);
        await expect(page.getByRole('region', { name: 'Get the Fynora app' })).toBeVisible();
        await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }));
        await page.waitForTimeout(1200);

        await watchPlaces(page);
        await page.waitForTimeout(100);
        await offerArrives(page, late.arrive);

        const after = await places(page);
        expect(after.sameMiddle, 'the same thing is at the middle of the screen').toBe(true);
        expect(after.moved, 'px anything watched ever moved').toBeLessThan(1);
        expect(problems).toEqual([]);
      });

      // The app strip itself is late only one way: the visitor scrolls the page the server sent
      // before the script has run. The script then draws the page again with the strip above it.
      test('the app strip that arrives with the script leaves what the visitor is reading where it is', async ({ page }) => {
        const here = new URL(test.info().project.use.baseURL!).origin;
        let arrive!: () => void;
        const held = new Promise<void>((done) => {
          arrive = done;
        });
        await page.route(
          (url) => url.origin === here && url.pathname.endsWith('.js'),
          async (route) => {
            await held;
            await route.continue().catch(() => {});
          },
        );
        // The page has not finished loading until its script has, so opening it is not waited for.
        const opening = open(page, '/', false);
        await page.waitForFunction((headline) => !!document.querySelector(headline) && [...document.styleSheets].some((sheet) => sheet.href), HEADLINE);
        // The fonts are given a fixed moment: while the page is still loading it cannot be asked.
        await page.waitForTimeout(1000);
        await page.evaluate(() => window.scrollTo({ top: 600, behavior: 'instant' }));
        await page.waitForTimeout(300);

        // The script draws every element anew, so the thing being read is known by its words:
        // the first short piece of text found from the middle of the screen downwards.
        const before = await page.evaluate(() => {
          for (let down = 0; down < 300; down += 8) {
            for (const across of [0.5, 0.25, 0.75]) {
              const el = document.elementFromPoint(window.innerWidth * across, window.innerHeight / 2 + down);
              const text = el?.textContent ?? '';
              if (!el || !text.trim() || text.length > 120) continue;
              const tag = el.tagName;
              const alike = [...document.querySelectorAll(tag)].filter((other) => other.textContent === text);
              return { tag, text, nth: alike.indexOf(el), top: el.getBoundingClientRect().top };
            }
          }
          return null;
        });
        expect(before, 'something with words at the middle of the screen').not.toBeNull();

        arrive();
        const { problems } = await opening;
        await expect(page.getByRole('region', { name: 'Get the Fynora app' })).toBeAttached();
        await page.waitForFunction((root) => {
          const el = document.querySelector(root);
          return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
        }, ROOT);
        await page.waitForTimeout(800);

        const after = await page.evaluate((was) => {
          const el = [...document.querySelectorAll(was!.tag)].filter((other) => other.textContent === was!.text)[was!.nth];
          return el ? el.getBoundingClientRect().top : null;
        }, before);
        expect(after, 'the same words are still on the page').not.toBeNull();
        expect(Math.abs(after! - before!.top), 'px what was being read moved').toBeLessThan(1);
        expect(problems).toEqual([]);
      });
    });
  }
});

// The first screen with the offer strip above it, at every phone size. The same is asked with
// the app strip in plain.spec.ts, at every size.
for (const [width, height] of SIZES) {
  test.describe(`${width}x${height}, with an offer live`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'reduce' } });

    test('the offer strip leaves the headline and the first button on the first screen', async ({ page }) => {
      const { problems } = await open(page, '/', true, [OFFER]);
      expect(await stripHeight(page), 'the height of the offer strip').toBeGreaterThan(20);
      expect.soft(await inPage(page, outsideScreen, `${HEADLINE}, ${FIRST_BUTTON}`), 'not on the first screen').toEqual([]);
      expect.soft(await inPage(page, underHeader, HERO_WORDS), 'under the header at the top of the page').toEqual([]);
      expect.soft(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
      expect.soft(problems, 'errors while the page loaded').toEqual([]);
    });
  });
}

// Both strips at once: an Android phone browser while an offer is live. On a short screen, or a
// very narrow one, the two together and the header leave no room for the headline and the first
// button, so there the offer strip steps aside while the app strip stands above the page. The
// offer's price is still in the pricing section.
test.describe('568x320, on an Android phone browser with an offer live', () => {
  test.use({ viewport: { width: 568, height: 320 }, userAgent: ANDROID_PHONE, contextOptions: { reducedMotion: 'reduce' } });

  test('closing the app strip brings the offer strip back, with the first button still on the first screen', async ({ page }) => {
    const { problems } = await open(page, '/', true, [OFFER]);
    const app = page.getByRole('region', { name: 'Get the Fynora app' });
    await expect(app).toBeVisible();
    expect(await stripHeight(page), 'the height of the offer strip under the app strip').toBe(0);
    await app.getByRole('button', { name: 'Close' }).click();
    await expect(app).toHaveCount(0);
    await expect.poll(() => stripHeight(page), 'the height of the offer strip once it stands alone').toBeGreaterThan(20);
    expect.soft(await inPage(page, outsideScreen, `${HEADLINE}, ${FIRST_BUTTON}`), 'not on the first screen').toEqual([]);
    expect.soft(await inPage(page, underHeader, HERO_WORDS), 'under the header at the top of the page').toEqual([]);
    expect.soft(problems, 'errors while the page loaded').toEqual([]);
  });
});

// Right at the two limits the stylesheet uses, where both strips still show at their tightest.
const AT_THE_LIMIT: [number, number][] = [
  [568, 500],
  [320, 559],
  [320, 560],
  [412, 560],
  [480, 560],
  [568, 560],
  [600, 560],
  [619, 560],
  [844, 560],
  [319, 700],
  [320, 700],
  // A pocket of its own: from 620px tall the headline is set larger, and between 540px and 600px
  // wide the two strips then do not fit until the screen is about 650px tall.
  [540, 620],
  [560, 620],
  [568, 620],
  [590, 630],
  [590, 640],
  [599, 620],
  [600, 620],
  [580, 659],
  [580, 660],
  [539, 620],
];

/** Where the stylesheet hides the page's own strip while another stands above the page. */
const tightFor = (width: number, height: number): boolean =>
  height < 560 || width < 320 || (width >= 540 && width < 600 && height >= 620 && height < 660);

for (const [width, height] of [...SIZES, ...AT_THE_LIMIT]) {
  test.describe(`${width}x${height}, on an Android phone browser with an offer live`, () => {
    test.use({ viewport: { width, height }, userAgent: ANDROID_PHONE, contextOptions: { reducedMotion: 'reduce' } });

    test('the headline and the first button are on the first screen', async ({ page }) => {
      const { problems } = await open(page, '/', true, [OFFER]);
      await expect(page.getByRole('region', { name: 'Get the Fynora app' })).toBeVisible();
      const tight = tightFor(width, height);
      if (tight) expect.soft(await stripHeight(page), 'the height of the offer strip, which steps aside here').toBe(0);
      else expect.soft(await stripHeight(page), 'the height of the offer strip').toBeGreaterThan(20);
      expect.soft(await inPage(page, outsideScreen, `${HEADLINE}, ${FIRST_BUTTON}`), 'not on the first screen').toEqual([]);
      expect.soft(await inPage(page, underHeader, HERO_WORDS), 'under the header at the top of the page').toEqual([]);
      expect.soft(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
      expect.soft(problems, 'errors while the page loaded').toEqual([]);
    });
  });
}
