import { expect, test, type Page } from '@playwright/test';
import { inPage, scrollsSideways, sectionFaults } from './geometry';
import { ROOT, open } from './open';

/**
 * The Ask Fyn phone in one column.
 *
 * A phone that holds the whole conversation is longer than a phone's screen. So where a phone no
 * taller than the screen can still hold each question with its answer, the page draws that one:
 * it stays on the screen while its track is scrolled, and each share of the track asks the next
 * question, the earlier ones going up out of its screen. Where it cannot, the tall phone with the
 * whole conversation is what remains.
 */
const FILM_ON = `${ROOT}[data-film="on"]`;
const LIST = '#ask-fyn .hf-questions';
const QUESTION = (n: number) => `#ask-fyn button[data-question="${n}"]`;

/** Takes the page `part` (0 to 1) of the way into question `n`'s share of the phone's track. */
const toShare = (page: Page, n: number, part = 0.3) =>
  page.evaluate(
    ([step, into]) => {
      const list = document.querySelector('#ask-fyn .hf-questions')!;
      const frame = list.querySelector('.hf-phone')!;
      const track = list.getBoundingClientRect();
      const share = (track.height - frame.getBoundingClientRect().height) / 3.5;
      window.scrollTo({ top: track.top + window.scrollY - Number.parseFloat(getComputedStyle(frame).top) + (step + into) * share, behavior: 'instant' });
    },
    [n, part] as const,
  );

/** Brings the top of the track to a fraction of the way down the screen. */
const trackAt = (page: Page, at: number) =>
  page.evaluate((fraction) => {
    const track = document.querySelector('#ask-fyn .hf-questions')!.getBoundingClientRect();
    window.scrollTo({ top: track.top + window.scrollY - window.innerHeight * fraction, behavior: 'instant' });
  }, at);

/** Where the phone is, and which question is its newest (-1: none). */
const phone = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('#ask-fyn .hf-questions')!;
    const box = list.querySelector('.hf-phone')!.getBoundingClientRect();
    return {
      top: box.top,
      bottom: box.bottom,
      height: box.height,
      header: document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom,
      screen: window.innerHeight,
      turn: [...list.querySelectorAll('.hf-question')].findIndex((question) => question.hasAttribute('data-turn')),
    };
  });

const figures = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('#ask-fyn [data-answer] b')].map((figure) => `${figure.textContent}${figure.getAttribute('aria-hidden') ?? ''}`));

for (const [width, height] of [
  // A phone with its browser's bars away, and with them showing.
  [393, 740],
  [393, 659],
  // A small phone, and the narrowest and shortest screen the film runs on.
  [375, 553],
  [320, 560],
  // A tablet held upright, and the widest screen that is still one column.
  [768, 1024],
  [999, 700],
] as const) {
  test.describe(`the Ask Fyn phone in one column, at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('the phone is no taller than the screen, and stays whole on it while its track is scrolled', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(`${LIST}[data-chat][data-fit]`)).toHaveCount(1);
      await expect(page.locator(`${LIST}[data-phone]`)).toHaveCount(0);

      const tops: number[] = [];
      for (const [n, part] of [
        [0, 0.1],
        [0, 0.9],
        [1, 0.5],
        [2, 0.5],
        [3, 0.1],
        [3, 0.4],
      ] as const) {
        await toShare(page, n, part);
        await page.waitForTimeout(120);
        const at = await phone(page);
        expect(at.height, `the phone's height, on a screen with ${at.screen - at.header}px under the header`).toBeLessThanOrEqual(at.screen - at.header);
        expect(at.top, `the phone's top, ${part} into question ${n}`).toBeGreaterThanOrEqual(at.header);
        expect(at.bottom, `the phone's foot, ${part} into question ${n}`).toBeLessThanOrEqual(at.screen);
        tops.push(at.top);
      }
      expect(Math.max(...tops) - Math.min(...tops), 'how far the phone moved while its track was scrolled, px').toBeLessThanOrEqual(1);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('each question is asked in its turn as the track is scrolled, and taken back going up the page', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(`${LIST}[data-fit]`)).toHaveCount(1);
      const real = await figures(page);

      // The phone is still coming up the screen: its chat is empty.
      await trackAt(page, 0.6);
      await page.waitForTimeout(400);
      expect((await phone(page)).turn).toBe(-1);
      expect(await inPage(page, sectionFaults, 'ask-fyn', -1)).toEqual([]);

      for (const n of [0, 1, 2, 3]) {
        await toShare(page, n);
        // The answer comes in a moment after its question, and then its figure counts up.
        await page.waitForTimeout(1700);
        expect((await phone(page)).turn, `in question ${n}'s share of the track`).toBe(n);
        expect(await inPage(page, sectionFaults, 'ask-fyn', n), `in question ${n}'s share of the track`).toEqual([]);
        await expect(page.locator(QUESTION(n))).toBeVisible();
        // Whatever counted has ended on the page's own figure, and is read out again.
        await expect.poll(() => figures(page), { message: `figures after question ${n}`, timeout: 4000 }).toEqual(real);
      }

      // Back up the page: the second question is the newest again.
      await toShare(page, 1);
      await page.waitForTimeout(900);
      expect((await phone(page)).turn).toBe(1);
      expect(await inPage(page, sectionFaults, 'ask-fyn', 1)).toEqual([]);

      // Past the end of the track the phone leaves with its last answer, and keeps it off the screen.
      await toShare(page, 3, 0.49);
      await page.waitForTimeout(900);
      await page.evaluate(() => window.scrollBy({ top: document.querySelector('#ask-fyn .hf-questions')!.getBoundingClientRect().bottom + 40, behavior: 'instant' }));
      await page.waitForTimeout(300);
      expect((await phone(page)).turn).toBe(3);

      // And from the top of the page it starts empty again.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(300);
      await trackAt(page, 0.6);
      await page.waitForTimeout(700);
      expect((await phone(page)).turn).toBe(-1);
      expect(await inPage(page, sectionFaults, 'ask-fyn', -1)).toEqual([]);
      expect(await inPage(page, scrollsSideways)).toBe(false);
      expect(problems).toEqual([]);
    });

    test('a question is still a button, and a press does not stop the scrolling from asking the rest', async ({ page }) => {
      const { problems } = await open(page);
      await toShare(page, 1);
      await page.waitForTimeout(1700);
      await page.locator(QUESTION(1)).click();
      await expect(page.locator(QUESTION(1))).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#ask-fyn [aria-live="polite"]')).toHaveText(/₹73,199/);
      await page.waitForTimeout(300);
      expect((await phone(page)).turn).toBe(1);

      await toShare(page, 3);
      await page.waitForTimeout(1700);
      expect((await phone(page)).turn).toBe(3);
      expect(await inPage(page, sectionFaults, 'ask-fyn', 3)).toEqual([]);
      expect(problems).toEqual([]);
    });

    test('with the keyboard each question is brought to its own place on the track, whole phone on the screen', async ({ page, browserName }) => {
      const { problems } = await open(page);
      // Safari's Tab goes past buttons unless Option is held with it.
      const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
      const back = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
      // The keyboard arrives from far above the phone.
      await page.locator(QUESTION(0)).focus();
      await page.keyboard.press(tab);
      const held = () => page.evaluate(() => document.activeElement?.getAttribute('data-question') ?? null);
      expect(await held()).toBe('1');

      for (const [key, n] of [
        ['', 1],
        [tab, 2],
        [tab, 3],
        [back, 2],
      ] as const) {
        if (key) await page.keyboard.press(key);
        await page.waitForTimeout(1700);
        expect(await held(), `after ${key || 'the first Tab'}`).toBe(String(n));
        const at = await phone(page);
        expect(at.turn, `the newest question with the keyboard on question ${n}`).toBe(n);
        expect(at.top, 'the phone’s top').toBeGreaterThanOrEqual(at.header);
        expect(at.bottom, 'the phone’s foot').toBeLessThanOrEqual(at.screen);
        expect(await inPage(page, sectionFaults, 'ask-fyn', n), `the keyboard on question ${n}`).toEqual([]);
      }

      // The keyboard goes away: the page is already at that question's place, so nothing changes.
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await page.waitForTimeout(600);
      expect((await phone(page)).turn).toBe(2);
      expect(await inPage(page, sectionFaults, 'ask-fyn', 2)).toEqual([]);
      expect(problems).toEqual([]);
    });
  });
}

