import { expect, test, type Page } from '@playwright/test';
import { inPage, scrollsSideways, sectionFaults } from './geometry';
import { ROOT, open } from './open';

/**
 * The sections after the film: what moves in them while the film is on, and that nothing does on
 * the plain page.
 *
 * Whether each section can be read at every screen size is asked in film.spec.ts, which already
 * opens the page at each size. This file is what the movement does, at a few sizes.
 */
const FILM_ON = `${ROOT}[data-film="on"]`;
const ANY_FILM = `${ROOT}[data-film]`;
const PRICE = `${ROOT} [data-plan="plus"] [data-price]`;

/** Brings an element to a fraction of the way down the screen, in one jump. */
const bring = (page: Page, selector: string, at: number) =>
  page.evaluate(
    ([sel, fraction]) => {
      const el = document.querySelector(sel as string)!;
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - window.innerHeight * (fraction as number), behavior: 'instant' });
    },
    [selector, at] as const,
  );

/** Takes the visitor `p` (0 to 1) of the way through a pinned part, in one jump, and lets it draw. */
const through = async (page: Page, id: 'features' | 'final', p: number) => {
  await page.evaluate(
    ([part, at]) => {
      const box = document.getElementById(part as string)!.getBoundingClientRect();
      window.scrollTo({ top: box.top + window.scrollY + (at as number) * (box.height - window.innerHeight), behavior: 'instant' });
    },
    [id, p] as const,
  );
  await page.waitForTimeout(250);
};

/** Notes the Plus price on every frame from now on. */
const watchPrice = (page: Page) =>
  page.evaluate((selector) => {
    const seen: string[] = [];
    (window as unknown as { priceSeen: string[] }).priceSeen = seen;
    const tick = () => {
      seen.push(document.querySelector(selector)?.textContent ?? '(none)');
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, PRICE);
const priceSeen = (page: Page) => page.evaluate(() => (window as unknown as { priceSeen: string[] }).priceSeen.slice());
const rupees = (text: string) => Number(text.replace(/[^\d]/g, ''));

/** How far an element is from where the page laid it out, in px, and how much of it shows. */
const drawn = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].map((el) => {
      const style = getComputedStyle(el);
      const m = new DOMMatrixReadOnly(style.transform);
      // Flat: not turned, tilted or scaled. Moved along the screen still counts as flat.
      const ones = [m.m11, m.m22, m.m33, m.m44].every((v) => Math.abs(v - 1) < 0.001);
      const noughts = [m.m12, m.m13, m.m14, m.m21, m.m23, m.m24, m.m31, m.m32, m.m34, m.m43].every((v) => Math.abs(v) < 0.001);
      return { x: Math.round(m.m41 * 10) / 10, y: Math.round(m.m42 * 10) / 10, flat: ones && noughts, opacity: Number(style.opacity) };
    });
  }, selector);

