import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { QUERIES, layoutMode } from '../../frontend/src/pages/landing/home/motion/mode';
import { FILM } from '../../frontend/src/pages/landing/home/motion/timeline';
import { filmFaults, inPage, scrollsSideways, sectionFaults } from './geometry';
import { FONT_DRIFT, ROOT, motionSwitch, open } from './open';
import { SIZES, layoutOf } from './sizes';

/**
 * The film on the home page, at every screen size in sizes.ts.
 *
 * baseline.json says, for each size, whether a visitor gets the film or the plain page. It is a
 * record of a decision, not of whatever the page happens to do: a size that changes sides fails
 * here until the file is changed on purpose. To write it afresh from the page as it is:
 *
 *     HOME_FILM_BASELINE=write npm run test:home -- film.spec.ts --project=chromium
 *
 * Where the film shows, it is looked at at the ten moments the mock-up was recorded at
 * (fixtures/mockup-poses.json). mockup.spec.ts asks whether the film is where the mock-up drew
 * it; this file asks whether what is drawn can be read and used.
 */
const BASELINE = path.join(__dirname, 'baseline.json');
const WRITING = process.env.HOME_FILM_BASELINE === 'write';
const baseline: Record<string, 'film' | 'plain'> = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, 'utf8')) as Record<string, 'film' | 'plain'>) : {};

const recorded = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'mockup-poses.json'), 'utf8')) as { u: number }[];
const MOMENTS = [...new Set(recorded.map((r) => r.u))].sort((a, b) => a - b);

/** The design doc's limits ("The two versions", condition 3). */
const SMALLEST_TEXT = 10.9;
const SMALLEST_STATEMENT_TEXT = 9.5;

const FILM_ON = `${ROOT}[data-film="on"]`;
const ANY_FILM = `${ROOT}[data-film]`;

/** The step the film is at, a number of screens in: 0 Upload, 1 Check, 2 Sort, 3 See. */
const stepAt = (u: number): number => FILM.railFrom.reduce<number>((step, from, i) => (u >= from - 0.01 ? i : step), 0);

/** Where the film starts on the page and how tall one screen of it is, in px. */
const filmPlace = (page: Page) =>
  page.evaluate(() => ({
    top: Math.round(document.getElementById('film')!.getBoundingClientRect().top + window.scrollY),
    screen: document.querySelector('[data-screen]')!.getBoundingClientRect().height,
  }));

/**
 * Scrolls to a height and waits for the film to stop there. The pictures trail the scrolling and
 * some of the words fade by themselves: three readings the same, two frames apart, is rest.
 */
async function rest(page: Page, y: number): Promise<void> {
  await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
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
  expect(same, `the film came to rest at ${y}`).toBe(3);
}

/** Everything on the first screen: where it is and how large its type is. Runs in the page. */
function firstScreen(): Record<string, { box: number[]; type: string }> {
  const root = document.querySelector('[data-home-film]')!;
  const things: Record<string, { box: number[]; type: string }> = {};
  const add = (name: string, el: Element) => {
    const r = el.getBoundingClientRect();
    things[name] = { box: [r.x, r.y, r.width, r.height], type: getComputedStyle(el).fontSize };
  };
  const each = (name: string, selector: string) => root.querySelectorAll(selector).forEach((el, i) => add(`${name} ${i}`, el));
  each('headline', '.hf-hero h1');
  each('paragraph', '.hf-hero .hf-lead');
  each('button', '.hf-hero .hf-ctas a');
  each('promise', '.hf-hero .hf-ticks li');
  each('statement', '[data-sheet]');
  each('statement head', '.hf-sheet-head > *');
  each('opening balance', '.hf-sheet-line > *');
  each('statement foot', '.hf-sheet-foot > *');
  root.querySelectorAll('[data-row]').forEach((row, i) => {
    for (const cell of ['date', 'name', 'amount', 'balance']) add(`row ${i} ${cell}`, row.querySelector(`[data-cell="${cell}"]`)!);
  });
  return things;
}

/** What differs between two readings of the first screen by more than a pixel, or in type size. */
function moved(was: ReturnType<typeof firstScreen>, now: ReturnType<typeof firstScreen>): string[] {
  const out: string[] = [];
  for (const [name, before] of Object.entries(was)) {
    const after = now[name];
    const by = Math.max(...before.box.map((n, i) => Math.abs(n - after.box[i])));
    if (by > 1) out.push(`${name} moved ${by.toFixed(2)}px`);
    if (before.type !== after.type) out.push(`${name} went from ${before.type} to ${after.type}`);
  }
  return out;
}

test.describe('the baseline', () => {
  test.skip(!WRITING, 'only when asked to write baseline.json');

  test('write baseline.json from the page as it is', async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'written from one engine');
    test.setTimeout(600_000);
    const found: Record<string, 'film' | 'plain'> = {};
    for (const [width, height] of SIZES) {
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'no-preference' });
      const page = await context.newPage();
      await open(page);
      found[`${width}x${height}`] = (await page.locator(FILM_ON).count()) === 1 ? 'film' : 'plain';
      await context.close();
    }
    writeFileSync(BASELINE, `${JSON.stringify(found, null, 2)}\n`);
  });
});