test.describe('the Ask Fyn phone in one column, where a phone no taller than the screen has no room for an answer', () => {
  test.use({ viewport: { width: 390, height: 800 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('the whole conversation is in one tall phone, each question said as it comes up the screen', async ({ page }) => {
    const { problems } = await open(page);
    await expect(page.locator(`${LIST}[data-fit]`)).toHaveCount(1);
    // No screen the film runs on is this short of room at the page's own text size: the phone that
    // fits is made too small to hold an answer, and the page measures again.
    await page.addStyleTag({ content: '#ask-fyn .hf-questions[data-fit] { --hf-phone-h: 300px !important; }' });
    await page.setViewportSize({ width: 390, height: 802 });
    await expect(page.locator(`${LIST}[data-chat]`)).toHaveCount(1);
    await expect(page.locator(`${LIST}[data-fit]`)).toHaveCount(0);

    const said = () => page.evaluate(() => [...document.querySelectorAll('#ask-fyn .hf-question')].map((question) => question.hasAttribute('data-said')));
    const turn = () => page.evaluate(() => [...document.querySelectorAll('#ask-fyn .hf-question')].findIndex((question) => question.hasAttribute('data-turn')));
    const bring = (selector: string, at: number) =>
      page.evaluate(
        ([sel, fraction]) => {
          const el = document.querySelector(sel as string)!;
          window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - window.innerHeight * (fraction as number), behavior: 'instant' });
        },
        [selector, at] as const,
      );

    // Nothing is said while the chat is still below the screen.
    expect(await said()).toEqual([false, false, false, false]);
    await expect(page.locator('#ask-fyn .hf-phone')).toBeVisible();

    // Each question is said as it comes up the screen, with its answer, and the ones before it.
    for (const n of [0, 1, 2, 3]) {
      await bring(QUESTION(n), 0.8);
      await page.waitForTimeout(900);
      expect(await said(), `scrolled to question ${n}`).toEqual([0, 1, 2, 3].map((i) => i <= n));
      await expect(page.locator(QUESTION(n))).toBeVisible();
      expect(await inPage(page, sectionFaults, 'ask-fyn', n)).toEqual([]);
    }

    // Scrolled away and back, all of it is still said.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(200);
    await bring(LIST, 0.2);
    await page.waitForTimeout(300);
    expect(await said()).toEqual([true, true, true, true]);
    expect(await turn()).toBe(-1);
    expect(await inPage(page, sectionFaults, 'ask-fyn', 0)).toEqual([]);

    // A question is still a button: pressed, it is said to a screen reader too.
    await bring(QUESTION(2), 0.4);
    await page.locator(QUESTION(2)).click();
    await expect(page.locator(QUESTION(2))).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#ask-fyn [aria-live="polite"]')).toHaveText(/₹4,100/);
    expect(await turn()).toBe(-1);
    expect(await inPage(page, scrollsSideways)).toBe(false);
    expect(problems).toEqual([]);
  });
});