// A synthetic offer, shaped like the server's answer. Its end is far in the future.
const YEARLY_OFFER = {
  planCode: 'PLUS', billingCycle: 'YEARLY', code: 'SAMPLE2099', label: 'Sample offer',
  firstPeriodPrice: 999, regularPrice: 1999, endsAt: '2099-11-07T18:30:00Z',
};

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`with the film on, at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('the price counts from the monthly price to the yearly one, and back', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await bring(page, '#pricing .hf-cycle', 0.3);
      await expect(page.locator(PRICE)).toHaveText('₹249');
      await page.waitForTimeout(300);

      await watchPrice(page);
      await page.getByRole('button', { name: 'Yearly', exact: true }).click();
      // The page's own price within a second of the press.
      await expect(page.locator(PRICE)).toHaveText('₹1,999', { timeout: 1000 });
      const up = (await priceSeen(page)).map(rupees);
      expect(Math.min(...up), 'the least the price ever read').toBe(249);
      expect(Math.max(...up), 'the most the price ever read').toBe(1999);
      expect(up, 'the price on each frame').toEqual([...up].sort((a, b) => a - b));
      // A price that jumps shows two. How many a count shows is how many frames the machine drew
      // in the 0.7s it lasts: seen in WebKit on the CI machine, 7 and 8, where more than 8 was asked.
      expect(new Set(up).size, 'different prices shown on the way').toBeGreaterThan(4);
      // The words beside the price are the page's own, and change at once.
      await expect(page.locator(`${ROOT} [data-plan="plus"] .hf-price small`)).not.toHaveText('');

      await watchPrice(page);
      await page.getByRole('button', { name: 'Monthly', exact: true }).click();
      await expect(page.locator(PRICE)).toHaveText('₹249', { timeout: 1000 });
      const down = (await priceSeen(page)).map(rupees);
      expect(Math.min(...down)).toBe(249);
      expect(Math.max(...down)).toBe(1999);
      expect(down).toEqual([...down].sort((a, b) => b - a));
      // The free plan costs the same either way, and its price was never anything else.
      await expect(page.locator(`${ROOT} [data-plan="free"] [data-price]`)).toHaveText('₹0');
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('pressed twice quickly, the price turns round and ends on the page’s own', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await bring(page, '#pricing .hf-cycle', 0.3);
      await page.waitForTimeout(300);
      await watchPrice(page);
      await page.getByRole('button', { name: 'Yearly', exact: true }).click();
      await page.waitForTimeout(200);
      await page.getByRole('button', { name: 'Monthly', exact: true }).click();
      await expect(page.locator(PRICE)).toHaveText('₹249', { timeout: 1000 });
      await page.waitForTimeout(900);
      await expect(page.locator(PRICE)).toHaveText('₹249');
      const seen = (await priceSeen(page)).map(rupees);
      const peak = seen.indexOf(Math.max(...seen));
      expect(Math.max(...seen)).toBeLessThan(1999);
      expect(seen.slice(0, peak + 1), 'up to the turn').toEqual([...seen.slice(0, peak + 1)].sort((a, b) => a - b));
      expect(seen.slice(peak), 'after the turn').toEqual([...seen.slice(peak)].sort((a, b) => b - a));
    });

    test('with a live offer, the offer block is swapped in whole and nothing counts', async ({ page }) => {
      const { problems } = await open(page, '/', true, [YEARLY_OFFER]);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await bring(page, '#pricing .hf-cycle', 0.3);
      await expect(page.locator(PRICE)).toHaveText('₹249');
      await page.waitForTimeout(300);

      await watchPrice(page);
      await page.getByRole('button', { name: 'Yearly', exact: true }).click();
      await expect(page.locator(`${ROOT} [data-testid="offer-badge-plus"]`)).toBeVisible();
      await page.waitForTimeout(900);
      const offer = await page.locator(PRICE).textContent();
      expect(rupees(offer!)).toBe(999);
      expect([...new Set(await priceSeen(page))], 'every price shown while the offer came in').toEqual(['₹249', offer]);

      // And back to the cycle with no offer: the plain price is put back whole, not counted to.
      await watchPrice(page);
      await page.getByRole('button', { name: 'Monthly', exact: true }).click();
      await expect(page.locator(PRICE)).toHaveText('₹249');
      await page.waitForTimeout(900);
      expect([...new Set(await priceSeen(page))]).toEqual([offer, '₹249']);
      expect(problems).toEqual([]);
    });

    test('a heading waits out of sight, rises when it is seen, and does not go back', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const headings = page.locator(`${ROOT} h2[data-split]`);
      // Six that rise when they are seen, and the ending's, which is let go by its paper opening.
      await expect(headings).toHaveCount(7);
      await expect(page.locator(`${ROOT} #final h2[data-split="late"]`)).toHaveCount(1);
      // None is on the first screen, and each is held down.
      for (const state of await headings.evaluateAll((all) => all.map((h) => h.getAttribute('data-rise')))) expect(state).toBe('wait');

      const pricing = `${ROOT} #pricing h2`;
      const words = `${pricing} .hf-w > span`;
      await bring(page, pricing, 1.5);
      await page.waitForTimeout(200);
      await expect(page.locator(pricing)).toHaveAttribute('data-rise', 'wait');
      for (const word of await drawn(page, words)) expect(word.y, 'a word of the waiting heading, px below its line').toBeGreaterThan(10);

      await bring(page, pricing, 0.4);
      await expect(page.locator(pricing)).toHaveAttribute('data-rise', 'go');
      // A second for the rise, and 55ms more for each word after the first.
      await expect.poll(async () => (await drawn(page, words)).every((word) => word.y === 0 && word.flat), { timeout: 3000 }).toBe(true);
      // Its name was the whole sentence all along.
      await expect(page.getByRole('heading', { level: 2, name: 'Simple pricing. GST included.' })).toBeVisible();

      await bring(page, pricing, 3);
      await page.waitForTimeout(200);
      await bring(page, pricing, 0.4);
      await page.waitForTimeout(100);
      await expect(page.locator(pricing)).toHaveAttribute('data-rise', 'go');
      expect((await drawn(page, words)).every((word) => word.y === 0)).toBe(true);
    });

    test('a "never" line slides in from the left and is struck as it climbs the screen', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const line = `${ROOT} [data-never="2"]`;
      const struck = () => page.evaluate((sel) => Number(getComputedStyle(document.querySelector(`${sel} span`)!).getPropertyValue('--hf-struck') || '1'), line);

      await bring(page, line, 0.95);
      await page.waitForTimeout(250);
      expect((await drawn(page, line))[0].x, 'px to the left of its place, at the foot of the screen').toBeLessThan(-10);
      expect(await struck()).toBe(0);

      await bring(page, line, 0.6);
      await page.waitForTimeout(250);
      expect((await drawn(page, line))[0].x).toBeCloseTo(0, 0);
      expect(await struck()).toBeGreaterThan(0);
      expect(await struck()).toBeLessThan(1);

      await bring(page, line, 0.3);
      await page.waitForTimeout(250);
      expect((await drawn(page, line))[0].x).toBe(0);
      expect(await struck()).toBe(1);
      expect(await inPage(page, sectionFaults, 'trust')).toEqual([]);
      expect(await inPage(page, scrollsSideways)).toBe(false);
    });

    test('the reason under the "never" lines lights up word by word, and every word can be read throughout', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const reason = `${ROOT} .hf-why`;
      const lit = async () => (await drawn(page, `${reason} > span`)).map((word) => word.opacity);

      await bring(page, reason, 0.95);
      await page.waitForTimeout(250);
      const faint = await lit();
      expect(faint.length).toBeGreaterThan(5);
      expect(Math.max(...faint), 'no word lit at the foot of the screen').toBeLessThan(0.3);
      expect(Math.min(...faint), 'a faint word is still there to be read').toBeGreaterThan(0.25);

      await bring(page, reason, 0.6);
      await page.waitForTimeout(250);
      const part = await lit();
      expect(part[0]).toBe(1);
      expect(part[part.length - 1]).toBeLessThan(0.3);
      expect(part.every((word, i) => i === 0 || word <= part[i - 1]), 'lit in reading order').toBe(true);

      await bring(page, reason, 0.25);
      await page.waitForTimeout(250);
      expect(new Set(await lit())).toEqual(new Set([1]));
      // Scrolled past and back down to it from above: still lit.
      await bring(page, reason, -0.5);
      await page.waitForTimeout(250);
      expect(new Set(await lit())).toEqual(new Set([1]));
      expect(await inPage(page, sectionFaults, 'trust')).toEqual([]);
    });

    test('the plan cards come up into place as they reach the screen, and stay', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const cards = `${ROOT} .hf-plan`;
      await bring(page, `${ROOT} .hf-plans`, 0.99);
      await page.waitForTimeout(700);
      expect((await drawn(page, cards))[0].opacity, 'the first card, just under the screen').toBeLessThan(0.2);

      // One above the other, each card comes in as it reaches the screen itself: the last is
      // brought well onto it, and the ones before it are above.
      await bring(page, `${ROOT} .hf-plan:last-child`, 0.2);
      await expect.poll(async () => (await drawn(page, cards)).every((card) => card.opacity === 1 && card.flat && card.y === 0), { timeout: 3000 }).toBe(true);
      expect(await inPage(page, sectionFaults, 'pricing')).toEqual([]);
      // Both buttons can be pressed where they are drawn.
      for (const link of await page.locator(`${cards} a.hf-btn`).all()) await link.click({ trial: true });
    });

    test('the months stay pinned while their cards slide by, each category filled in in turn', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(`${ROOT} #features[data-pinned]`)).toHaveCount(1);
      const state = () =>
        page.evaluate(() => {
          const part = document.getElementById('features')!;
          const cards = [...part.querySelectorAll('[data-month]')];
          return {
            pin: Math.round(part.querySelector('.hf-pin')!.getBoundingClientRect().top),
            first: Math.round(cards[0].getBoundingClientRect().left),
            blank: cards.filter((card) => card.hasAttribute('data-off')).length,
          };
        });

      await through(page, 'features', 0);
      const start = await state();
      expect(start).toMatchObject({ pin: 0, blank: 6 });
      expect(await inPage(page, sectionFaults, 'features', 0)).toEqual([]);

      await through(page, 'features', 0.5);
      const middle = await state();
      expect(middle).toMatchObject({ pin: 0, blank: 3 });
      expect(middle.first).toBeLessThan(start.first - 100);

      await through(page, 'features', 1);
      const end = await state();
      expect(end).toMatchObject({ pin: 0, blank: 0 });
      expect(end.first).toBeLessThan(middle.first - 100);
      expect(await inPage(page, sectionFaults, 'features', 1)).toEqual([]);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    // The block of other features is the section after the months: Skip goes to it, not past it.
    test('Skip in the months lands on the block of features', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await through(page, 'features', 0.3);
      await page.locator('#features').getByRole('button', { name: 'Skip this part' }).click();
      await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById('more-features')!.getBoundingClientRect().top)), { timeout: 5000 }).toBeLessThanOrEqual(1);
    });

    // "Features" used to open "Correct it once", which is one feature. It opens the list of them.
    test('Features in the top bar opens the block of features, clear of the header', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      // Below 1000px the links are in the menu, which is a `details`.
      const menu = page.locator(`${ROOT} header .hf-menu > summary`);
      if (await menu.isVisible()) await menu.click();
      await page.locator(`${ROOT} header a[href="#more-features"]:visible`).first().click();
      const place = () =>
        page.evaluate(() => ({
          top: Math.round(document.getElementById('more-features')!.getBoundingClientRect().top),
          header: Math.round(document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom),
        }));
      // Where the browser stops a link to a section: 90px down (home.css), under the header.
      await expect.poll(async () => (await place()).top, { timeout: 8000 }).toBe(90);
      await page.waitForTimeout(400);
      const stood = await place();
      expect(stood.top).toBe(90);
      expect(stood.header).toBeLessThanOrEqual(stood.top);
      await expect(page.getByRole('heading', { level: 2, name: 'More than a sorted statement.' })).toBeInViewport();
      await expect(page.locator('#more-features [data-tile="people"]')).toBeInViewport();
      // The last strip of the months' pin is under the header here, and Skip stands in it.
      await expect(page.locator(`${ROOT} #features[data-pinned]`)).toHaveCount(1);
      await expect(page.locator('#features .hf-skip-part')).toBeHidden();
      // The tiles the link brought onto the screen come up, and are whole within a second or so.
      await expect(page.locator('#more-features [data-tile="people"]')).toHaveAttribute('data-in', 'go');
      await expect.poll(() => inPage(page, sectionFaults, 'more-features'), { timeout: 4000 }).toEqual([]);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('the tiles of the features block wait below the screen, come up once as they reach it, and the budget bars fill once', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const grid = '#more-features .hf-more-grid';
      const tiles = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('#more-features [data-tile]')].map((tile) => {
            const css = getComputedStyle(tile);
            return { mark: tile.getAttribute('data-in'), opacity: Number(css.opacity), low: new DOMMatrixReadOnly(css.transform).m42 };
          }),
        );
      const bars = () =>
        page.evaluate(() => ({
          mark: document.querySelector('#more-features .hf-more-bars')!.getAttribute('data-fill'),
          drawn: [...document.querySelectorAll<HTMLElement>('#more-features .hf-more-bars i')].map((bar) => new DOMMatrixReadOnly(getComputedStyle(bar).transform).a),
        }));
      const WAITS = { mark: 'wait', opacity: 0, low: 48 };
      const UP = { mark: 'go', opacity: 1, low: 0 };

      // From the top of the page the block is far below the screen: every tile waits, unseen.
      expect(await tiles()).toEqual(Array.from({ length: 7 }, () => WAITS));
      expect(await bars()).toEqual({ mark: 'wait', drawn: [0, 0, 0] });

      // The grid's top just under the foot of the screen: still waiting.
      await bring(page, grid, 1.02);
      await page.waitForTimeout(300);
      expect(await tiles()).toEqual(Array.from({ length: 7 }, () => WAITS));

      // Its top a fifth of the way up: the first tile comes up, and is whole within a second or
      // so. The last tile, further down the page at every size, still waits.
      await bring(page, grid, 0.8);
      await expect.poll(async () => (await tiles())[0], { timeout: 4000 }).toEqual(UP);
      expect((await tiles())[6]).toEqual(WAITS);
      await expect.poll(() => inPage(page, sectionFaults, 'more-features'), { timeout: 4000 }).toEqual([]);

      // The bars half-way up the screen: they fill.
      await bring(page, '#more-features .hf-more-bars', 0.5);
      await expect.poll(bars, { timeout: 4000 }).toEqual({ mark: 'go', drawn: [1, 1, 1] });

      // Back under the foot of the screen: once is once. No tile is hidden again, no bar emptied.
      await bring(page, grid, 1.02);
      await page.waitForTimeout(300);
      expect((await tiles())[0]).toEqual(UP);
      expect(await bars()).toEqual({ mark: 'go', drawn: [1, 1, 1] });

      // With the last tile high on the screen, all seven are up.
      await bring(page, '#more-features [data-tile="converter"]', 0.3);
      await expect.poll(tiles, { timeout: 4000 }).toEqual(Array.from({ length: 7 }, () => UP));
      await expect.poll(() => inPage(page, sectionFaults, 'more-features'), { timeout: 4000 }).toEqual([]);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('the ending is dark until its paper opens from a circle, and ends whole with its heading and button', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(`${ROOT} #final[data-pinned]`)).toHaveCount(1);
      const paper = () =>
        page.evaluate(() => {
          const flood = document.querySelector<HTMLElement>('#final [data-flood]')!;
          return {
            set: flood.style.getPropertyValue('--hf-flood-clip'),
            whole: getComputedStyle(flood).clipPath === 'none',
            heading: flood.querySelector('h2')!.getAttribute('data-rise'),
          };
        });

      await through(page, 'final', 0.1);
      expect(await paper()).toEqual({ set: 'circle(0px at 50% 46%)', whole: false, heading: 'wait' });

      await through(page, 'final', 0.5);
      const half = await paper();
      expect(half.whole).toBe(false);
      expect(Number(/^circle\(([\d.]+)px at 50% 46%\)$/.exec(half.set)?.[1])).toBeGreaterThan(100);
      expect(half.heading).toBe('go');

      await through(page, 'final', 1);
      expect(await paper()).toEqual({ set: 'none', whole: true, heading: 'go' });
      expect(await inPage(page, sectionFaults, 'final', 1)).toEqual([]);
      await page.locator(`${ROOT} #final a`).click({ trial: true });
      expect(problems).toEqual([]);
    });

    test('Ask Fyn: beside a phone the question scrolled to is answered until one is pressed; upright it is a chat inside the phone', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const beside = width >= 1000;
      await expect(page.locator(`${ROOT} .hf-questions[data-phone]`)).toHaveCount(beside ? 1 : 0);
      await expect(page.locator(`${ROOT} .hf-questions[data-chat]`)).toHaveCount(beside ? 0 : 1);
      const toQuestion = async (n: number) => {
        await bring(page, `#ask-fyn button[data-question="${n}"]`, 0.45);
        // The answer comes in a moment after its question, and then its figure counts up.
        await page.waitForTimeout(1600);
      };
      const figures = () => page.evaluate(() => [...document.querySelectorAll('#ask-fyn [data-answer] b')].map((figure) => `${figure.textContent}${figure.getAttribute('aria-hidden') ?? ''}`));
      const turn = () => page.evaluate(() => [...document.querySelectorAll('#ask-fyn .hf-question')].findIndex((question) => question.hasAttribute('data-turn')));

      if (!beside) {
        // What the phone does in one column is asked in askfyn-phone.spec.ts, at several sizes.
        await expect(page.locator('#ask-fyn .hf-phone')).toBeVisible();
        expect(problems).toEqual([]);
        return;
      }

      // Until the first question is well on the screen the phone's chat is empty.
      const real = await figures();
      await bring(page, '#ask-fyn button[data-question="0"]', 0.85);
      await page.waitForTimeout(700);
      expect(await turn()).toBe(-1);
      expect(await inPage(page, sectionFaults, 'ask-fyn', -1)).toEqual([]);
      // The phone is turned to the visitor in three dimensions, and stands still once it faces them.
      const pose = () => page.evaluate(() => document.querySelector<HTMLElement>('#ask-fyn .hf-questions')!.style.getPropertyValue('--hf-pose'));
      expect(await pose()).toMatch(/^translateY\(-?[\d.]+px\) rotateY\(-?[\d.]+deg\) rotateX\(-?[\d.]+deg\) rotateZ\(-?[\d.]+deg\)$/);

      for (const n of [0, 2, 3, 1]) {
        await toQuestion(n);
        expect(await turn(), `scrolled to question ${n}`).toBe(n);
        expect(await inPage(page, sectionFaults, 'ask-fyn', n)).toEqual([]);
        // Whatever counted has ended on the page's own figure, and is read out again.
        await expect.poll(figures, { message: `figures after question ${n}`, timeout: 4000 }).toEqual(real);
      }

      // A press: that question's answer, said to a screen reader too, and scrolling asks no more.
      await page.locator('#ask-fyn button[data-question="3"]').click();
      await page.waitForTimeout(1600);
      expect(await turn()).toBe(3);
      await expect(page.locator('#ask-fyn button[data-question="3"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#ask-fyn [aria-live="polite"]')).toHaveText(/₹1,900 left/);
      await toQuestion(0);
      expect(await turn()).toBe(3);
      expect(await inPage(page, sectionFaults, 'ask-fyn', 3)).toEqual([]);

      // Un-pressed, its answer stays in the phone.
      await toQuestion(3);
      await page.locator('#ask-fyn button[data-question="3"]').click();
      await expect(page.locator('#ask-fyn button[data-question="3"]')).toHaveAttribute('aria-pressed', 'false');
      await page.waitForTimeout(300);
      expect(await turn()).toBe(3);

      // Every question can be reached and pressed with the keyboard, and what it shows is seen.
      await page.locator('#ask-fyn button[data-question="1"]').focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(1600);
      expect(await turn()).toBe(1);
      const seen = await page.evaluate(() => {
        const frame = document.querySelector('#ask-fyn .hf-phone')!.getBoundingClientRect();
        return frame.top >= 0 && frame.bottom <= window.innerHeight;
      });
      expect(seen, 'the phone is whole on the screen after a press from the keyboard').toBe(true);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('the nine questions are closed until one is pressed, and all are open for a print', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const items = page.locator(`${ROOT} #faq details`);
      const isOpen = () => items.evaluateAll((all) => all.map((item) => (item as HTMLDetailsElement).open));
      await expect(items).toHaveCount(9);
      expect(await isOpen()).toEqual(Array(9).fill(false));

      await bring(page, '#faq details:nth-of-type(2) summary', 0.4);
      const answer = items.nth(1).locator('p');
      await expect(answer).toBeHidden();
      await items.nth(1).locator('summary').click();
      await expect(answer).toBeVisible();
      expect(await isOpen()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n === 2));

      // With the keyboard too, and a second press closes it.
      await items.nth(4).locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(items.nth(4).locator('p')).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(items.nth(4).locator('p')).toBeHidden();

      // A print has every answer; afterwards only the visitor's own one is open.
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      expect(await isOpen()).toEqual(Array(9).fill(true));
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      expect(await isOpen()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n === 2));
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    // The paper is shut over the last button for the first fifth of the pin. A visitor who gets
    // there with Tab must still see what has the focus.
    test('the paper is whole whenever the last button has the keyboard, wherever the pin is', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await through(page, 'final', 0.05);
      const whole = () => page.evaluate(() => getComputedStyle(document.querySelector('#final [data-flood]')!).clipPath === 'none');
      expect(await whole()).toBe(false);
      await page.locator(`${ROOT} #final a`).focus();
      expect(await whole()).toBe(true);
      const seen = await page.evaluate(() => {
        const link = document.querySelector('#final a')!;
        const box = link.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { hit: !!hit && link.contains(hit), onScreen: box.top >= 0 && box.bottom <= window.innerHeight };
      });
      expect(seen).toEqual({ hit: true, onScreen: true });
    });
  });
}