test.describe('at every size', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('the baseline names every size, and only those', () => {
    expect(Object.keys(baseline).sort()).toEqual(SIZES.map(([width, height]) => `${width}x${height}`).sort());
  });

  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;

    test.describe(size, () => {
      test.use({ viewport: { width, height } });

      test('the film can be read and used at every moment, or the page is plain', async ({ page }) => {
        const { problems } = await open(page);
        const film = (await page.locator(FILM_ON).count()) === 1;
        expect(film ? 'film' : 'plain', 'what this size gets, against baseline.json').toBe(baseline[size]);

        if (!film) {
          await expect(page.locator(ANY_FILM)).toHaveCount(0);
          // The film was measured for, and nothing of that is left on the page: it carries the
          // same inline styles as for a visitor who asks for less movement, for whom the film
          // never looks at the page at all. (The page writes a few of its own: the header's
          // wordmark, the widths of the bar's parts.)
          const styled = () =>
            page.evaluate(() =>
              Array.from(document.querySelectorAll('[data-home-film] [style]')).map((el) => `${el.tagName} ${el.className}: ${el.getAttribute('style')}`),
            );
          const measuredFor = await styled();
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.reload();
          await page.waitForFunction((root) => {
            const el = document.querySelector(root);
            return !!el && Object.keys(el).some((key) => key.startsWith('__react'));
          }, ROOT);
          await page.waitForLoadState('networkidle');
          expect(measuredFor, 'styles the film left on the page').toEqual(await styled());
          await page.emulateMedia({ reducedMotion: 'no-preference' });
          expect.soft(await inPage(page, scrollsSideways), 'the page scrolls sideways').toBe(false);
          expect.soft(problems, 'errors while the page loaded').toEqual([]);
          return;
        }

        // Switching on moves nothing. The visitor asks for less movement and takes it back: the
        // page turns plain and then film again, in place, and all three first screens are one.
        const arrived = await page.evaluate(firstScreen);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(page.locator(ANY_FILM)).toHaveCount(0);
        const plain = await page.evaluate(firstScreen);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await expect(page.locator(FILM_ON)).toHaveCount(1);
        await rest(page, 0);
        const again = await page.evaluate(firstScreen);
        expect.soft(moved(plain, arrived), 'the film’s first screen against the plain page’s').toEqual([]);
        expect.soft(moved(plain, again), 'the first screen as the film switches on').toEqual([]);
        expect.soft(await page.evaluate(() => Math.round(window.scrollY)), 'the page moved as the film switched on').toBe(0);

        const { top, screen } = await filmPlace(page);
        for (const u of MOMENTS) {
          await rest(page, top + Math.round(u * screen));
          const faults = await inPage(page, filmFaults, {
            layout: layoutOf(width, height),
            minText: SMALLEST_TEXT,
            minStatementText: SMALLEST_STATEMENT_TEXT,
            atEnd: u === FILM.end,
            step: stepAt(u),
            u,
          });
          expect.soft(faults, `${size} at ${u}`).toEqual([]);
          expect.soft(await inPage(page, scrollsSideways), `${size} at ${u}: the page scrolls sideways`).toBe(false);
        }

        // The sections after the film move too. Each is brought onto the screen in one jump, as
        // a link or a search of the page brings it, and must be there to be read.
        for (const [id, part] of [
          ['categories', '#categories'],
          ['more-features', '#more-features .hf-more-grid'],
          ['trust', '#trust [data-never="4"]'],
          ['pricing', '#pricing .hf-plans'],
        ] as const) {
          await page.evaluate((selector) => {
            const el = document.querySelector(selector)!;
            window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.2, behavior: 'instant' });
          }, part);
          // A few frames: the movement reads the page once a frame, and is told of a heading
          // coming onto the screen a frame or two after it has.
          await page.waitForTimeout(250);
          if (id === 'more-features') {
            // The first time a tile is seen it takes up to a second to come up. If one never
            // does, the check below says which.
            await page
              .waitForFunction(
                () =>
                  [...document.querySelectorAll('#more-features [data-tile]')].every((tile) => {
                    const css = getComputedStyle(tile);
                    return tile.getAttribute('data-in') === 'wait' || (css.opacity === '1' && css.transform === 'none');
                  }),
                undefined,
                { timeout: 3000 },
              )
              .catch(() => undefined);
          }
          expect.soft(await inPage(page, sectionFaults, id), `${size}, at ${id}`).toEqual([]);
          expect.soft(await inPage(page, scrollsSideways), `${size}, at ${id}: the page scrolls sideways`).toBe(false);
        }

        // The two parts that are pinned after the film: the months at the start, middle and end
        // of their pin, the ending at the end of its own. Where a part is not pinned at this
        // size it is brought onto the screen as it stands.
        for (const [id, stops] of [
          ['features', [0, 0.5, 1]],
          ['final', [1]],
        ] as const) {
          for (const at of stops) {
            await page.evaluate(
              ([part, p]) => {
                const el = document.getElementById(part)!;
                const box = el.getBoundingClientRect();
                const top = el.hasAttribute('data-pinned')
                  ? box.top + p * (box.height - window.innerHeight)
                  : part === 'final'
                    ? el.querySelector('a')!.getBoundingClientRect().top - window.innerHeight * 0.5
                    : box.top - window.innerHeight * 0.2;
                window.scrollTo({ top: top + window.scrollY, behavior: 'instant' });
              },
              [id, at] as const,
            );
            await page.waitForTimeout(250);
            expect.soft(await inPage(page, sectionFaults, id, at), `${size}, at ${id}, ${at} of the way through`).toEqual([]);
            expect.soft(await inPage(page, scrollsSideways), `${size}, at ${id} ${at}: the page scrolls sideways`).toBe(false);
          }
        }

        // Ask Fyn: each question brought to the middle of the screen in turn, where the questions
        // stand beside a phone; the chat or the list as it stands, where they do not. An answer
        // comes in over half a second: here it is asked where it ends up, so that is switched off.
        await page.addStyleTag({ content: '.hf-question button, .hf-question p > span, .hf-question > :is(button, p) { transition: none !important; }' });
        const phone = await page.locator(`${ROOT} .hf-questions[data-phone]`).count();
        // In one column the phone that fits the screen stays on it: each question has its own
        // share of the phone's track.
        const fits = await page.locator(`${ROOT} .hf-questions[data-fit]`).count();
        for (const question of phone || fits ? [0, 1, 2, 3] : [0]) {
          await page.evaluate(
            ([n, beside, onTrack]) => {
              const list = document.querySelector('#ask-fyn .hf-questions')!;
              if (onTrack) {
                const frame = list.querySelector('.hf-phone')!;
                const track = list.getBoundingClientRect();
                const share = (track.height - frame.getBoundingClientRect().height) / 3.5;
                window.scrollTo({ top: track.top + window.scrollY - Number.parseFloat(getComputedStyle(frame).top) + (n + 0.3) * share, behavior: 'instant' });
                return;
              }
              const el = beside ? document.querySelector(`#ask-fyn button[data-question="${n}"]`)! : list;
              window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - window.innerHeight * (beside ? 0.45 : 0.2), behavior: 'instant' });
            },
            [question, phone > 0, fits > 0] as const,
          );
          await page.waitForTimeout(150);
          expect.soft(await inPage(page, sectionFaults, 'ask-fyn', question), `${size}, at Ask Fyn, question ${question}`).toEqual([]);
          expect.soft(await inPage(page, scrollsSideways), `${size}, at Ask Fyn ${question}: the page scrolls sideways`).toBe(false);
        }
        expect.soft(problems, 'errors while the page loaded').toEqual([]);
      });
    });
  }

  test('the browser’s answers to the layout questions match the layout rule at every size', async ({ page }) => {
    await open(page);
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const asked = await page.evaluate(
        (queries) => Object.fromEntries(Object.entries(queries).map(([name, query]) => [name, window.matchMedia(query).matches])),
        QUERIES,
      );
      expect.soft(asked, `${width}x${height}`).toEqual(layoutMode(width, height));
    }
  });
});

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`${width}x${height}, once`, () => {
    test.skip(WRITING, 'the baseline is being written');
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    const MONTHS = `${ROOT} #features h2`;
    const headingTop = (page: Page) => page.evaluate((heading) => document.querySelector(heading)!.getBoundingClientRect().top, MONTHS);

    // The film trails the scrolling, so it asks the browser how far the page is scrolled on every
    // frame. Counting those questions is how a test sees whether the film's loop is running.
    const countScrollReads = (page: Page) =>
      page.addInitScript(() => {
        const counted = window as unknown as { scrollReads: number };
        counted.scrollReads = 0;
        const own = Object.getOwnPropertyDescriptor(window, 'scrollY') ?? Object.getOwnPropertyDescriptor(Window.prototype, 'scrollY');
        const get = own?.get;
        if (!get) return;
        Object.defineProperty(window, 'scrollY', {
          configurable: true,
          get() {
            counted.scrollReads += 1;
            return get.call(window) as number;
          },
        });
      });
    const scrollReadsIn = async (page: Page, ms: number) => {
      await page.evaluate(() => {
        (window as unknown as { scrollReads: number }).scrollReads = 0;
      });
      await page.waitForTimeout(ms);
      return page.evaluate(() => (window as unknown as { scrollReads: number }).scrollReads);
    };

    test('the headline is whole and still as the film switches on', async ({ page }) => {
      // Every frame from the first: where the headline is, how clear it is, and what is moving it.
      await page.addInitScript(() => {
        const seen: { film: boolean; box: string; opacity: string; transform: string; moving: number }[] = [];
        (window as unknown as { headlineSeen: typeof seen }).headlineSeen = seen;
        const frame = () => {
          const h1 = document.querySelector('[data-home-film] .hf-hero h1');
          if (h1 && seen.length < 600) {
            const r = h1.getBoundingClientRect();
            const style = getComputedStyle(h1);
            seen.push({
              film: !!h1.closest('[data-film]'),
              box: [r.x, r.y, r.width, r.height].map((n) => n.toFixed(1)).join(' '),
              opacity: style.opacity,
              transform: style.transform,
              moving: h1.getAnimations({ subtree: true }).length,
            });
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.waitForTimeout(300);
      const seen = await page.evaluate(() => (window as unknown as { headlineSeen: { film: boolean; box: string; opacity: string; transform: string; moving: number }[] }).headlineSeen);

      const on = seen.findIndex((frame) => frame.film);
      expect(on, 'a frame with the film on was seen, after one without').toBeGreaterThan(0);
      const before = seen[on - 1];
      expect(seen.slice(on).map((frame) => frame.box), 'the headline’s box, every frame from switch-on').toEqual(seen.slice(on).map(() => before.box));
      expect(seen.slice(on - 1).filter((frame) => frame.opacity !== '1' || frame.moving > 0 || !['none', 'matrix(1, 0, 0, 1, 0, 0)'].includes(frame.transform)), 'frames on which the headline was faint, shifted or animated').toEqual([]);
    });

    test('scrolling before the page’s script arrives keeps the visitor’s place, and the page stays plain', async ({ page }) => {
      let release!: () => void;
      const held = new Promise<void>((done) => {
        release = done;
      });
      await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
        await held;
        await route.fallback();
      });
      // Resolves once the script has run; until then the page is the prerendered one.
      const opening = open(page);
      await page.waitForSelector(`${ROOT} h1`);
      await page.evaluate(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
      await page.waitForTimeout(200);

      // The first words fully below the header, and where they are.
      const atTop = (index: number | null) =>
        page.evaluate((wanted) => {
          const header = document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom;
          const all = Array.from(document.querySelectorAll('[data-home-film] main :is(h2, h3, p, li)'));
          const found =
            wanted ??
            all.findIndex((el) => {
              const r = el.getBoundingClientRect();
              return r.height > 0 && r.top >= header;
            });
          const el = all[found];
          return { index: found, words: (el.textContent ?? '').trim().slice(0, 40), top: el.getBoundingClientRect().top, y: Math.round(window.scrollY) };
        }, index);
      const before = await atTop(null);
      expect(before.y).toBe(1200);

      release();
      const { problems } = await opening;
      await page.waitForTimeout(500);
      const after = await atTop(before.index);
      expect(after.words).toBe(before.words);
      expect(Math.abs(after.top - before.top), `"${before.words}" moved from ${before.top} to ${after.top}`).toBeLessThanOrEqual(2);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      expect(problems).toEqual([]);
    });

    // Review Focus 1 of the plan. The browser puts the page back at the height it was left at,
    // and the plain page they come back to is shorter than the film they left.
    test('Sign in and Back returns to the months, on the plain page, and leaves nothing of the film on the sign-in page', async ({ page }) => {
      await countScrollReads(page);
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      expect(await scrollReadsIn(page, 300), 'the film’s loop is seen running on the home page').toBeGreaterThan(5);

      await page.evaluate((heading) => {
        const h = document.querySelector(heading)!;
        window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 200, behavior: 'instant' });
      }, MONTHS);
      await page.waitForTimeout(300);
      const before = await headingTop(page);

      await page.locator(`${ROOT} header a[href^="/auth"]:visible`).first().click();
      await page.waitForURL('**/auth**');
      await expect(page.locator(ROOT)).toHaveCount(0);
      await expect(page.locator('[data-film], .home-film')).toHaveCount(0);
      expect(await scrollReadsIn(page, 400), 'frames of the film’s loop on the sign-in page').toBe(0);

      await page.goBack();
      await page.waitForSelector(MONTHS);
      await page.waitForTimeout(700);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      expect(Math.abs((await headingTop(page)) - before), `the months heading, left ${before}px down the screen, is now ${await headingTop(page)}px down`).toBeLessThanOrEqual(3);
    });

    // A reload is the same trap as Back: the browser puts the page at the height it was left at,
    // and the page that loads is the plain one. Seen before this was handled, at both of these
    // sizes: a visitor reading the months came back in the section about what Fynora never does.
    //
    // The film notes the place in the page's history entry once the page has rested there for
    // 0.4s of frames (Chromium keeps nothing that is written as the page goes). So these checks
    // rest for well over that before they reload: frames come slower when checks run side by side.
    //
    // What the page went through is recorded from before its first element, and said when a check
    // fails: how far it was scrolled, how tall it was, whether the film was on, and whether the
    // history entry held the film's note. And what can resize a page that is already laid out: how
    // many fonts have arrived (f), whether the full stylesheet is in or only the page file's first
    // rules, and whether the app has replaced the prerendered page. Each time the height changes,
    // the height of every section and the fonts that are in are said too, so a failure names the
    // part that changed and what it was drawn in.
    const recordPlaces = (page: Page) =>
      page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { placesSeen: string[] }).placesSeen = seen;
        const from = performance.now();
        let last = '';
        let lastHeight = -1;
        const look = () => {
          const root = document.querySelector('[data-home-film]');
          const film = root?.getAttribute('data-film') ?? '-';
          const note = window.history.state && typeof window.history.state === 'object' && 'homeFilmLeft' in window.history.state ? 'note' : 'no note';
          const fonts = [...document.fonts].filter((font) => font.status === 'loaded').length;
          const links = [...document.querySelectorAll<HTMLLinkElement>('body link[rel="stylesheet"]')];
          const rules = links.length === 0 ? 'no link yet' : links.every((link) => link.sheet) ? 'full rules' : 'first rules';
          const app = root && Object.keys(root).some((key) => key.startsWith('__react')) ? 'app' : 'prerendered';
          const height = document.documentElement?.scrollHeight ?? 0;
          const row = `y${Math.round(window.scrollY)} h${height} f${fonts} ${rules} ${app} ${document.readyState} film ${film} ${note}`;
          if (row !== last && seen.length < 60) {
            let sections = '';
            if (height !== lastHeight) {
              // Which fonts are in by then, or were asked for and not found: a stand-in font is
              // one of the visitor's own, and a machine without it lays the page out in another.
              const faces = new Map<string, number>();
              for (const font of document.fonts) {
                if (font.status === 'unloaded') continue;
                const face = `${font.family.replace(/["']/g, '')} ${font.weight}${font.status === 'loaded' ? '' : ` ${font.status}`}`;
                faces.set(face, (faces.get(face) ?? 0) + 1);
              }
              sections =
                ` [${['film', 'how', 'categories', 'features', 'more-features', 'ask-fyn', 'trust', 'security', 'pricing', 'faq', 'final']
                  .map((id) => `${id} ${Math.round(document.getElementById(id)?.getBoundingClientRect().height ?? 0)}`)
                  .join(', ')}]` + ` {${[...faces].map(([face, count]) => (count > 1 ? `${face} x${count}` : face)).join(', ')}}`;
            }
            seen.push(`${Math.round(performance.now() - from)}ms ${row}${sections}`);
            lastHeight = height;
          }
          last = row;
        };
        look();
        setInterval(look, 10);
      });
    const places = (page: Page) => page.evaluate(() => (window as unknown as { placesSeen: string[] }).placesSeen.join(' | '));

    test('a reload with the film on returns to the months, on the plain page, and so does a second reload', async ({ page, browserName }) => {
      await recordPlaces(page);
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.evaluate((heading) => {
        const h = document.querySelector(heading)!;
        window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 200, behavior: 'instant' });
      }, MONTHS);
      await page.waitForTimeout(1500);
      const before = await headingTop(page);
      const left = await places(page);

      await page.reload();
      await page.waitForSelector(MONTHS);
      await page.waitForTimeout(900);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      expect(
        Math.abs((await headingTop(page)) - before),
        `the months heading, left ${before}px down the screen, is now ${await headingTop(page)}px down. Before the reload: ${left}. After it: ${await places(page)}`,
      ).toBeLessThanOrEqual(3);

      // The page they are on now is the plain one, and a plain page reloaded is left where it is.
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForSelector(MONTHS);
      await page.waitForTimeout(900);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      // After the first reload the film put the visitor at their place itself, from its note. A
      // plain page leaves no note: where this one ends is the browser's doing alone, and WebKit
      // on a slow machine ends a little out (see FONT_DRIFT; seen here on the CI machine: 54px).
      //
      // Chromium is exact where the page is its final height from its first layout, which is
      // where the stand-in fonts fit: on a Mac it is 12009px tall with no font in and ends within
      // 1px. Since the page's file carries its first rules (task 24) Chromium puts the page back
      // in that first layout, so where the stand-ins do not fit it ends out by the misfit above
      // the reader, as WebKit does. Seen on the CI machine, each time: the Arial stand-ins were
      // found, the page was 12379px tall in them (categories 87px and trust 251px taller until
      // Manrope 800 and the full stylesheet were in, which came together, then the film and the
      // steps 27px shorter each until the other fonts were), and the heading ended 96px out. So
      // the 3px holds only for a page that never changed height.
      const record = await places(page);
      const heights = new Set([...record.matchAll(/ h(\d+) /g)].map((found) => found[1]).filter((height) => height !== '0'));
      const resized = heights.size > 1;
      expect(
        Math.abs((await headingTop(page)) - before),
        `after a second reload the months heading, left ${before}px down the screen, is ${await headingTop(page)}px down (the page ${resized ? 'changed height as its fonts came' : 'never changed height'}): ${record}`,
      ).toBeLessThanOrEqual(browserName === 'chromium' && !resized ? 3 : FONT_DRIFT);
    });

    // Seen in WebKit at 1440x860 with the fonts 250ms and 400ms late, each time it was tried: the
    // film's code arrived while the reloaded page still stood at the top (WebKit puts a page back
    // only once it has loaded), the film switched on there, and a visitor who had been reading
    // the months was left at the top of the film, 5014px from their place.
    test('a reload of the plain page at the months stays there, and plain, when the page takes long to load', async ({ page, browserName }) => {
      await recordPlaces(page);
      let late = false;
      let heldBack = 0;
      await page.route(/\.(woff2?|ttf|otf)(\?|$)/, async (route) => {
        if (late) {
          heldBack += 1;
          await new Promise((done) => setTimeout(done, 400));
        }
        await route.continue().catch(() => {});
      });
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.evaluate((heading) => {
        const h = document.querySelector(heading)!;
        window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 200, behavior: 'instant' });
      }, MONTHS);
      await page.waitForTimeout(1500);
      const before = await headingTop(page);
      // The first reload makes the page the plain one, at the months.
      await page.reload();
      await page.waitForSelector(MONTHS);
      await page.waitForTimeout(1200);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);

      late = true;
      await page.reload();
      await page.waitForSelector(MONTHS);
      await page.waitForTimeout(1700);
      expect(heldBack, 'fonts asked for again on this reload, and held back').toBeGreaterThan(0);
      const record = await places(page);
      await expect(page.locator(ANY_FILM), `the film is on: ${record}`).toHaveCount(0);
      expect(
        Math.abs((await headingTop(page)) - before),
        `the months heading, left ${before}px down the screen, is now ${await headingTop(page)}px down: ${record}`,
      ).toBeLessThanOrEqual(browserName === 'chromium' ? 3 : FONT_DRIFT);
    });

    // The film page is taller than the plain one by more than the plain page's last screens: from
    // down there the browser cannot scroll the page that loads as far as the old one was left at.
    // Seen in WebKit at 1440x860 before the page kept the reader's place through the swap of the
    // server's page for the running one: the questions heading, left 200px down, came back 246px
    // above the screen.
    for (const [part, mark] of [
      ['the questions', `${ROOT} #faq h2`],
      ['the foot of the page', `${ROOT} footer > :last-child`],
    ] as const) {
      test(`a reload at ${part}, further down than the plain page is tall, returns there`, async ({ page }) => {
        const last = part === 'the foot of the page';
        // Where the mark is on the screen: a heading by its top from the top of the screen (its
        // foot is no guide: measured at 1440x860, the questions heading is 19px taller with the
        // film on), and the last thing on the page by its foot from the foot of the screen, which
        // is 0 at the end of the page.
        const where = () =>
          page.evaluate(
            ([m, foot]) => {
              const box = document.querySelector(m)!.getBoundingClientRect();
              return foot ? box.bottom - window.innerHeight : box.top;
            },
            [mark, last] as const,
          );
        await recordPlaces(page);
        await open(page);
        await expect(page.locator(FILM_ON)).toHaveCount(1);
        await page.evaluate(
          ([m, foot]) => {
            const el = document.querySelector(m)!;
            const top = foot ? document.documentElement.scrollHeight : el.getBoundingClientRect().top + window.scrollY - 200;
            window.scrollTo({ top, behavior: 'instant' });
          },
          [mark, last] as const,
        );
        await page.waitForTimeout(1500);
        const before = await where();
        const left = await places(page);

        await page.reload();
        await page.waitForSelector(mark);
        await page.waitForTimeout(900);
        expect(
          Math.abs((await where()) - before),
          `${part}, left at ${before}px, is now at ${await where()}px. Before the reload: ${left}. After it: ${await places(page)}`,
        ).toBeLessThanOrEqual(3);
      });
    }

    test('a reload inside the film returns to the same step, on the plain page', async ({ page }) => {
      await recordPlaces(page);
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      // Well inside the third step, Sort.
      await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top + 2.6 * screen);
      await page.waitForTimeout(1500);
      const left = await places(page);

      await page.reload();
      await page.waitForSelector(`${ROOT} [data-scene="sort"]`);
      await page.waitForTimeout(900);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      // On the plain page a step starts under the header.
      const gap = await page.evaluate(
        (root) => document.querySelector(`${root} [data-scene="sort"]`)!.getBoundingClientRect().top - document.querySelector(`${root} header`)!.getBoundingClientRect().bottom,
        ROOT,
      );
      expect(Math.abs(gap), `the Sort step starts ${gap}px from the header's foot. Before the reload: ${left}. After it: ${await places(page)}`).toBeLessThanOrEqual(8);
    });

    // The film's code arrives after the page and measures it with the film's layout switched on
    // for a moment, whether or not the film will show. Seen in Chromium at 390x800 on /#faq, each
    // time it was tried: the visitor stood at the questions, and as the film measured, the browser
    // (which holds on to what is on the screen while a page changes) left them 1734px above, in
    // the section before. So each link is looked at after the film has measured, not after a wait.
    for (const id of ['how', 'categories', 'features', 'more-features', 'ask-fyn', 'trust', 'security', 'pricing', 'faq', 'final']) {
      test(`/#${id} lands on its section and is still there, on the plain page, once the film has measured`, async ({ page }) => {
        await page.addInitScript(() => {
          const counted = window as unknown as { filmMarks: number };
          counted.filmMarks = 0;
          new MutationObserver((records) => (counted.filmMarks += records.length)).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-film'] });
        });
        const { problems } = await open(page, `/#${id}`);
        await expect.poll(() => page.evaluate(() => (window as unknown as { filmMarks: number }).filmMarks), { message: 'times the film’s layout was switched on or off', timeout: 15_000 }).toBeGreaterThan(0);
        await page.waitForTimeout(300);
        await expect(page.locator(ANY_FILM)).toHaveCount(0);
        const gap = await page.evaluate((target) => document.getElementById(target)!.getBoundingClientRect().top - document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom, id);
        expect(gap, 'how far the section starts below the header').toBeGreaterThanOrEqual(0);
        expect(gap, 'how far the section starts below the header').toBeLessThanOrEqual(20);
        expect(problems).toEqual([]);
      });
    }

    test('Page Down, Space and the arrow keys scroll through the film', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      const y = () => page.evaluate(() => Math.round(window.scrollY));

      // A key is held for as long as a finger holds it. Measured in WebKit: a press of no length
      // at all scrolls nothing on any page that has an animation loop running, a bare test page
      // included, and one of 20ms scrolls as it does on a page without the film.
      const held = { delay: 60 };
      for (const key of ['PageDown', 'Space', 'ArrowDown']) {
        const from = await y();
        await page.keyboard.press(key, held);
        await expect.poll(y, `${key} scrolls down`).toBeGreaterThan(from);
        await page.waitForTimeout(250);
      }
      for (const key of ['ArrowUp', 'PageUp', 'Shift+Space']) {
        const from = await y();
        await page.keyboard.press(key, held);
        await expect.poll(y, `${key} scrolls up`).toBeLessThan(from);
        await page.waitForTimeout(250);
      }
      // Page Down alone carries a visitor through the whole film and out of it.
      for (let presses = 0; presses < 14; presses += 1) {
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(200);
      }
      expect(await y()).toBeGreaterThan(top + (FILM.end + 1) * screen);
    });

    test('the film’s code is not asked for until the page has been drawn', async ({ page }) => {
      const scripts: { url: string; film: Promise<boolean> }[] = [];
      page.on('response', (response) => {
        if (response.request().resourceType() !== 'script') return;
        // The name the film marks its first frame with is in the film's code and nowhere else.
        scripts.push({ url: response.url(), film: response.text().then((text) => text.includes('home-film-ready'), () => false) });
      });
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);

      const films: string[] = [];
      for (const script of scripts) if (await script.film) films.push(script.url);
      expect(films, 'files holding the film’s code').toHaveLength(1);
      const timing = await page.evaluate((url) => {
        const asked = performance.getEntriesByName(url)[0];
        const drawn = performance.getEntriesByName('first-contentful-paint')[0];
        return { asked: asked ? asked.startTime : -1, drawn: drawn ? drawn.startTime : -1 };
      }, films[0]);
      expect(timing.drawn, 'when the page was first drawn, in ms').toBeGreaterThan(0);
      expect(timing.asked, 'when the film’s code was asked for, in ms').toBeGreaterThan(timing.drawn);
    });

    // Review Focus 2 of the plan. After a deploy, a page opened before it still names the old file.
    test('when the film’s code is gone from the server the page stays plain, quietly', async ({ page }) => {
      await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
        const response = await route.fetch();
        const text = await response.text();
        if (text.includes('home-film-ready')) await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
        else await route.fulfill({ response, body: text });
      });
      const { problems } = await open(page);
      await page.waitForTimeout(500);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      expect(await page.locator(`${ROOT} h1`).count()).toBe(1);
      // The browser itself notes the missing file in the console. Nothing else may be said.
      expect(problems.filter((problem) => !/^console: Failed to load resource/.test(problem))).toEqual([]);
    });
  });
}

