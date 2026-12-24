import { chromium, expect, test, type Page } from '@playwright/test';
import { ROOT, motionSwitch, open } from './open';

/**
 * The film's two canvases: the slow silk shade behind the page, and the dots over the film.
 *
 * They are optional at every step. They are there only with the film on and only where the
 * browser has WebGL; without them the film's background is a still gradient, and nothing else
 * changes. Whether a browser has WebGL is asked of the browser itself here, never told from its
 * name: a test machine's browser may have none.
 */
const FILM_ON = `${ROOT}[data-film="on"]`;
const ANY_FILM = `${ROOT}[data-film]`;
const SILK = `${ROOT} canvas.hf-silk`;
const DUST = `${ROOT} canvas.hf-dust`;

/**
 * Makes every frame look `ms` long to the page, however long this machine took over it. The film
 * switches its canvas off where frames are late, and a test machine under load draws them late:
 * so the checks that are not about lateness hand the page frames that are on time, and the one
 * that is about lateness hands it late ones.
 */
const framesOf = (page: Page, ms: number) =>
  page.addInitScript((step) => {
    const real = window.requestAnimationFrame.bind(window);
    let seen = Number.NaN;
    let told = Number.NaN;
    window.requestAnimationFrame = (cb) =>
      real((t) => {
        if (t !== seen) {
          seen = t;
          told = Number.isNaN(told) ? t : told + step;
        }
        cb(told);
      });
  }, ms);

/** Counts every canvas the page adds, from before its own scripts run. */
const countCanvases = (page: Page) =>
  page.addInitScript(() => {
    const count = window as unknown as { canvasesAdded: number };
    count.canvasesAdded = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLCanvasElement) count.canvasesAdded += 1;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
const canvasesAdded = (page: Page) => page.evaluate(() => (window as unknown as { canvasesAdded?: number }).canvasesAdded ?? 0);

/** Counts every picture any WebGL canvas of the page draws. */
const countDraws = (page: Page) =>
  page.addInitScript(() => {
    const count = window as unknown as { silkDraws: number };
    count.silkDraws = 0;
    if (typeof WebGLRenderingContext === 'undefined') return;
    const real = WebGLRenderingContext.prototype.drawArrays;
    WebGLRenderingContext.prototype.drawArrays = function (...args) {
      count.silkDraws += 1;
      return real.apply(this, args);
    };
  });
const draws = (page: Page) => page.evaluate(() => (window as unknown as { silkDraws: number }).silkDraws);

/** Whether this browser, on this machine, hands out a WebGL context at all. */
const hasWebgl = (page: Page) =>
  page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl');
    const there = !!gl && !gl.isContextLost();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return there;
  });

/**
 * The page asks the browser for a canvas only if a graphics card will draw it: one drawn by the
 * processor takes the film's own frames from it. The browsers these checks run in have no
 * graphics card, on most machines. So the checks that are about the canvas itself take that one
 * condition out of the page's request, and the check below named for it leaves it in.
 */
const softwareAllowed = (page: Page) =>
  page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, attrs?: object) {
      return real.call(this, kind, attrs ? { ...attrs, failIfMajorPerformanceCaveat: false } : attrs);
    } as typeof real;
    if (typeof WebGLRenderingContext === 'undefined') return;
    // The two questions a page can ask about what draws its WebGL.
    const RENDERER = 0x1f01;
    const UNMASKED_RENDERER = 0x9246;
    const ask = WebGLRenderingContext.prototype.getParameter;
    WebGLRenderingContext.prototype.getParameter = function (this: WebGLRenderingContext, name: number) {
      return name === RENDERER || name === UNMASKED_RENDERER ? 'A graphics card, for these checks' : ask.call(this, name);
    };
  });

/**
 * Whether a graphics card draws this browser's WebGL: it hands a context out when asked to refuse
 * one the processor would draw, and does not name a software drawer as what draws it.
 */
const hasGraphicsCard = (page: Page) =>
  page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!gl || gl.isContextLost()) return false;
    const more = gl.getExtension('WEBGL_debug_renderer_info');
    const names = `${more ? String(gl.getParameter(more.UNMASKED_RENDERER_WEBGL)) : ''} ${String(gl.getParameter(gl.RENDERER))}`;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(names);
  });

/** The still gradient the film has behind it, as the browser computed it; 'none' where it is not shown. */
const gradient = (page: Page) =>
  page.evaluate((root) => {
    const css = getComputedStyle(document.querySelector(root)!, '::before');
    return css.display === 'none' || css.content === 'none' ? 'none' : css.backgroundImage;
  }, ROOT);

/**
 * What the canvas has drawn, at five places, read in the frame it was drawn in: once the browser
 * has shown a frame the canvas keeps nothing to read. The film asks for its next frame before it
 * draws, so a frame asked for here comes after the film's.
 */
