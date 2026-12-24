import { expect, test, type Page } from '@playwright/test';
import { FILM } from '../../frontend/src/pages/landing/home/motion/timeline';
import { ROOT, open } from './open';

/**
 * The film for a visitor who does not see it or does not point at it: a screen reader, a
 * keyboard, and a browser that has translated the page.
 *
 * The film shows one step at a time, but the page still holds all four, in order, for a screen
 * reader. The keyboard reaches only what is on the screen. And a translator rewrites the page's
 * text nodes under the page's feet, which neither React nor the film may trip over.
 */
const FILM_ON = `${ROOT}[data-film="on"]`;
const SCENES = ['hero', 'check', 'sort', 'see'] as const;
/** Screens into the film: Upload, the middle of Check, the middle of Sort, the end of See. */
const MOMENTS = [0, 1.5, 2.5, 4.2];

/** The step the film is at, a number of screens in: 0 Upload, 1 Check, 2 Sort, 3 See. */
const stepAt = (u: number): number => FILM.railFrom.reduce<number>((step, from, i) => (u >= from - 0.01 ? i : step), 0);

/**
 * Scrolls a number of screens into the film and waits for it to come to rest there.
 *
 * The pictures trail the scrolling, and a frame closes a set share of the gap however long it
 * took, so how long the film needs is a number of frames, not an amount of time. A fixed wait of
 * 1.1s was enough on a desk machine and not on the CI machine's WebKit, where the "kept" number
 * had not started counting when it was read. Three readings the same, two frames apart, is rest:
 * the same rule film.spec.ts uses.
 */
async function filmAt(page: Page, u: number): Promise<void> {
  await page.evaluate((screens) => {
    const top = document.getElementById('film')!.getBoundingClientRect().top + window.scrollY;
    const screen = document.querySelector('[data-screen]')!.getBoundingClientRect().height;
    window.scrollTo({ top: top + screens * screen, behavior: 'instant' });
  }, u);
  const read = () =>
    page.evaluate(
      () =>
        new Promise<string>((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              const seen: (number | string)[] = [window.scrollY];
              for (const el of document.querySelectorAll('[data-stage], [data-stage] *')) {
                const r = el.getBoundingClientRect();
                seen.push(r.x, r.y, r.width, r.height, getComputedStyle(el).opacity);
              }
              for (const el of document.querySelectorAll('[data-counter]')) seen.push(el.textContent ?? '');
              done(seen.join(' '));
            }),
          ),
        ),
    );
  let last = '';
  let same = 0;
  for (let tries = 0; tries < 400 && same < 3; tries += 1) {
    const now = await read();
    same = now === last ? same + 1 : 0;
    last = now;
  }
  expect(same, `the film came to rest ${u} screens in`).toBe(3);
}

const squeeze = (text: string) => text.replace(/\s+/g, '');

/** The headings a screen reader finds under an element, in order, without their spaces. */
async function headings(page: Page, selector: string): Promise<string[]> {
  const tree = await page.locator(selector).ariaSnapshot();
  return [...tree.matchAll(/- heading "((?:[^"\\]|\\.)*)"/g)].map((found) => squeeze(found[1].replace(/\\(.)/g, '$1')));
}

/** Each step's own heading as the page names it, in the order of the story. */
const stepHeadings = (page: Page) =>
  page.evaluate(
    (scenes) =>
      scenes.map((scene) => {
        const heading = document.querySelector(`[data-scene="${scene}"] :is(h1, h2, h3)`)!;
        return (heading.getAttribute('aria-label') ?? heading.textContent ?? '').replace(/\s+/g, '');
      }),
    SCENES,
  );