test.describe('1440x860, once', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('"Pricing" in the header, pressed with the film on, lands on pricing', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await page.locator(`${ROOT} header a[href="#pricing"]:visible`).first().click();
    const gap = () => page.evaluate(() => document.getElementById('pricing')!.getBoundingClientRect().top - document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom);
    await expect.poll(gap, { timeout: 8000 }).toBeLessThanOrEqual(20);
    await page.waitForTimeout(500);
    expect(await gap()).toBeGreaterThanOrEqual(0);
    expect(await gap()).toBeLessThanOrEqual(20);
  });

  test('"See how it works", pressed with the film on, goes to the check step of the film', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await page.locator(`${ROOT} .hf-hero a[href="#how"]`).click();
    const y = () => page.evaluate(() => window.scrollY);
    await expect.poll(async () => Math.abs((await y()) - (top + FILM.jumpTo[1] * screen)), { timeout: 8000 }).toBeLessThanOrEqual(2);
    expect(page.url()).toMatch(/#how$/);
    // The keyboard went with it: the link pressed has left the screen with the first step.
    await expect(page.locator(`${ROOT} #how h2`)).toBeFocused();
    expect(Math.abs((await y()) - (top + FILM.jumpTo[1] * screen)), 'the page, after the keyboard moved').toBeLessThanOrEqual(2);
  });
});