const drawn = (page: Page) =>
  page.evaluate(
    (selector) =>
      new Promise<number[][]>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const canvas = document.querySelector<HTMLCanvasElement>(selector)!;
            const gl = canvas.getContext('webgl')!;
            const at = (x: number, y: number) => {
              const px = new Uint8Array(4);
              gl.readPixels(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
              return [...px];
            };
            done([at(0.5, 0.5), at(0.1, 0.1), at(0.9, 0.2), at(0.2, 0.85), at(0.8, 0.8)]);
          }),
        ),
      ),
    SILK,
  );

interface CardWatch {
  /** How many dots the page last drew, and how many times it has drawn them. */
  dotsDrawn: number;
  dotDraws: number;
  /** What the graphics card called an error after a draw, and shader values it gave no place. */
  cardErrors: string[];
  noPlace: string[];
}
/**
 * Watches what the page asks of the graphics card. A picture made of points is the dots'. The
 * card's errors throw nothing and a value with no place is dropped without a word, so both are
 * asked after here: the error flag after every draw, and the place of every value as it is found.
 */
const countDots = (page: Page) =>
  page.addInitScript(() => {
    const seen = window as unknown as CardWatch;
    seen.dotsDrawn = 0;
    seen.dotDraws = 0;
    seen.cardErrors = [];
    seen.noPlace = [];
    if (typeof WebGLRenderingContext === 'undefined') return;
    // A canvas is given its class only once its picture is built.
    const of = (gl: WebGLRenderingContext): string => (gl.canvas instanceof HTMLCanvasElement && gl.canvas.className) || 'a canvas being built';
    const draw = WebGLRenderingContext.prototype.drawArrays;
    WebGLRenderingContext.prototype.drawArrays = function (mode, first, n) {
      if (mode === WebGLRenderingContext.POINTS) {
        seen.dotsDrawn = n;
        seen.dotDraws += 1;
      }
      draw.call(this, mode, first, n);
      const error = this.getError();
      if (error !== WebGLRenderingContext.NO_ERROR && !this.isContextLost()) seen.cardErrors.push(`${of(this)}: 0x${error.toString(16)}`);
    };
    const value = WebGLRenderingContext.prototype.getUniformLocation;
    WebGLRenderingContext.prototype.getUniformLocation = function (program, name) {
      const at = value.call(this, program, name);
      if (at === null) seen.noPlace.push(`${of(this)}: ${name}`);
      return at;
    };
    const list = WebGLRenderingContext.prototype.getAttribLocation;
    WebGLRenderingContext.prototype.getAttribLocation = function (program, name) {
      const at = list.call(this, program, name);
      if (at < 0) seen.noPlace.push(`${of(this)}: ${name}`);
      return at;
    };
  });
const cardSaw = (page: Page) =>
  page.evaluate(() => {
    const { dotsDrawn, dotDraws, cardErrors, noPlace } = window as unknown as CardWatch;
    return { dotsDrawn, dotDraws, cardErrors: [...new Set(cardErrors)], noPlace: [...new Set(noPlace)] };
  });
const dotsDrawn = async (page: Page) => (await cardSaw(page)).dotsDrawn;
/** How many times the dots were drawn in the next quarter of a second. */
const dotDrawsNow = async (page: Page) => {
  const before = (await cardSaw(page)).dotDraws;
  await page.waitForTimeout(250);
  return (await cardSaw(page)).dotDraws - before;
};
type Lit = { count: number; box: [number, number, number, number] | null };
/** Waits for the dots canvas to show what `wanted` asks, and hands back the reading that did. */
const litWhen = async (page: Page, message: string, wanted: (seen: Lit) => boolean): Promise<Lit> => {
  let last: Lit = { count: -1, box: null };
  await expect
    .poll(
      async () => {
        last = await lit(page);
        return wanted(last);
      },
      { message },
    )
    .toBe(true);
  return last;
};

/**
 * Where the dots canvas has light on it, read in the frame it was drawn in (see `drawn`): how
 * many of its places are lit, and the box round them in px of the screen. Null where there is no
 * dots canvas.
 */
