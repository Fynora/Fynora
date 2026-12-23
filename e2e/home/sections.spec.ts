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
      expect(new Set(up).size, 'different prices shown on the way').toBeGreaterThan(8);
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
      await expect(headings).toHaveCount(5);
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
});