test.describe('with the film on, at 1440x860, with a mouse', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('a plan card leans towards the mouse over it and straightens when the mouse leaves', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    test.skip(!(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)), 'this browser reports no mouse');
    await bring(page, `${ROOT} .hf-plans`, 0.2);
    const plus = `${ROOT} .hf-plan[data-plan="plus"]`;
    await expect.poll(async () => (await drawn(page, plus))[0].flat, { timeout: 3000 }).toBe(true);

    const box = (await page.locator(plus).boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.15);
    await expect.poll(async () => (await drawn(page, plus))[0].flat, { timeout: 3000 }).toBe(false);
    await page.mouse.move(5, 5);
    await expect.poll(async () => (await drawn(page, plus))[0].flat, { timeout: 3000 }).toBe(true);
  });

  test('the rows of names run opposite ways with the scrolling, and on their own', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await bring(page, '#categories', 0.4);
    await page.waitForTimeout(400);
    const rows = `${ROOT} [data-drift]`;
    const first = await drawn(page, rows);
    await page.waitForTimeout(500);
    const later = await drawn(page, rows);
    // 24px a second, the second row at 0.8 of it the other way.
    expect(later[0].x - first[0].x, 'the first row, px in half a second').toBeLessThan(-6);
    expect(later[1].x - first[1].x, 'the second row, px in half a second').toBeGreaterThan(4);
    expect(await inPage(page, sectionFaults, 'categories')).toEqual([]);
    expect(await inPage(page, scrollsSideways)).toBe(false);
    // A second set of names is drawn, for the row to run without an end, and is nothing to a screen reader.
    await expect(page.locator(`${rows} li[data-copy]`).first()).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: /^Groceries$/ })).toHaveCount(1);
  });
});