const lit = (page: Page) =>
  page.evaluate(
    (selector) =>
      new Promise<{ count: number; box: [number, number, number, number] | null }>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const canvas = document.querySelector<HTMLCanvasElement>(selector);
            const gl = canvas?.getContext('webgl');
            if (!canvas || !gl) return done({ count: -1, box: null });
            const { width, height } = canvas;
            const px = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, px);
            const shown = canvas.getBoundingClientRect();
            let count = 0;
            let [left, top, right, bottom] = [width, height, -1, -1];
            for (let y = 0; y < height; y += 1) {
              for (let x = 0; x < width; x += 1) {
                // A speck's faint rim is not counted: only light a visitor would see.
                if (px[(y * width + x) * 4 + 3] < 24) continue;
                count += 1;
                // The graphics card counts rows from the foot of the picture.
                const down = height - 1 - y;
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, down);
                bottom = Math.max(bottom, down);
              }
            }
            const kx = shown.width / width;
            const ky = shown.height / height;
            done({ count, box: count ? [left * kx, top * ky, (right + 1) * kx, (bottom + 1) * ky] : null });
          }),
        ),
      ),
    DUST,
  );

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`the dots canvas at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('with the film on there is one, over the film and under what follows it, out of the way of screen readers and the pointer', async ({ page }) => {
      await softwareAllowed(page);
      await countDots(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      if (!(await hasWebgl(page))) {
        await expect(page.locator('canvas')).toHaveCount(0);
        expect(problems).toEqual([]);
        return;
      }
      const canvas = page.locator(DUST);
      await expect(canvas).toHaveCount(1);
      await expect(canvas).toHaveAttribute('aria-hidden', 'true');
      const seen = await canvas.evaluate((el: HTMLCanvasElement) => {
        const css = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const root = el.closest('[data-home-film]')!;
        const layer = (selector: string) => Number(getComputedStyle(root.querySelector(selector)!).zIndex);
        return {
          position: css.position,
          layer: Number(css.zIndex),
          pointer: css.pointerEvents,
          tabbable: el.tabIndex,
          box: [box.left, box.top, Math.round(box.width), Math.round(box.height)],
          screen: [document.documentElement.clientWidth, window.innerHeight],
          drawn: [el.width, el.height],
          above: [layer('header'), layer('#final'), layer('footer')],
        };
      });
      expect(seen.position).toBe('fixed');
      expect(seen.pointer).toBe('none');
      expect(seen.tabbable).toBe(-1);
      expect(seen.box.slice(0, 2)).toEqual([0, 0]);
      expect(seen.box[2]).toBeGreaterThanOrEqual(seen.screen[0]);
      // As tall as the screen at its tallest: on a phone that is taller than the window.
      expect(seen.box[3]).toBeGreaterThanOrEqual(seen.screen[1]);
      // Never drawn sharper than twice the screen's own px.
      expect(seen.drawn[0]).toBeGreaterThan(0);
      expect(seen.drawn[0]).toBeLessThanOrEqual(seen.box[2] * 2);
      expect(seen.drawn[1]).toBeLessThanOrEqual(seen.box[3] * 2);
      // The header and everything after the film stand over the dots.
      for (const layer of seen.above) expect(layer).toBeGreaterThan(seen.layer);

      // 2,400 dots below 1000px wide, 9,000 from there up.
      await expect.poll(() => dotsDrawn(page)).toBe(width >= 1000 ? 9000 : 2400);
      // They come into the air over the film's first two seconds, all over the screen.
      await litWhen(
        page,
        'the dots in the air are spread over most of the screen',
        ({ count, box }) => count > 50 && box !== null && box[2] - box[0] > width * 0.6 && box[3] - box[1] > height * 0.6,
      );

      // A press anywhere lands on the page under them.
      const hits = await page.evaluate(() => [0.2, 0.5, 0.8].map((x) => document.elementFromPoint(window.innerWidth * x, window.innerHeight * 0.6)?.tagName));
      for (const hit of hits) expect(hit).not.toBe('CANVAS');
      expect(problems).toEqual([]);
    });

    test('the graphics card calls nothing an error, and every value of both pictures has its place', async ({ page }) => {
      await softwareAllowed(page);
      await countDots(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(DUST)).toHaveCount(1);

      const to = async (top: number) => {
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Math.round(top));
        await page.waitForTimeout(250);
      };
      // Through the film: the air, the check's line and its alarm, the sorting, rows on their way.
      for (const screens of [0.3, 1.4, 1.7, 2.7, 3.3, 3.8, 4.3, 4.7]) await to(screens * height);
      // Through the ending, where it is pinned: the sign closing, standing and bursting.
      const ending = await page.evaluate(() => {
        const final = document.querySelector('#final')!;
        const box = final.getBoundingClientRect();
        return { top: box.top + window.scrollY, travel: box.height - window.innerHeight };
      });
      for (const part of [-0.5, 0, 0.3, 0.6, 1]) await to(ending.top + part * Math.max(ending.travel, height));
      // The other number of dots, and back. The page is put where rows are on their way each time
      // it is asked: a window that changes size keeps the visitor where the film had got to, which
      // after the long jump back from the ending may be a place where no dot shows.
      const flying = async (): Promise<number> => {
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), Math.round(3.4 * height));
        await page.waitForTimeout(150);
        return dotsDrawn(page);
      };
      await page.setViewportSize({ width: width >= 1000 ? 800 : 1200, height });
      await expect.poll(flying, { message: 'dots drawn on the other width' }).toBe(width >= 1000 ? 2400 : 9000);
      await page.setViewportSize({ width, height });
      await expect.poll(flying, { message: 'dots drawn back on this width' }).toBe(width >= 1000 ? 9000 : 2400);

      const seen = await cardSaw(page);
      expect(seen.dotDraws, 'times the dots were drawn').toBeGreaterThan(20);
      expect(seen.cardErrors, 'what the graphics card called an error').toEqual([]);
      expect(seen.noPlace, 'shader values the graphics card gave no place').toEqual([]);
      await expect(page.locator(`${ROOT} canvas`)).toHaveCount(2);
      expect(problems).toEqual([]);
    });

    test('they are gone into the statement when the sorting ends, and fly with the rows to the bar', async ({ page }) => {
      await softwareAllowed(page);
      await countDots(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(DUST)).toHaveCount(1);
      await litWhen(page, 'dots are in the air', ({ count }) => count > 50);
      expect(await dotDrawsNow(page), 'times the dots are drawn while some are in the air').toBeGreaterThan(0);

      // Just before the last step: every dot is in its row, and nothing is in the air. With no dot
      // to show, the page stops drawing them. (An empty reading alone would not say so: a canvas
      // reads empty between frames too.)
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), Math.round(2.99 * height));
      await expect.poll(() => dotDrawsNow(page), { message: 'times the dots are drawn with every dot in its row' }).toBe(0);
      expect((await lit(page)).count, 'light left on the dots canvas').toBe(0);
      // Part-way through it: rows are on their way to the bar, and their dots with them.
      await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), Math.round(3.4 * height));
      await litWhen(page, 'dots are on their way with the rows', ({ count }) => count > 20);
      expect(await dotDrawsNow(page), 'times the dots are drawn with rows on their way').toBeGreaterThan(0);
      await expect(page.locator(DUST)).toHaveCount(1);
      expect(problems).toEqual([]);
    });

    test('they close into the rupee sign where the ending’s paper opens from', async ({ page }) => {
      await softwareAllowed(page);
      await countDots(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(DUST)).toHaveCount(1);

      // The ending's top edge at the top of the screen: the sign is closed, and the paper has not opened.
      const pinned = await page.evaluate(() => {
        const final = document.querySelector('#final');
        if (!final?.hasAttribute('data-pinned')) return false;
        window.scrollTo({ top: Math.round(window.scrollY + final.getBoundingClientRect().top), behavior: 'instant' });
        return true;
      });
      if (width >= 1000) expect(pinned, 'the ending is pinned on a wide screen').toBe(true);
      test.skip(!pinned, 'the ending’s words do not fit on this screen, so it is not pinned');
      const paper = await page.locator(`${ROOT} #final [data-flood]`).evaluate((el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, height: box.height };
      });
      // The sign is 0.56 of the paper's height tall, or 0.74 of its width where that is less, and
      // stands round the point the paper's circle opens from: half-way across, 46% of the way down.
      const tall = Math.min(0.56 * paper.height, 0.74 * paper.width);
      const middle = [paper.left + paper.width / 2, paper.top + paper.height * 0.46];
      // Every dot is in the sign: nothing is lit further from its middle than the sign reaches.
      // Its strokes are drawn round lines that reach its edges, so half a stroke stands outside
      // them (measured: 0.055 of its height), and each dot is a few px across.
      const slack = tall * 0.06 + 16;
      const { box } = await litWhen(
        page,
        'every dot stands in the rupee sign, round the point the paper opens from',
        ({ count, box: at }) =>
          count > 200 &&
          at !== null &&
          at[3] - at[1] > tall * 0.85 &&
          at[0] > middle[0] - tall / 2 - slack &&
          at[2] < middle[0] + tall / 2 + slack &&
          at[1] > middle[1] - tall / 2 - slack &&
          at[3] < middle[1] + tall / 2 + slack,
      );
      const sign = box!;
      expect(Math.abs((sign[1] + sign[3]) / 2 - middle[1]), 'how far the sign’s middle is from the point the paper opens from').toBeLessThan(tall * 0.08);
      expect(Math.abs((sign[0] + sign[2]) / 2 - middle[0]), 'how far the sign’s middle is from the middle of the paper').toBeLessThan(tall * 0.12);

      // The sign is gone before the paper is whole, and under the whole paper nothing is drawn.
      await page.evaluate(() => {
        const final = document.querySelector('#final')!;
        window.scrollTo({ top: Math.floor(window.scrollY + final.getBoundingClientRect().bottom - window.innerHeight) - 2, behavior: 'instant' });
      });
      await expect.poll(() => page.locator(`${ROOT} #final [data-flood]`).evaluate((el: HTMLElement) => el.style.getPropertyValue('--hf-flood-clip'))).toBe('none');
      await expect.poll(() => dotDrawsNow(page), { message: 'times the dots are drawn under the whole paper' }).toBe(0);
      await expect(page.locator(DUST)).toHaveCount(1);
      expect(problems).toEqual([]);
    });

    test('their context being lost takes both canvases away for the visit, and the film goes on', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(DUST)).toHaveCount(1);

      await page.locator(DUST).evaluate((el: HTMLCanvasElement) => el.getContext('webgl')!.getExtension('WEBGL_lose_context')!.loseContext());
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      expect(await gradient(page)).toContain('radial-gradient');

      const toggle = await motionSwitch(page);
      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.waitForTimeout(300);
      await expect(page.locator('canvas')).toHaveCount(0);
      expect(problems).toEqual([]);
    });
  });
}