test.describe('a phone turned on its side', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 390, height: 800 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('390x800 turned to 800x390 in the middle of the film stays at the same step', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const upright = await filmPlace(page);
    await rest(page, upright.top + Math.round(2.5 * upright.screen));

    await page.setViewportSize({ width: 800, height: 390 });
    await page.waitForTimeout(600);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const turned = await filmPlace(page);
    const u = ((await page.evaluate(() => window.scrollY)) - turned.top) / turned.screen;
    expect(Math.abs(u - 2.5), `the film is at ${u.toFixed(3)} screens, and was at 2.5`).toBeLessThanOrEqual(0.02);
    const faults = await inPage(page, filmFaults, { layout: layoutOf(800, 390), minText: SMALLEST_TEXT, minStatementText: SMALLEST_STATEMENT_TEXT, atEnd: false, u: 2.5, step: stepAt(2.5) });
    expect(faults).toEqual([]);
  });
});

/** How far into the film the page is scrolled, in screens. */
const screensIn = async (page: Page): Promise<number> => {
  const { top, screen } = await filmPlace(page);
  return ((await page.evaluate(() => window.scrollY)) - top) / screen;
};

// On its side a small phone is too short for the film, so the page is the plain page there. The
// browser keeps the height the page was scrolled to, not the place: without care the visitor
// comes back a step earlier than they left.
test.describe('a small phone turned on its side, where the film does not fit, and back', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 360, height: 740 }, contextOptions: { reducedMotion: 'no-preference' } });

  for (const [u, step] of [
    [1.5, 'check'],
    [2.5, 'sort'],
    [3.6, 'see'],
  ] as const) {
    test(`360x740 turned to 740x360 and back, ${u} screens into the film, comes back to the same moment`, async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const upright = await filmPlace(page);
      await rest(page, upright.top + Math.round(u * upright.screen));

      await page.setViewportSize({ width: 740, height: 360 });
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      // The plain page shows the step the film was at: its words start under the header.
      const under = () => page.evaluate((name) => document.querySelector(`[data-home-film] [data-scene="${name}"]`)!.getBoundingClientRect().top, step);
      await expect.poll(under, { timeout: 5000 }).toBeGreaterThanOrEqual(70);
      expect(await under()).toBeLessThanOrEqual(75);

      await page.setViewportSize({ width: 360, height: 740 });
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect.poll(async () => Math.abs((await screensIn(page)) - u), { timeout: 5000 }).toBeLessThanOrEqual(0.02);
    });
  }
});

