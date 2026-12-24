import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { ROOT, open } from './open';

/**
 * The film on the real page against the approved mock-up.
 *
 * fixtures/mockup-poses.json holds where the mock-up drew the statement and each of its twelve
 * rows, at seven screen sizes and ten moments of the film (recorded in Chromium from the mock-up
 * itself, with the slow drift of its lifted rows switched off). Here the real page is put at the
 * same moments and must draw the same boxes, to the pixel.
 *
 * Where the real page differs for a reason, the reason and the allowance are a row of the table
 * in fixtures/mockup-differences.md, which this file reads. A difference with no row there is a
 * fault in the page.
 */
interface Recorded {
  size: [number, number];
  /** The moment, in screens scrolled into the film; `y` is the whole pixel that was scrolled to. */
  u: number;
  y: number;
  screen: number;
  sheet: number[];
  rows: number[][];
}

interface Allowance {
  size: string;
  moment: string;
  what: 'statement' | 'rows' | 'all';
  px: number;
}

const fixtures = path.join(__dirname, 'fixtures');
const recorded = JSON.parse(readFileSync(path.join(fixtures, 'mockup-poses.json'), 'utf8')) as Recorded[];

/**
 * Table rows of the form `| 390x800 | 0.5 | rows | 2.5 | why |`. The moment is one moment, a run
 * of them with both ends counted (`0.95-4.35`), or `all`.
 */
const allowances: Allowance[] = readFileSync(path.join(fixtures, 'mockup-differences.md'), 'utf8')
  .split('\n')
  .map((line) => /^\| (\d+x\d+) \| ([\d.]+(?:-[\d.]+)?|all) \| (statement|rows|all) \| ([\d.]+) \| .+ \|$/.exec(line.trim()))
  .filter((found): found is RegExpExecArray => found !== null)
  .map(([, size, moment, what, px]) => ({ size, moment, what: what as Allowance['what'], px: Number(px) }));

const EXACT = 1;
function covers(written: string, moment: number): boolean {
  if (written === 'all') return true;
  const [from, to = from] = written.split('-').map(Number);
  return moment >= from && moment <= to;
}
function allowed(size: string, moment: number, what: 'statement' | 'rows'): number {
  const rows = allowances.filter((a) => a.size === size && covers(a.moment, moment) && (a.what === 'all' || a.what === what));
  return Math.max(EXACT, ...rows.map((a) => a.px));
}

const SHEET = `${ROOT} [data-sheet]`;
// A row's paper is its face: the box that is drawn, and that grows into its part of the bar.
const ROW = `${ROOT} [data-row] > [data-face]`;

test('the recording is whole: seven sizes, ten moments each, twelve rows', () => {
  expect(recorded).toHaveLength(70);
  expect(new Set(recorded.map((r) => r.size.join('x'))).size).toBe(7);
  for (const r of recorded) expect(r.rows).toHaveLength(12);
});

const sizes = [...new Set(recorded.map((r) => r.size.join('x')))];

for (const size of sizes) {
  const moments = recorded.filter((r) => r.size.join('x') === size);
  const [width, height] = moments[0].size;

  test.describe(size, () => {
    // The mock-up was recorded in Chromium; a pixel-for-pixel comparison belongs to the same engine.
    test.skip(({ browserName }) => browserName !== 'chromium', 'recorded in Chromium');
    test.use({ viewport: { width, height }, contextOptions: { reducedMotion: 'no-preference' } });

    test('the film draws the statement and its rows where the mock-up did', async ({ page }) => {
      await open(page);
      await expect(page.locator(`${ROOT}[data-film="on"]`), 'the film is on').toHaveCount(1);

      const film = await page.evaluate(() => {
        const section = document.getElementById('film')!;
        return Math.round(section.getBoundingClientRect().top + window.scrollY);
      });

      for (const want of moments) {
        await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), film + want.y);
        // The film glides to where the page was scrolled, and parts of the glide are still: on
        // the way from 0.95 to 1.5 nothing on the statement moves until the held row lifts, just
        // before the end. So "nothing moved" is not "arrived", and a reading taken on stillness
        // alone was the picture of an earlier moment (seen: 131ms after scrolling, the held row
        // not yet lifted). The glide closes all but 1/e of the gap every 85ms, in steps of 50ms
        // at most: the longest jump here (516px) is within 0.3px after 633ms, or 13 frames when
        // frames come slowly. Both are waited out first; stillness is asked for after.
        await page.evaluate(
          () =>
            new Promise<void>((done) => {
              const from = performance.now();
              let frames = 0;
              const frame = () => {
                frames += 1;
                if (frames >= 16 && performance.now() - from >= 750) done();
                else requestAnimationFrame(frame);
              };
              requestAnimationFrame(frame);
            }),
        );
        const read = () =>
          page.evaluate(
            ({ sheet, row }) => {
              const box = (el: Element) => {
                const r = el.getBoundingClientRect();
                return [r.x, r.y, r.width, r.height];
              };
              return new Promise<{ sheet: number[]; rows: number[][]; at: number }>((done) =>
                requestAnimationFrame(() =>
                  requestAnimationFrame(() =>
                    done({
                      sheet: box(document.querySelector(sheet)!),
                      rows: [...document.querySelectorAll(row)].map(box),
                      at: window.scrollY,
                    }),
                  ),
                ),
              );
            },
            { sheet: SHEET, row: ROW },
          );

        // The pictures trail the scroll and then stop: three readings the same, two frames apart.
        let got = await read();
        let last = '';
        let same = 0;
        for (let tries = 0; tries < 400 && same < 3; tries += 1) {
          got = await read();
          const now = JSON.stringify(got);
          same = now === last && got.at === film + want.y ? same + 1 : 0;
          last = now;
        }
        expect(same, `${size} at ${want.u}: the film came to rest`).toBe(3);
        expect(got.rows, `${size} at ${want.u}: rows on the page`).toHaveLength(12);

        const off = (mine: number[], theirs: number[]) => Math.max(...mine.map((n, i) => Math.abs(n - theirs[i])));
        expect
          .soft(off(got.sheet, want.sheet), `${size} at ${want.u}: the statement, px away from the mock-up (${got.sheet.map((n) => n.toFixed(1))} against ${want.sheet})`)
          .toBeLessThanOrEqual(allowed(size, want.u, 'statement'));
        const rowsOff = got.rows.map((r, i) => off(r, want.rows[i]));
        const worst = rowsOff.indexOf(Math.max(...rowsOff));
        expect
          .soft(rowsOff[worst], `${size} at ${want.u}: row ${worst}, px away from the mock-up (${got.rows[worst].map((n) => n.toFixed(1))} against ${want.rows[worst]})`)
          .toBeLessThanOrEqual(allowed(size, want.u, 'rows'));
      }
    });
  });
}