// The design doc, "The canvases are optional at every step": a canvas that makes frames late goes.
for (const rate of [4, 20] as const) {
  test.describe(`a phone whose processor is ${rate} times slower`, () => {
    test.use({ viewport: { width: 390, height: 800 }, contextOptions: { reducedMotion: 'no-preference' } });

    // Measured on the machine this was written on, with the canvases drawn by its processor: four
    // times slower held at most 16 late frames in its worst 120 and kept its canvases. Twenty times
    // slower reached the thirty and lost them in five runs of six; in the sixth it held ten and
    // kept them (why that run was fast was not found out). So what is checked is what must hold
    // either way: canvases never stay through more late frames than the rule allows, never come
    // back, and the film is on. That thirty late frames take them away is checked above, with
    // frame times handed to the page.
    test('never holds late frames for its canvases, and keeps the film', async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'slowing the processor is Chromium’s own switch');
      test.setTimeout(180_000);
      await softwareAllowed(page);
      // Every frame the page is shown: how long it took, and whether a canvas was in the page.
      await page.addInitScript(() => {
        const seen = window as unknown as { frames: [number, number][] };
        seen.frames = [];
        let last = Number.NaN;
        const tick = (t: number) => {
          if (!Number.isNaN(last)) seen.frames.push([t - last, document.querySelectorAll('canvas').length]);
          last = t;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      // Slowed once the page is up: this is about the frames of the film, not about loading.
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate });

      for (const screens of [0.5, 1, 1.5, 2, 2.5, 3, 3.3, 3.6, 4, 4.5]) {
        await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), Math.round(screens * 800));
        await page.waitForTimeout(700);
      }
      const frames = await page.evaluate(() => (window as unknown as { frames: [number, number][] }).frames);
      const canvases = await page.locator('canvas').count();
      await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });

      // The page gives its canvases up at thirty late frames in 120. No 120 frames in a row that
      // all had a canvas in the page hold more than that, and the one that tipped it.
      let worst = 0;
      for (let from = 0; from < frames.length; from += 1) {
        let late = 0;
        for (let i = from; i < Math.min(frames.length, from + 120) && frames[i][1] > 0; i += 1) late += frames[i][0] > 50 ? 1 : 0;
        worst = Math.max(worst, late);
      }
      test.info().annotations.push({ type: 'frames', description: `${frames.length} frames, worst 120 with a canvas held ${worst} late, canvases left ${canvases}` });
      expect(worst, 'late frames among 120 in a row drawn with a canvas in the page').toBeLessThanOrEqual(31);
      // Canvases that went stay away.
      const gone = frames.findIndex((frame, i) => i > 0 && frame[1] === 0 && frames[i - 1][1] > 0);
      if (gone >= 0) expect(frames.slice(gone).every((frame) => frame[1] === 0), 'no canvas came back once they were given up').toBe(true);

      // The film is on, and still moves with the page.
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.evaluate(() => window.scrollTo({ top: Math.round(2.5 * 800), behavior: 'instant' }));
      await expect(page.locator(`${ROOT} [data-stage]`)).toHaveCount(1);
      expect(problems).toEqual([]);
    });
  });
}