test.describe('with the film on, a window made narrow before the ending has been reached', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  // A heading still to come is held with a delay written on each of its words. That delay must
  // hold back nothing but the word's rise: held back, a word kept the wide window's type size for
  // a moment after the resize, the ending was measured too tall to pin, and it stayed plain.
  for (const [width, height] of [
    [390, 800],
    [844, 390],
  ]) {
    test(`at ${width}x${height} the ending is still pinned, and its held words are the new size at once`, async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const ending = `${ROOT} #final`;
      await expect(page.locator(`${ending}[data-pinned] h2[data-rise="wait"]`)).toHaveCount(1);

      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      const sizes = await page.evaluate(
        (sel) =>
          new Promise<{ heading: string; words: string[] }>((done) => {
            requestAnimationFrame(() => {
              const heading = document.querySelector(`${sel} h2`)!;
              done({
                heading: getComputedStyle(heading).fontSize,
                words: [...heading.querySelectorAll('.hf-w > span')].map((word) => getComputedStyle(word).fontSize),
              });
            });
          }),
        ending,
      );
      expect([...new Set(sizes.words)], 'the type size of every held word, one frame after the resize').toEqual([sizes.heading]);

      // Long enough for the film to have measured again, and for the longest word delay to pass.
      await page.waitForTimeout(900);
      await expect(page.locator(`${ending}[data-pinned]`), 'the ending, still pinned').toHaveCount(1);
      expect(await page.evaluate(scrollsSideways)).toBe(false);
    });
  }
});