/** Where in the film a keyboard can go: the steps, and the foot row (Skip and the rail). Runs in the page. */
function reachable(): string[] {
  const film = document.getElementById('film')!;
  const found = new Set<string>();
  for (const el of film.querySelectorAll<HTMLElement>('a[href], button, summary, [tabindex]')) {
    if (el.tabIndex < 0 || (el as HTMLButtonElement).disabled || el.closest('[inert]')) continue;
    if (el.getClientRects().length === 0 || getComputedStyle(el).visibility !== 'visible') continue;
    found.add(el.closest('[data-scene]')?.getAttribute('data-scene') ?? (el.closest('[data-foot]') ? 'foot' : `outside any step: ${el.outerHTML.slice(0, 80)}`));
  }
  return [...found].sort();
}

/** Wraps every piece of text under `main` in a `font` element, as Chrome's translation does. Runs in the page. */
function translate(): number {
  const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode.nodeValue!.trim()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const font = document.createElement('font');
    text.replaceWith(font);
    font.append(text);
  }
  return texts.length;
}

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`with the film on, at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('a screen reader finds the four steps in order wherever the film is, and the keyboard only the step on screen', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const story = await stepHeadings(page);
      expect(new Set(story).size, 'four different step headings').toBe(4);

      for (const u of MOMENTS) {
        await filmAt(page, u);
        const read = (await headings(page, '#film')).filter((name) => story.includes(name));
        expect.soft(read, `the step headings a screen reader finds, ${u} screens in`).toEqual(story);
        const allowed = [SCENES[stepAt(u)], 'foot'];
        const stray = (await page.evaluate(reachable)).filter((place) => !allowed.includes(place));
        expect.soft(stray, `where the keyboard can go besides ${allowed.join(' and ')}, ${u} screens in`).toEqual([]);
      }
      expect(problems).toEqual([]);
    });

    test('Tab walks the header and the step on screen, and no other step', async ({ page, browserName }) => {
      // Safari on a Mac leaves links out of the Tab order unless the visitor has asked for them,
      // and the test engine does the same: what Tab reaches there says nothing about this page.
      test.skip(browserName === 'webkit', 'WebKit leaves links out of the Tab order by default');
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await filmAt(page, 2.5);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

      const visited: string[] = [];
      for (let presses = 0; presses < 60; presses += 1) {
        await page.keyboard.press('Tab', { delay: 20 });
        const at = await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return 'nowhere';
          if (el.closest('header')) return 'header';
          if (el.closest('[data-scene]')) return el.closest('[data-scene]')!.getAttribute('data-scene')!;
          if (el.closest('[data-foot]')) return 'foot';
          return el.closest('#film') ? 'film' : 'beyond';
        });
        if (at === 'beyond' && visited.includes('header')) break;
        visited.push(at);
      }
      expect(visited, 'Tab reached the header').toContain('header');
      expect(visited, 'Tab reached Skip or the rail').toContain('foot');
      // Sort has nothing to press, so Tab goes from the header straight to the foot row.
      expect([...new Set(visited)].filter((place) => place !== 'sort' && SCENES.includes(place as (typeof SCENES)[number])), 'the other steps Tab went into').toEqual([]);
      expect(visited, 'Tab stayed out of the rest of the film').not.toContain('film');
    });

    test('a number part-way through its count is kept from a screen reader, and whole numbers are not', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      // Past the end of the film every number has finished: these are the page's own.
      await filmAt(page, 4.3);
      const read = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[data-counter]')].map((el) => ({
            name: el.getAttribute('data-counter')!,
            text: el.textContent ?? '',
            hidden: el.getAttribute('aria-hidden') === 'true',
          })),
        );
      const whole = Object.fromEntries((await read()).map((counter) => [counter.name, counter.text]));
      expect((await read()).filter((counter) => counter.hidden), 'numbers hidden at the end of the film').toEqual([]);

      let partWay = 0;
      for (let u = 0; u <= 4.2; u += 0.3) {
        await filmAt(page, u);
        for (const counter of await read()) {
          const part = counter.text !== whole[counter.name];
          if (part) partWay += 1;
          expect.soft(counter.hidden, `"${counter.name}" reading ${counter.text}, ${u.toFixed(1)} screens in, is hidden`).toBe(part);
        }
      }
      expect(partWay, 'numbers caught part-way through a count').toBeGreaterThan(3);
      // Anything drawn on a canvas is decoration, and says so.
      await expect(page.locator(`${ROOT} canvas:not([aria-hidden="true"])`)).toHaveCount(0);
    });
  });
}

for (const motion of ['no-preference', 'reduce'] as const) {
  test.describe(motion === 'reduce' ? 'on the plain page, at 1440x860' : 'with the film on, at 1440x860', () => {
    test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: motion } });

    test('a pressed bar part and a pressed question are announced politely', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(motion === 'reduce' ? 0 : 1);
      if (motion !== 'reduce') await filmAt(page, 4.2);

      const detail = page.locator(`${ROOT} [data-detail]`);
      await expect(detail).toHaveAttribute('aria-live', 'polite');
      const hint = await detail.innerText();
      await page.locator(`${ROOT} [data-scene="see"] .hf-legend button`).first().click();
      await expect(detail.locator('li').first()).toBeVisible();
      expect(await detail.innerText()).not.toBe(hint);

      const said = page.locator(`${ROOT} #ask-fyn [aria-live="polite"]`);
      await expect(said).toHaveCount(1);
      const question = page.locator(`${ROOT} #ask-fyn .hf-question button`).nth(1);
      await question.scrollIntoViewIfNeeded();
      await question.click();
      await expect(said).not.toBeEmpty();
      expect(problems).toEqual([]);
    });

    test('a translated page still scrolls, shows a bar part’s payments, changes its price and answers a question', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(motion === 'reduce' ? 0 : 1);
      expect(await page.evaluate(translate), 'pieces of text wrapped').toBeGreaterThan(100);

      if (motion !== 'reduce') for (const u of [0.6, 1.2, 1.8, 2.4, 3, 3.6, 4.2]) await filmAt(page, u);

      const detail = page.locator(`${ROOT} [data-detail]`);
      const hint = await detail.innerText();
      await page.locator(`${ROOT} [data-scene="see"] .hf-legend button`).first().click();
      await expect(detail.locator('li').first()).toBeVisible();
      expect(await detail.innerText()).not.toBe(hint);

      const price = page.locator(`${ROOT} [data-plan="plus"] [data-price]`);
      await page.locator(`${ROOT} #pricing .hf-cycle`).scrollIntoViewIfNeeded();
      await expect(price).toHaveText('₹249');
      await page.getByRole('button', { name: 'Yearly', exact: true }).click();
      await expect(price).toHaveText('₹1,999', { timeout: 2000 });
      await page.getByRole('button', { name: 'Monthly', exact: true }).click();
      await expect(price).toHaveText('₹249', { timeout: 2000 });

      const question = page.locator(`${ROOT} #ask-fyn .hf-question button`).nth(1);
      await question.scrollIntoViewIfNeeded();
      await question.click();
      await expect(question).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator(`${ROOT} #ask-fyn [aria-live="polite"]`)).not.toBeEmpty();

      // Back to the top and through the film once more: the numbers still count, and say what
      // the page says at the end.
      if (motion !== 'reduce') {
        await filmAt(page, 1.3);
        await filmAt(page, 4.3);
        await expect(page.locator(`${ROOT} [data-counter="rows"]`)).toHaveText(/12/);
      }
      expect(problems).toEqual([]);
    });
  });
}

test.describe('the whole page, at 1440x860', () => {
  test.use({ viewport: { width: 1440, height: 860 } });

  test('a screen reader finds the same headings in the same order with the film on as on the plain page', async ({ browser }) => {
    const read = async (reducedMotion: 'reduce' | 'no-preference') => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, reducedMotion });
      const page = await context.newPage();
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(reducedMotion === 'reduce' ? 0 : 1);
      const found = await headings(page, 'main');
      await context.close();
      return found;
    };
    const plain = await read('reduce');
    expect(plain.length, 'headings on the plain page').toBeGreaterThan(10);
    expect(await read('no-preference')).toEqual(plain);
  });
});