for (const [width, height] of [
  [1440, 860],
  [390, 800],
] as const) {
  test.describe(`the background canvas at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('with the film on there is one, behind the page, out of the way of screen readers and the pointer', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      // With or without the canvas, the film has its still gradient under it.
      expect(await gradient(page)).toContain('radial-gradient');

      if (!(await hasWebgl(page))) {
        await expect(page.locator('canvas')).toHaveCount(0);
        expect(problems).toEqual([]);
        return;
      }
      await expect(page.locator(`${ROOT} canvas`)).toHaveCount(2);
      const canvas = page.locator(SILK);
      await expect(canvas).toHaveCount(1);
      await expect(canvas).toHaveAttribute('aria-hidden', 'true');
      const seen = await canvas.evaluate((el: HTMLCanvasElement) => {
        const css = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const root = el.closest('[data-home-film]')!;
        const parts = [...root.children];
        return {
          // Only the other canvas may come before it.
          first: parts.slice(0, parts.indexOf(el)).every((part) => part instanceof HTMLCanvasElement),
          position: css.position,
          layer: css.zIndex,
          pointer: css.pointerEvents,
          box: [box.left, box.top, Math.round(box.width), Math.round(box.height)],
          screen: [document.documentElement.clientWidth, window.innerHeight],
          drawnWidth: el.width,
          // The page is a layer of its own, so "behind" is behind the page and not behind its paint.
          isolated: getComputedStyle(root).isolation,
          tabbable: el.tabIndex,
          comesIn: `${css.transitionProperty} ${css.transitionDuration}`,
        };
      });
      expect(seen.first, 'the canvases are the first things in the page, before everything the reader meets').toBe(true);
      expect(seen.position).toBe('fixed');
      expect(seen.layer).toBe('-1');
      expect(seen.isolated).toBe('isolate');
      expect(seen.pointer).toBe('none');
      expect(seen.tabbable).toBe(-1);
      // It comes in over a moment, not all at once, and is whole after it.
      expect(seen.comesIn).toBe('opacity 0.6s');
      await expect(canvas).toHaveCSS('opacity', '1');
      expect(seen.box.slice(0, 2)).toEqual([0, 0]);
      expect(seen.box[2]).toBeGreaterThanOrEqual(seen.screen[0]);
      expect(seen.box[3]).toBe(seen.screen[1]);
      expect(seen.drawnWidth).toBeLessThanOrEqual(900);
      expect(seen.drawnWidth).toBeGreaterThan(0);

      // Something is drawn, it is not one flat colour, and it is dark: the page's text is read on it.
      const pixels = await drawn(page);
      expect(new Set(pixels.map((px) => px.join(','))).size, `five places of the canvas: ${JSON.stringify(pixels)}`).toBeGreaterThan(1);
      for (const [r, g, b] of pixels) {
        expect(r + g + b, `a place of the canvas: ${r},${g},${b}`).toBeGreaterThan(0);
        expect(Math.max(r, g, b), `a place of the canvas: ${r},${g},${b}`).toBeLessThan(90);
      }
      // A click where only the canvas is lands on the page under it.
      const hit = await page.evaluate(() => document.elementFromPoint(4, window.innerHeight - 4)?.tagName);
      expect(hit).not.toBe('CANVAS');
      expect(problems).toEqual([]);
    });

    test('with motion switched off there is none, and it is back with the film', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const webgl = await hasWebgl(page);
      await expect(page.locator(SILK)).toHaveCount(webgl ? 1 : 0);

      const toggle = await motionSwitch(page);
      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await expect(page.locator('canvas')).toHaveCount(0);
      // The plain page has the flat page colour, as it always had.
      expect(await gradient(page)).toBe('none');

      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(SILK)).toHaveCount(webgl ? 1 : 0);
      expect(problems).toEqual([]);
    });

    test('a context that is lost takes the canvas away for the visit, and the film goes on', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(SILK)).toHaveCount(1);

      // The browser's own way of losing a context, as a graphics card that resets does.
      await page.locator(SILK).evaluate((el: HTMLCanvasElement) => el.getContext('webgl')!.getExtension('WEBGL_lose_context')!.loseContext());
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      expect(await gradient(page)).toContain('radial-gradient');

      // Not tried again: not when the film goes and comes back...
      const toggle = await motionSwitch(page);
      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.waitForTimeout(300);
      await expect(page.locator('canvas')).toHaveCount(0);
      // ...and the film still plays.
      await page.evaluate(() => window.scrollTo({ top: Math.round(2.5 * window.innerHeight), behavior: 'instant' }));
      await expect(page.locator(`${ROOT} [data-stage]`)).toHaveCount(1);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      expect(problems).toEqual([]);
    });

    test('a device that draws its frames late loses the canvas and keeps the film', async ({ page }) => {
      await countCanvases(page);
      // Every frame 60ms long: over the 50ms a frame may take.
      await softwareAllowed(page);
      await framesOf(page, 60);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');

      await expect(page.locator('canvas')).toHaveCount(0);
      expect(await canvasesAdded(page), 'canvases the page added before it took them away').toBe(2);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      expect(await gradient(page)).toContain('radial-gradient');

      // Not tried again while the visit lasts.
      const toggle = await motionSwitch(page);
      await toggle.click();
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await toggle.click();
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await page.waitForTimeout(300);
      expect(await canvasesAdded(page)).toBe(2);
      expect(problems).toEqual([]);
    });

    test('is drawn frame after frame, but not under the ending’s paper once that fills the screen', async ({ page }) => {
      await countDraws(page);
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      await expect(page.locator(SILK)).toHaveCount(1);

      // With the page standing still it is drawn all the same: it moves by the clock.
      const atRest = await draws(page);
      await expect.poll(async () => (await draws(page)) - atRest).toBeGreaterThan(5);

      // To two pixels before the end of the ending's pin: the paper is whole and stands on the whole screen.
      const pinned = await page.evaluate(() => {
        const final = document.querySelector('#final');
        if (!final?.hasAttribute('data-pinned')) return false;
        window.scrollTo({ top: Math.floor(window.scrollY + final.getBoundingClientRect().bottom - window.innerHeight) - 2, behavior: 'instant' });
        return true;
      });
      if (width >= 1000) expect(pinned, 'the ending is pinned on a wide screen').toBe(true);
      test.skip(!pinned, 'the ending’s words do not fit on this screen, so it is not pinned');
      await expect.poll(() => page.locator(`${ROOT} #final [data-flood]`).evaluate((el: HTMLElement) => el.style.getPropertyValue('--hf-flood-clip'))).toBe('none');
      await page.waitForTimeout(200);
      const under = await draws(page);
      await page.waitForTimeout(500);
      expect(await draws(page), 'pictures drawn while none of the canvas could be seen').toBe(under);
      // It is still there, and nothing counted it as slow.
      await expect(page.locator(SILK)).toHaveCount(1);

      // On to the footer, which stands on the dark page again.
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await expect.poll(async () => (await draws(page)) - under).toBeGreaterThan(5);
      await expect(page.locator(SILK)).toHaveCount(1);
      expect(problems).toEqual([]);
    });

    test('after the page is left no canvas remains, and none comes back with the plain page', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator(SILK)).toHaveCount((await hasWebgl(page)) ? 1 : 0);

      await page.evaluate(() => window.scrollTo({ top: Math.round(1.5 * window.innerHeight), behavior: 'instant' }));
      await page.waitForTimeout(200);
      const menu = page.locator(`${ROOT} header .hf-menu summary`);
      if (await menu.isVisible()) await menu.click();
      await page.locator(`${ROOT} header a[href^="/auth"]:visible`).first().click();
      await page.waitForURL('**/auth**');
      await expect(page.locator(ROOT)).toHaveCount(0);
      await expect(page.locator('canvas.hf-silk')).toHaveCount(0);

      // Back is the plain page (the visitor is not at its top), and the plain page has no canvas.
      await page.goBack();
      await page.waitForSelector(ROOT);
      await page.waitForTimeout(700);
      await expect(page.locator(ANY_FILM)).toHaveCount(0);
      await expect(page.locator('canvas')).toHaveCount(0);
      expect(problems).toEqual([]);
    });
  });
}