test.describe('on the plain page, at 1440x860', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'reduce' } });

  test('nothing after the film moves: the names wrap, the lines are struck, the price changes at once', async ({ page }) => {
    const { problems } = await open(page);
    await expect(page.locator(ANY_FILM)).toHaveCount(0);

    await bring(page, '#categories', 0.3);
    await page.waitForTimeout(300);
    await expect(page.locator(`${ROOT} [data-drift] li[data-copy]`).first()).toBeHidden();
    expect(await page.locator(`${ROOT} [data-drift] li:visible`).count()).toBe(12);
    expect((await drawn(page, `${ROOT} [data-drift]`)).every((row) => row.x === 0)).toBe(true);
    expect(await page.locator(`${ROOT} [data-rise]`).count()).toBe(0);
    expect(await page.locator(`${ROOT} main ~ * [style*="--hf-"], ${ROOT} .hf-band [style], ${ROOT} .hf-section [style*="transform"]`).count()).toBe(0);

    await bring(page, `${ROOT} [data-never="0"]`, 0.95);
    await page.waitForTimeout(300);
    expect((await drawn(page, `${ROOT} [data-never]`)).every((line) => line.x === 0)).toBe(true);
    await bring(page, `${ROOT} .hf-why`, 0.95);
    await page.waitForTimeout(300);
    expect((await drawn(page, `${ROOT} .hf-why > span`)).every((word) => word.opacity === 1)).toBe(true);

    await bring(page, '#pricing .hf-cycle', 0.3);
    expect((await drawn(page, `${ROOT} .hf-plan`)).every((card) => card.opacity === 1 && card.flat)).toBe(true);
    await watchPrice(page);
    await page.getByRole('button', { name: 'Yearly', exact: true }).click();
    await expect(page.locator(PRICE)).toHaveText('₹1,999');
    await page.waitForTimeout(900);
    expect([...new Set(await priceSeen(page))]).toEqual(['₹249', '₹1,999']);
    expect(await inPage(page, scrollsSideways)).toBe(false);
    expect(problems).toEqual([]);
  });

  test('nothing is pinned: the months are a grid already filled in, the ending a paper section', async ({ page }) => {
    const { problems } = await open(page);
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await expect(page.locator(`${ROOT} [data-pinned], ${ROOT} [data-off], ${ROOT} [data-fit]`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Skip this part' })).toHaveCount(0);

    await bring(page, '#features', 0.1);
    const months = await page.evaluate(() => {
      const part = document.getElementById('features')!;
      const cards = [...part.querySelectorAll<HTMLElement>('[data-month]')];
      return {
        tall: part.getBoundingClientRect().height < window.innerHeight * 2.5,
        rows: new Set(cards.map((card) => Math.round(card.getBoundingClientRect().top))).size,
        filled: cards.every((card) => {
          const category = card.querySelector('.hf-month-category')!;
          return getComputedStyle(category).transform === 'none' && category.getBoundingClientRect().height >= 30 && getComputedStyle(card.querySelector('.hf-month-note')!).opacity === '1';
        }),
        inside: cards.every((card) => card.getBoundingClientRect().left >= 0 && card.getBoundingClientRect().right <= document.documentElement.clientWidth),
      };
    });
    expect(months).toEqual({ tall: true, rows: 2, filled: true, inside: true });
    expect(await inPage(page, sectionFaults, 'features', 0)).toEqual([]);

    // The block of features stands still: seven tiles, nothing in it moved or faded.
    await bring(page, '#more-features .hf-more-grid', 0.2);
    await expect(page.locator('#more-features [data-tile]')).toHaveCount(7);
    expect((await drawn(page, '#more-features [data-tile]')).every((tile) => tile.opacity === 1 && tile.flat && tile.x === 0 && tile.y === 0)).toBe(true);
    expect(await inPage(page, sectionFaults, 'more-features')).toEqual([]);
    await expect(page.locator('#more-features a')).toHaveAttribute('href', '/bank-statement-to-excel');

    await bring(page, '#final a', 0.5);
    const ending = await page.evaluate(() => {
      const part = document.getElementById('final')!;
      const flood = part.querySelector('[data-flood]')!;
      return { clip: getComputedStyle(flood).clipPath, position: getComputedStyle(flood).position, short: part.getBoundingClientRect().height < window.innerHeight * 1.5 };
    });
    expect(ending).toEqual({ clip: 'none', position: 'static', short: true });
    expect(await inPage(page, sectionFaults, 'final', 1)).toEqual([]);

    // Ask Fyn is the list: four answers, each under its question, and no phone.
    await expect(page.locator(`${ROOT} [data-phone], ${ROOT} [data-turn], ${ROOT} [data-chat], ${ROOT} [data-said]`)).toHaveCount(0);
    await bring(page, '#ask-fyn .hf-questions', 0.2);
    await expect(page.locator('#ask-fyn .hf-phone')).toBeHidden();
    expect(await page.locator('#ask-fyn .hf-fyn:visible').count()).toBe(4);
    expect(await page.locator('#ask-fyn .hf-me:visible').count()).toBe(0);
    expect(await inPage(page, sectionFaults, 'ask-fyn', 0)).toEqual([]);

    // The nine questions are closed here too, and open when pressed.
    await expect(page.locator(`${ROOT} #faq details`)).toHaveCount(9);
    await expect(page.locator(`${ROOT} #faq details[open]`)).toHaveCount(0);
    await page.locator(`${ROOT} #faq summary`).first().click();
    await expect(page.locator(`${ROOT} #faq details`).first().locator('p')).toBeVisible();
    expect(problems).toEqual([]);
  });
});