// WebKit moves the page by itself when a window changes height, so the height the page is
// scrolled to says nothing about whether the visitor has moved.
test.describe('a window made too short for the film, and tall again', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('1440x860 made 300 tall and 860 tall again, 2.5 screens into the film, comes back to the same moment', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(2.5 * screen));

    await page.setViewportSize({ width: 1440, height: 300 });
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 1440, height: 860 });
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect.poll(async () => Math.abs((await screensIn(page)) - 2.5), { timeout: 5000 }).toBeLessThanOrEqual(0.02);
  });

  test('a visitor who read on down the plain page comes back at the step they are reading, with its words whole', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(1.5 * screen));

    await page.setViewportSize({ width: 1440, height: 300 });
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await page.waitForTimeout(300);
    // On to the last step of the plain page: its words start under the header.
    await page.evaluate(() => {
      const see = document.querySelector('[data-home-film] [data-scene="see"]')!;
      window.scrollTo({ top: see.getBoundingClientRect().top + window.scrollY - 72, behavior: 'instant' });
    });
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 1440, height: 860 });
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await page.waitForTimeout(600);
    const words = await page.evaluate(() => [...document.querySelectorAll('[data-home-film] [data-scene]')].map((el) => ({ step: el.getAttribute('data-scene'), opacity: Number(getComputedStyle(el).opacity) })));
    // Where exactly depends on where the browser left the page; what must hold is that words can be read.
    expect(Math.max(...words.map((w) => w.opacity)), `the words of the steps: ${JSON.stringify(words)}`).toBeGreaterThanOrEqual(0.99);
  });
});

// On paper the pinned stage is one frame and four screens of nothing.
test.describe('printing with the film on', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('the page is the plain page while it prints, and the film at the same moment afterwards', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(2.5 * screen));

    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    const hidden = await page.evaluate(() => [...document.querySelectorAll('[data-home-film] [data-scene]')].filter((el) => getComputedStyle(el).opacity !== '1').map((el) => el.getAttribute('data-scene')));
    expect(hidden, 'steps whose words would not print').toEqual([]);

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect.poll(async () => Math.abs((await screensIn(page)) - 2.5), { timeout: 5000 }).toBeLessThanOrEqual(0.02);
  });

  test('a real print is of the plain page', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium can print from a test');
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { printedAs: string[] }).printedAs = seen;
      window.addEventListener('beforeprint', () => {
        seen.push(document.querySelector('[data-home-film]')!.getAttribute('data-film') ?? 'plain');
        // The nine questions are closed on the screen: the print has every answer.
        seen.push(`${document.querySelectorAll('#faq details[open]').length} answers open`);
      });
    });
    await expect(page.locator(`${ROOT} #faq details[open]`)).toHaveCount(0);
    await page.pdf();
    expect(await page.evaluate(() => (window as unknown as { printedAs: string[] }).printedAs)).toEqual(['plain', '9 answers open']);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect(page.locator(`${ROOT} #faq details[open]`)).toHaveCount(0);
  });
});