test.describe('a visitor who asked for less movement', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'reduce' } });

  test('gets no canvas and no gradient: the plain page as it always was', async ({ page }) => {
    await countCanvases(page);
    const { problems } = await open(page);
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    expect(await canvasesAdded(page)).toBe(0);
    expect(await gradient(page)).toBe('none');
    expect(problems).toEqual([]);
  });
});

test.describe('a browser that would draw the canvas with its processor', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  // Measured before this was asked of the browser: five pages at once in a browser with no
  // graphics card drew frames of 77 to 117ms with the canvas, and of 17ms without it.
  test('is given the film on its still gradient, and no canvas', async ({ page }) => {
    await countCanvases(page);
    const { problems } = await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    const card = await hasGraphicsCard(page);
    test.info().annotations.push({ type: 'graphics card', description: String(card) });
    await page.waitForTimeout(300);
    await expect(page.locator('canvas')).toHaveCount(card ? 2 : 0);
    expect(await canvasesAdded(page)).toBe(card ? 2 : 0);
    expect(await gradient(page)).toContain('radial-gradient');

    // Not asked for again when the film goes and comes back.
    const toggle = await motionSwitch(page);
    await toggle.click();
    await expect(page.locator(ANY_FILM)).toHaveCount(0);
    await toggle.click();
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    await expect(page.locator('canvas')).toHaveCount(card ? 2 : 0);
    expect(problems).toEqual([]);
  });
});