// The browser keeps its own count of things that moved on the screen by themselves ("layout
// shift": what a page's CLS figure is made of). It does not go by what the visitor sees: a thing
// whose place in the layout changes is counted even when a transform put on it in the same frame
// leaves it exactly where it was, unless that transform is a plain move in two dimensions. The
// film takes over a statement that is tilted, so on a screen with the statement beside the words
// it must leave the statement's and the lifted rows' places in the layout alone and add only its
// movement, from where the plain page's layout has them. Measured before it did: 0.376 at
// 1440x860, where 0.1 is the most a page may have and still be called good.
test.describe('what the browser counts as having moved', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('nothing, as the page loads and the film switches on', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'only Chromium reports layout shifts');
    type Seen = { value: number; what: string[] };
    await page.addInitScript(() => {
      const seen: { value: number; what: string[] }[] = [];
      (window as unknown as { shifts: typeof seen }).shifts = seen;
      type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean; sources?: { node?: Node | null }[] };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Shift[]) {
          if (entry.hadRecentInput) continue;
          const what = (entry.sources ?? []).map((source) => {
            const el = source.node instanceof Element ? source.node : source.node?.parentElement;
            return el ? `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}` : '?';
          });
          seen.push({ value: Math.round(entry.value * 10000) / 10000, what });
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    // Beside the words, on a short wide screen, and in one column.
    const sizes = [
      [1440, 860],
      [1000, 620],
      [1920, 1080],
      [2560, 1440],
      [1280, 720],
      [844, 390],
      [932, 430],
      [800, 360],
      [390, 800],
      [768, 1024],
    ] as const;
    let opened = false;
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      if (opened) await page.reload();
      else await open(page);
      opened = true;
      await expect(page.locator(FILM_ON), `${width}x${height}: the film is on`).toHaveCount(1);
      await page.waitForTimeout(500);
      const shifts = await page.evaluate(() => (window as unknown as { shifts: Seen[] }).shifts);
      const total = shifts.reduce((sum, shift) => sum + shift.value, 0);
      // A late font can nudge a word or two by a pixel; that comes to less than a thousandth.
      expect(total, `${width}x${height}: layout shifts ${JSON.stringify(shifts)}`).toBeLessThan(0.01);
    }
  });
});

// On a slow connection the page is read in a stand-in font first. The stand-ins in home.css are
// scaled to take the room of the real fonts; unscaled, the hero's paragraph took one line more or
// less than it does in Inter, and the buttons and the statement moved by a line when Inter came.
test.describe('fonts that arrive late', () => {
  test.skip(WRITING, 'the baseline is being written');

  for (const [width, height] of [
    [1440, 860],
    [360, 640],
    [375, 812],
    [390, 800],
    [430, 932],
    [768, 1024],
  ] as const) {
    test(`move nothing on the first screen at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      let letThrough = () => {};
      const held = new Promise<void>((resolve) => (letThrough = resolve));
      let asked = 0;
      await page.route('**/*.woff2', async (route) => {
        asked += 1;
        await held;
        await route.continue().catch(() => {});
      });
      const places = () =>
        page.evaluate(
          (root) =>
            ['h1', '.hf-lead', '.hf-ctas', '.hf-sheet'].map((part) => {
              const box = document.querySelector(`${root} ${part}`)!.getBoundingClientRect();
              return { part, top: Math.round(box.top), height: Math.round(box.height) };
            }),
          ROOT,
        );

      await page.route('**/api/v1/**', (route) => route.fulfill({ status: 401, json: { success: false } }));
      await page.route('**/api/v1/billing/offers', (route) => route.fulfill({ json: { success: true, data: [] } }));
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect.poll(() => asked, { message: 'fonts asked for, and held back' }).toBeGreaterThan(0);
      await page.waitForTimeout(500);
      // Inter's own Latin letters. Its rarer pieces are small enough to be built into the stylesheet.
      const loaded = () =>
        page.evaluate(() => [...document.fonts].filter((font) => /^\W?Inter\W?$/.test(font.family) && /^U\+0+-/i.test(font.unicodeRange) && font.status === 'loaded').length);
      expect(await loaded(), 'real fonts in before they were let through').toBe(0);
      const before = await places();

      letThrough();
      await expect.poll(loaded).toBeGreaterThan(0);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      expect(await places()).toEqual(before);
    });
  }
});

const SKIP = `${ROOT} [data-foot] .hf-skip-part`;

// The three layouts of the film: beside the words, one column, and a short wide screen.
for (const [width, height] of [
  [1440, 860],
  [390, 800],
  [844, 390],
] as const) {
  test.describe(`the motion switch and Skip at ${width}x${height}`, () => {
    test.skip(WRITING, 'the baseline is being written');
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    const stepTop = (page: Page, step: string) => page.evaluate((name) => document.querySelector(`[data-home-film] [data-scene="${name}"]`)!.getBoundingClientRect().top, step);
    /** Everything the browser keeps for this site between visits. */
    const kept = (page: Page) => page.evaluate(() => JSON.stringify([Object.keys(localStorage).sort(), Object.keys(sessionStorage).sort(), document.cookie]));

    test('switched off in the middle of the film, the page is plain at the same step; switched on, it is the film at the same moment', async ({ page }) => {
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      await rest(page, top + Math.round(2.5 * screen));
      const before = await kept(page);

      const toggle = await motionSwitch(page);
      await expect(toggle).toHaveText('Motion on');
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator(SKIP)).toHaveCount(1);

      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await expect(toggle).toHaveText('Motion off');
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      // The plain page shows the step the film was at: its words start under the header.
      await expect.poll(() => stepTop(page, 'sort'), { timeout: 5000 }).toBeGreaterThanOrEqual(70);
      expect(await stepTop(page, 'sort')).toBeLessThanOrEqual(75);
      // Nothing is pinned now, so there is nothing to skip.
      await expect(page.locator(SKIP)).toHaveCount(0);

      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(toggle).toHaveText('Motion on');
      await expect.poll(async () => Math.abs((await screensIn(page)) - 2.5), { timeout: 5000 }).toBeLessThanOrEqual(0.02);
      await expect(page.locator(SKIP)).toHaveCount(1);

      // "This visit only": the choice is in the page's memory and nowhere else.
      expect(await kept(page), 'what the browser keeps for the site, after two presses of the switch').toBe(before);
      expect(problems).toEqual([]);
    });

    test('a film switched off stays off through Sign in and Back, and is back after a reload', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await (await motionSwitch(page)).click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);

      await page.locator(`${ROOT} header a[href^="/auth"]:visible`).first().click();
      await page.waitForURL('**/auth**');
      await expect(page.locator(ROOT)).toHaveCount(0);
      await page.goBack();
      await page.waitForSelector(`${ROOT} h1`);
      // Long enough for the film to have started, had it been going to.
      await page.waitForTimeout(900);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      const toggle = await motionSwitch(page);
      await expect(toggle).toHaveText('Motion off');

      // Switched on again, the film is there at once.
      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);

      // A reload is a new visit.
      await page.reload();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(await motionSwitch(page)).toHaveText('Motion on');
    });

    // Review Focus 4 of the plan.
    test('a device that starts asking for less movement at the Sort step gets the plain page within a frame, with Sort on the screen and no switch', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      await rest(page, top + Math.round(2.5 * screen));
      await expect(await motionSwitch(page)).toHaveCount(1);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      const next = await page.evaluate(
        () =>
          new Promise<{ film: boolean; top: number; bottom: number; screen: number }>((done) =>
            requestAnimationFrame(() => {
              const root = document.querySelector('[data-home-film]')!;
              const sort = root.querySelector('[data-scene="sort"]')!.getBoundingClientRect();
              done({ film: root.hasAttribute('data-film'), top: sort.top, bottom: sort.bottom, screen: window.innerHeight });
            }),
          ),
      );
      expect(next.film, 'the film is still on a frame later').toBe(false);
      expect(next.top, 'the top of the Sort step, in px down the screen').toBeLessThan(next.screen);
      expect(next.bottom, 'the foot of the Sort step, in px down the screen').toBeGreaterThan(72);
      // Neither copy of the switch is left, nor Skip.
      await expect(page.locator(`${ROOT} [role="switch"]`)).toHaveCount(0);
      await expect(page.locator(SKIP)).toHaveCount(0);

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(`${ROOT} [role="switch"]`)).toHaveCount(2);
      await expect.poll(async () => Math.abs((await screensIn(page)) - 2.5), { timeout: 5000 }).toBeLessThanOrEqual(0.02);
    });

    test('Skip, pressed in the film, lands with the categories at the top of the screen', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      await rest(page, top + Math.round(1.5 * screen));

      const skip = page.locator('#film').getByRole('button', { name: 'Skip this part' });
      await expect(skip).toHaveText('Skip');
      await skip.click();
      const categories = () => page.evaluate(() => document.getElementById('categories')!.getBoundingClientRect().top);
      await expect.poll(async () => Math.abs(await categories()), { timeout: 8000 }).toBeLessThanOrEqual(1);
      await page.waitForTimeout(400);
      expect(Math.abs(await categories()), 'the categories, in px from the top of the screen, once the page is still').toBeLessThanOrEqual(1);
      // Nothing of the film is left on the screen, and the first category name is clear of the header.
      const seen = await page.evaluate(() => ({
        film: document.getElementById('film')!.getBoundingClientRect().bottom,
        header: document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom,
        name: document.querySelector('#categories li')!.getBoundingClientRect().top,
      }));
      expect(seen.film, 'the foot of the film, in px down the screen').toBeLessThanOrEqual(1);
      expect(seen.name, 'the first category name, against the foot of the header').toBeGreaterThanOrEqual(seen.header);
    });

    test('the keyboard works both: Space on the switch, Enter on Skip', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      await rest(page, top + Math.round(1.5 * screen));

      const toggle = await motionSwitch(page);
      await toggle.focus();
      await page.keyboard.press('Space');
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await expect(toggle).toBeFocused();
      await page.keyboard.press('Space');
      await expect(page.locator(FILM_ON)).toHaveCount(1);

      const skip = page.locator('#film').getByRole('button', { name: 'Skip this part' });
      await skip.focus();
      await page.keyboard.press('Enter');
      await expect.poll(async () => Math.abs(await page.evaluate(() => document.getElementById('categories')!.getBoundingClientRect().top)), { timeout: 8000 }).toBeLessThanOrEqual(1);
    });
  });
}

// The bar is at its fullest on the narrowest screen that has one: every link, "Get the app", the
// switch, Sign in and the button, on one line.
test.describe('the header with the switch in it, at 1000x700', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1000, height: 700 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('holds everything on one line, whichever way the switch reads', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const toggle = await motionSwitch(page);
    const bar = () =>
      page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('[data-home-film] .hf-header-bar')!;
        const things = [...el.querySelectorAll<HTMLElement>('a, button, summary')].filter((thing) => thing.getClientRects().length > 0);
        const boxes = things.map((thing) => thing.getBoundingClientRect());
        const frame = el.getBoundingClientRect();
        const faults: string[] = [];
        if (el.scrollWidth > el.clientWidth) faults.push(`the bar is ${el.scrollWidth}px of things in ${el.clientWidth}px`);
        boxes.forEach((box, i) => {
          const name = (things[i].textContent ?? '').trim() || things[i].getAttribute('aria-label') || things[i].tagName;
          if (box.left < frame.left - 0.5 || box.right > frame.right + 0.5) faults.push(`outside the bar: ${name}`);
          if (box.height > 60) faults.push(`on more than one line: ${name}`);
          for (let j = i + 1; j < boxes.length; j += 1) {
            if (things[i].contains(things[j]) || things[j].contains(things[i])) continue;
            const other = boxes[j];
            if (Math.min(box.right, other.right) - Math.max(box.left, other.left) > 0.5 && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 0.5) faults.push(`${name} is on ${(things[j].textContent ?? '').trim()}`);
          }
        });
        return faults;
      });
    // Where the bar's links and buttons stand. The switch arrives a moment after the page is
    // drawn, and is taken away where the film cannot run: nothing beside it may move for that.
    const places = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-home-film] .hf-header-bar :is(.hf-header-nav > a, .hf-getapp summary, .hf-header-signin, .hf-btn)')]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => Math.round(el.getBoundingClientRect().left * 10) / 10),
      );
    await expect(toggle).toHaveText('Motion on');
    expect(await bar(), 'with the switch reading "Motion on"').toEqual([]);
    const withOn = await places();
    expect(withOn.length, 'links and buttons in the bar').toBe(8);
    await toggle.click();
    await expect(toggle).toHaveText('Motion off');
    expect(await bar(), 'with the switch reading "Motion off"').toEqual([]);
    expect(await places(), 'where the bar’s links stand with the switch reading "Motion off"').toEqual(withOn);
    const size = await toggle.boundingBox();
    expect(size!.height, 'the switch’s touch area, in px').toBeGreaterThanOrEqual(44);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator(`${ROOT} [role="switch"]`)).toHaveCount(0);
    expect(await places(), 'where the bar’s links stand without the switch').toEqual(withOn);
    expect(await bar(), 'without the switch').toEqual([]);
  });
});

const RAIL = `${ROOT} [data-foot] [data-rail]`;

/**
 * The key that moves the keyboard to the next link or button. Safari, as it comes, keeps plain
 * Tab for form fields and uses Option with Tab for everything else, and Playwright's WebKit does
 * the same: seen here, plain Tab from the rail went to the first question of the FAQ.
 */
const tab = (browserName: string): string => (browserName === 'webkit' ? 'Alt+Tab' : 'Tab');

// The rail shows only beside the words on a wide screen. Where it is, at every size, is asked
// with the rest of the film's geometry above; this is what it does.
test.describe('the rail at 1440x860', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  const rail = (page: Page) => page.getByRole('list', { name: 'Jump to a step' });
  const current = (page: Page) => page.locator(`${RAIL}[aria-current="step"]`);
  const at = async (page: Page, u: number) => Math.abs((await screensIn(page)) - u);

  test('is out of sight under the headline, and comes once the headline has left', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect(page.locator(RAIL)).toHaveCount(4);
    // Under the headline nothing of it can be seen, pressed or tabbed to.
    await expect(rail(page)).toBeHidden();
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(0.5 * screen));
    await expect(rail(page)).toBeVisible();
    await expect(rail(page).getByRole('button')).toHaveText(['Upload', 'Check', 'Sort', 'See']);
    await expect(current(page)).toHaveText('Upload');
  });

  test('a press on a step goes to that step of the film and marks it', async ({ page }) => {
    const { problems } = await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(0.5 * screen));
    const address = page.url();

    for (const [name, step] of [
      ['Sort', 2],
      ['See', 3],
      ['Check', 1],
    ] as const) {
      await rail(page).getByRole('button', { name, exact: true }).click();
      await expect.poll(() => at(page, FILM.jumpTo[step]), { timeout: 8000 }).toBeLessThanOrEqual(0.005);
      await expect(current(page)).toHaveText(name);
      await expect(current(page)).toHaveCount(1);
    }
    // A step of the film has no address of its own.
    expect(page.url()).toBe(address);

    // Upload is the top of the film, where the rail is not shown.
    await rail(page).getByRole('button', { name: 'Upload', exact: true }).click();
    await expect.poll(() => at(page, 0), { timeout: 8000 }).toBeLessThanOrEqual(0.005);
    await expect(rail(page)).toBeHidden();
    expect(problems).toEqual([]);
  });

  test('scrolling moves the mark from step to step', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    for (const [u, name] of [
      [0.6, 'Upload'],
      [1.5, 'Check'],
      [2.5, 'Sort'],
      [3.6, 'See'],
      [1.2, 'Check'],
    ] as const) {
      await rest(page, top + Math.round(u * screen));
      await expect(current(page)).toHaveText(name);
      await expect(current(page)).toHaveCount(1);
    }
  });

  test('the keyboard reaches the four steps in order, then Skip, and Enter goes to the step', async ({ page, browserName }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(1.5 * screen));

    const focused = () => page.evaluate(() => (document.activeElement?.textContent ?? '').trim());
    await rail(page).getByRole('button', { name: 'Upload', exact: true }).focus();
    const order = [await focused()];
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press(tab(browserName));
      order.push(await focused());
    }
    expect(order).toEqual(['Upload', 'Check', 'Sort', 'See', 'Skip']);
    // Tabbing along the rail moves nothing.
    expect(await at(page, 1.5)).toBeLessThanOrEqual(0.005);

    await page.keyboard.press(`Shift+${tab(browserName)}`);
    await page.keyboard.press('Enter');
    await expect.poll(() => at(page, FILM.jumpTo[3]), { timeout: 8000 }).toBeLessThanOrEqual(0.005);
    await expect(current(page)).toHaveText('See');
    // The button is still there at its step, and keeps the keyboard.
    expect(await focused()).toBe('See');
  });

  test('Enter on Upload leaves the keyboard on the headline, and the next Tab is the first button under it', async ({ page, browserName }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(2.5 * screen));

    await rail(page).getByRole('button', { name: 'Upload', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => at(page, 0), { timeout: 8000 }).toBeLessThanOrEqual(0.005);
    await expect(page.locator(`${ROOT} .hf-hero h1`)).toBeFocused();
    await rest(page, top);
    await page.keyboard.press(tab(browserName));
    await expect(page.locator(`${ROOT} .hf-hero .hf-ctas a`).first()).toBeFocused();
    // The film is still at its top: the keyboard has not dragged the page anywhere.
    expect(await at(page, 0)).toBeLessThanOrEqual(0.005);
  });

  test('a film switched on part-way through marks the step it starts at', async ({ page }) => {
    await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const { top, screen } = await filmPlace(page);
    await rest(page, top + Math.round(2.5 * screen));
    const toggle = await motionSwitch(page);
    await toggle.click();
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await expect(page.locator(RAIL)).toHaveCount(0);
    await toggle.click();
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect(current(page)).toHaveText('Sort');
    await expect(rail(page)).toBeVisible();
    // The lines are drawn from the first frame, without waiting for the visitor to scroll.
    const lines = await page.evaluate(() => [...document.querySelectorAll('[data-home-film] [data-rail] i')].map((line) => Math.round(new DOMMatrixReadOnly(getComputedStyle(line).transform).a * 100) / 100));
    expect(lines[0]).toBe(1);
    expect(lines[1]).toBe(1);
    expect(lines[2]).toBeGreaterThan(0.2);
    expect(lines[2]).toBeLessThan(0.8);
    expect(lines[3]).toBe(0);
  });
});

// The two layouts without a rail. A short wide screen keeps the counters; one column has neither.
for (const [width, height, counters] of [
  [844, 390, true],
  [390, 800, false],
] as const) {
  test.describe(`no rail at ${width}x${height}`, () => {
    test.skip(WRITING, 'the baseline is being written');
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test(`nothing of it can be seen, pressed or tabbed to, and the counters are ${counters ? 'kept' : 'not shown either'}`, async ({ page, browserName }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      await rest(page, top + Math.round(1.5 * screen));
      await expect(page.getByRole('list', { name: 'Jump to a step' })).toHaveCount(0);
      await expect(page.locator(`${RAIL}:visible`)).toHaveCount(0);
      // The check's two counters: rows read, and the balance.
      const meter = page.locator(`${ROOT} [data-scene="check"] .hf-meter`);
      if (counters) await expect(meter).toBeVisible();
      else await expect(meter).toBeHidden();

      // Back one from Skip is the control before the foot row, not a step of the rail.
      const skip = page.locator('#film').getByRole('button', { name: 'Skip this part' });
      await skip.focus();
      await page.keyboard.press(`Shift+${tab(browserName)}`);
      expect(await page.evaluate(() => !!document.activeElement?.closest('[data-rail]')), 'the keyboard is on a step of the rail').toBe(false);
      expect(await page.evaluate(() => document.activeElement === document.body), 'the keyboard is nowhere').toBe(false);
    });
  });
}

// The narrowest wide screens. The words column is about 400px there, and the rail with Skip after
// it has to stay inside that column: seen at 1000x620 and 1024x768, Skip stood over the statement
// while it was still turning flat (0.6 to 0.9 of a screen).
for (const [width, height] of [
  [1000, 620],
  [1024, 768],
] as const) {
  test.describe(`the foot row at ${width}x${height}`, () => {
    test.skip(WRITING, 'the baseline is being written');
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('stays in the words column, clear of the statement while it turns', async ({ page }) => {
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const { top, screen } = await filmPlace(page);
      const faults: string[] = [];
      for (let u = 0.5; u <= 1.0001; u += 0.05) {
        await rest(page, top + Math.round(u * screen));
        const found = await page.evaluate(() => {
          const stage = document.querySelector('[data-home-film] [data-stage]')!;
          const sheet = stage.querySelector('[data-sheet]')!;
          const out: string[] = [];
          const controls = [...stage.querySelectorAll<HTMLElement>('[data-foot] button')].filter((el) => el.getClientRects().length > 0);
          if (controls.length !== 5) out.push(`${controls.length} controls drawn in the foot row, not 5`);
          for (const control of controls) {
            const name = (control.textContent ?? '').trim();
            const box = control.getBoundingClientRect();
            if (box.width < 43.5 || box.height < 43.5) out.push(`${name} is ${box.width.toFixed(1)}x${box.height.toFixed(1)}px`);
            if (control.scrollWidth > control.clientWidth) out.push(`${name} does not fit its button`);
            // Asked of the browser's own hit-testing, so a tilted statement is judged where it is drawn.
            let under = false;
            for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98]) {
              for (const fy of [0.05, 0.5, 0.95]) {
                if (document.elementsFromPoint(box.left + box.width * fx, box.top + box.height * fy).some((at) => sheet.contains(at))) under = true;
              }
            }
            if (under) out.push(`${name} shares the screen with the statement`);
          }
          return out;
        });
        for (const fault of found) faults.push(`${u.toFixed(2)}: ${fault}`);
      }
      expect(faults).toEqual([]);
    });
  });
}

// On the plain page the same link is the browser's own, to the Check block.
test.describe('"See how it works" on the plain page, at 1440x860', () => {
  test.skip(WRITING, 'the baseline is being written');
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'reduce' } });

  test('lands on the Check block, under the header', async ({ page }) => {
    await open(page);
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await expect(page.locator(RAIL)).toHaveCount(0);
    await page.locator(`${ROOT} .hf-hero a[href="#how"]`).click();
    const gap = () => page.evaluate(() => document.getElementById('how')!.getBoundingClientRect().top - document.querySelector('[data-home-film] header')!.getBoundingClientRect().bottom);
    await expect.poll(gap, { timeout: 8000 }).toBeLessThanOrEqual(20);
    await page.waitForTimeout(400);
    expect(await gap()).toBeGreaterThanOrEqual(0);
    expect(await gap()).toBeLessThanOrEqual(20);
    expect(page.url()).toMatch(/#how$/);
  });
});