// The rail is shown on a wide screen only: one column has none (home.css).
for (const [width, height] of [[1440, 860]] as const) {
  test.describe(`the dimmest words over the canvas at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    // The steps of the rail that are not the current one are the dimmest words that stand on the
    // dark page. Each is held against the lightest place of the canvas behind it, at the two
    // moments the canvas was measured lightest there: the alarm, and the green of the last step.
    test('the rail’s other steps stay readable: 4.5 to 1 against the lightest place behind them', async ({ page }) => {
      await softwareAllowed(page);
      await framesOf(page, 16);
      await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
      for (const screens of [1.6, 3.6]) {
        await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), Math.round(screens * height));
        await page.waitForTimeout(1200);
        const lowest = await page.evaluate(
          (selector) =>
            new Promise<{ label: string; ratio: number }[]>((done) => {
              const part = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
              const light = (c: number[]) => 0.2126 * part(c[0]) + 0.7152 * part(c[1]) + 0.0722 * part(c[2]);
              const canvas = document.querySelector<HTMLCanvasElement>(selector)!;
              const gl = canvas.getContext('webgl')!;
              const labels = [...document.querySelectorAll<HTMLElement>('[data-home-film] .hf-rail button:not([aria-current])')].filter((el) => el.getBoundingClientRect().width > 0);
              const found = labels.map((el) => ({ label: el.textContent ?? '', ratio: 99 }));
              const buf = new Uint8Array(canvas.width * canvas.height * 4);
              let left = 20;
              const tick = () => {
                gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, buf);
                labels.forEach((el, n) => {
                  const box = el.getBoundingClientRect();
                  // A mixed colour is reported as color(srgb r g b), its parts from 0 to 1.
                  const css = getComputedStyle(el).color;
                  const ink = css
                    .match(/[\d.]+/g)!
                    .slice(0, 3)
                    .map((v) => Number(v) * (css.startsWith('color(') ? 255 : 1));
                  const kx = canvas.width / window.innerWidth;
                  const ky = canvas.height / window.innerHeight;
                  let most = 0;
                  for (let y = Math.max(0, Math.floor((window.innerHeight - box.bottom) * ky)); y < Math.min(canvas.height, Math.ceil((window.innerHeight - box.top) * ky)); y += 1) {
                    for (let x = Math.max(0, Math.floor(box.left * kx)); x < Math.min(canvas.width, Math.ceil(box.right * kx)); x += 1) {
                      const i = (y * canvas.width + x) * 4;
                      most = Math.max(most, light([buf[i], buf[i + 1], buf[i + 2]]));
                    }
                  }
                  found[n].ratio = Math.min(found[n].ratio, (light(ink) + 0.05) / (most + 0.05));
                });
                left -= 1;
                if (left > 0) requestAnimationFrame(() => requestAnimationFrame(tick));
                else done(found);
              };
              requestAnimationFrame(() => requestAnimationFrame(tick));
            }),
          SILK,
        );
        expect(lowest.length, 'steps of the rail that are not the current one').toBeGreaterThan(0);
        for (const { label, ratio } of lowest) expect(ratio, `"${label}" ${screens} screens into the film`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });
}

test.describe('the canvas over many switches of the film', () => {
  test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference' } });

  // A browser hands out only so many contexts at a time (sixteen in Chromium): each canvas that
  // goes has to give its own back.
  test('is there and drawn after the film has gone and come back twenty times', async ({ page }) => {
    await softwareAllowed(page);
    await framesOf(page, 16);
    const { problems } = await open(page);
    await expect(page.locator(FILM_ON)).toHaveCount(1);
    test.skip(!(await hasWebgl(page)), 'this browser has no WebGL on this machine');
    const toggle = await motionSwitch(page);
    for (let i = 0; i < 20; i += 1) {
      await toggle.click();
      await expect(page.locator('canvas')).toHaveCount(0);
      await toggle.click();
      await expect(page.locator(SILK)).toHaveCount(1);
      await expect(page.locator(DUST)).toHaveCount(1);
    }
    for (const which of [SILK, DUST]) {
      const lost = await page.locator(which).evaluate((el: HTMLCanvasElement) => el.getContext('webgl')!.isContextLost());
      expect(lost, which).toBe(false);
    }
    const pixels = await drawn(page);
    for (const [r, g, b] of pixels) expect(r + g + b).toBeGreaterThan(0);
    await expect.poll(async () => (await lit(page)).count, { message: 'places of the dots canvas with light on them' }).toBeGreaterThan(0);
    await expect(page.locator(`${ROOT} canvas`)).toHaveCount(2);
    expect(problems).toEqual([]);
  });
});

for (const [name, options] of [
  ['whose system draws pages in its own high-contrast colours', { forcedColors: 'active' }],
  ['who asks for more contrast', { contrast: 'more' }],
] as const) {
  test.describe(`a visitor ${name}`, () => {
    test.use({ viewport: { width: 1440, height: 860 }, contextOptions: { reducedMotion: 'no-preference', ...options } });

    test('gets the film on the page’s flat background: no canvas over it and no gradient', async ({ page }) => {
      await softwareAllowed(page);
      await countCanvases(page);
      await framesOf(page, 16);
      const { problems } = await open(page);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      const asked = await page.evaluate(() => matchMedia('(forced-colors: active), (prefers-contrast: more)').matches);
      test.skip(!asked, 'this browser does not tell the page of this setting');
      await page.waitForTimeout(300);
      await expect(page.locator('canvas')).toHaveCount(0);
      expect(await canvasesAdded(page)).toBe(0);
      expect(await gradient(page)).toBe('none');

      // The film plays all the same.
      await page.evaluate(() => window.scrollTo({ top: Math.round(2.5 * window.innerHeight), behavior: 'instant' }));
      await page.waitForTimeout(600);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator('canvas')).toHaveCount(0);
      expect(problems).toEqual([]);
    });
  });
}

test.describe('a browser with no graphics card to draw with', () => {
  test('gets the film with its still gradient: no canvas and no error', async ({ browserName }) => {
    test.skip(browserName !== 'chromium', 'the switches that take the graphics card away are Chromium’s');
    const browser = await chromium.launch({ args: ['--disable-gpu', '--disable-software-rasterizer'] });
    try {
      const context = await browser.newContext({
        baseURL: test.info().project.use.baseURL,
        viewport: { width: 1440, height: 860 },
        reducedMotion: 'no-preference',
      });
      const page = await context.newPage();
      await countCanvases(page);
      const { problems } = await open(page);
      expect(await hasWebgl(page), 'the browser was started without WebGL').toBe(false);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator('canvas')).toHaveCount(0);
      // The canvas the page tried was never put in the page.
      expect(await canvasesAdded(page)).toBe(0);
      expect(await gradient(page)).toContain('radial-gradient');

      // The film plays without it.
      await page.evaluate(() => window.scrollTo({ top: Math.round(2.5 * window.innerHeight), behavior: 'instant' }));
      await page.waitForTimeout(600);
      await expect(page.locator(FILM_ON)).toHaveCount(1);
      await expect(page.locator('canvas')).toHaveCount(0);
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});
