import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { expect, test, type Browser } from '@playwright/test';
import { ROOT } from './open';

/**
 * Speed and size of the home page, before and after a change: the page as the change found it
 * against the page with the change, each from its own finished build served the way Cloudflare
 * Pages serves it. First used to hold the statement film to the page it replaced.
 *
 * Not part of the run in CI: a timing on a shared machine says little, and this needs two builds.
 * It runs only when told where the page from before the change is served.
 *
 * Run from frontend/, wrangler serves frontend/dist whatever folder it is handed: the build leaves
 * a note in frontend/.wrangler/deploy that sends it there. So the page from before is served from
 * a second folder laid out like frontend/ (here ../../before, outside the repository), with the
 * web app's own wrangler:
 *
 *     (the commit the change starts from, in frontend/)
 *                        npm run build
 *                        mkdir -p ../../before/.wrangler
 *                        cp -R dist functions wrangler.jsonc ../../before/
 *                        cp -R .wrangler/deploy ../../before/.wrangler/
 *     (in ../../before)  <path to frontend>/node_modules/.bin/wrangler pages dev dist --port 4174
 *     (the change, in frontend/)
 *                        npm run build
 *     (in e2e/)          HOME_MEASURE_BEFORE=http://localhost:4174 npm run test:home -- measure.spec.ts --project=chromium
 *
 * The check refuses a "before" that fetches the very same files as the "after", which is what a
 * wrong folder gives: one build served twice. The page with the change is taken from this run's
 * own server unless HOME_MEASURE_AFTER names another, such as a preview on Cloudflare. The table
 * is printed and written to the test's output folder.
 *
 * What a visitor is taken to be: a phone 390x800 on Android (so the "Get the app" strip shows),
 * a processor four times slower than this machine's, and a line of 1.6 Mbps down and 150 ms there
 * and back. The page's two API calls are answered here and never leave this machine, so they cost
 * no time on either page; anything a page asks of another host is refused and listed.
 */
const BEFORE = process.env.HOME_MEASURE_BEFORE;
const AFTER = process.env.HOME_MEASURE_AFTER;

const RUNS = 3;
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
/** In bytes a second. The brief gives the way down and the round trip; the way up is the usual companion, 750 kbps. */
const LINE = { offline: false, latency: 150, downloadThroughput: (1.6 * 1000 * 1000) / 8, uploadThroughput: (750 * 1000) / 8 };
const SLOWER = 4;
/** How long the page is watched after it has loaded, for things that move late. */
const WATCHED = 4000;

interface Seen {
  headline: { at: number; what: string }[];
  shifts: number[];
}

interface Run {
  /** The largest thing painted on the first screen: when, and what it was. */
  headline: number;
  headlineIs: string;
  firstPaint: number;
  /** When the page's own files that hold up the first paint had arrived: the document and its stylesheet. */
  page: number;
  styles: number;
  shift: number;
  /** From the first words on screen to the film being on; null where there is no film. */
  ready: number | null;
  /** Every file of the site whose fetch began before anything was painted. */
  files: { path: string; gzip: number }[];
  /** Every file of the site fetched by the end of the watch, first paint or not: gzip bytes, and how many. */
  all: number;
  allFiles: number;
  /** Fetched after first paint: for the reader, no bar. */
  later: { path: string; gzip: number }[];
  /** Whether the page is the statement film's page. One from before the film was not. */
  filmPage: boolean;
  strip: boolean;
  refused: string[];
}

async function load(browser: Browser, url: string): Promise<Run> {
  const origin = new URL(url).origin;
  const context = await browser.newContext({
    viewport: { width: 390, height: 800 },
    userAgent: ANDROID_PHONE,
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const refused: string[] = [];
  const sizes = new Map<string, Promise<number>>();

  await page.route(
    (asked) => asked.origin !== origin && asked.protocol.startsWith('http'),
    (route) => {
      refused.push(route.request().url());
      return route.abort();
    },
  );
  await page.route('**/api/v1/**', (route) => route.fulfill({ status: 404, json: { success: false, message: 'Not answered by this test.' } }));
  await page.route('**/api/v1/auth/refresh', (route) =>
    route.fulfill({ status: 401, json: { success: false, message: 'Please sign in again.', errorCode: 'AUTH_TOKEN_EXPIRED' } }),
  );
  await page.route('**/api/v1/billing/offers', (route) => route.fulfill({ json: { success: true, data: [] } }));

  page.on('response', (response) => {
    if (new URL(response.url()).origin !== origin || response.url().includes('/api/v1/')) return;
    sizes.set(
      response.url(),
      response.body().then(
        (body) => gzipSync(body).length,
        () => 0,
      ),
    );
  });

  await page.addInitScript(() => {
    const seen: Seen = { headline: [], shifts: [] };
    (window as unknown as { seen: Seen }).seen = seen;
    type Largest = PerformanceEntry & { element?: Element | null };
    type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean };
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Largest[]) {
        // Described now: the script may draw the page anew and the element be gone when asked later.
        const el = entry.element;
        const what = el ? `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 48)}"` : 'an element since removed';
        seen.headline.push({ at: entry.startTime, what });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as Shift[]) if (!entry.hadRecentInput) seen.shifts.push(entry.value);
    }).observe({ type: 'layout-shift', buffered: true });
  });

  const session = await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', LINE);
  await session.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });

  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
  const filmPage = (await page.locator(ROOT).count()) > 0;
  if (filmPage) {
    await page.waitForFunction(() => performance.getEntriesByName('home-film-ready').length > 0, null, { timeout: 60_000 }).catch(() => {});
  }
  await page.waitForLoadState('networkidle', { timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(WATCHED);

  const strip = await page.getByRole('link', { name: 'Get the app' }).isVisible();
  const read = await page.evaluate(() => {
    const seen = (window as unknown as { seen: Seen }).seen;
    const at = (name: string) => performance.getEntriesByName(name)[0]?.startTime ?? null;
    const firstPaint = at('first-paint') ?? 0;
    const began = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((file) => file.fetchStart < firstPaint)
      .map((file) => file.name);
    const arrived = (type: string, wanted: (file: PerformanceResourceTiming) => boolean) =>
      Math.max(0, ...(performance.getEntriesByType(type) as PerformanceResourceTiming[]).filter(wanted).map((file) => file.responseEnd));
    return {
      headline: seen.headline.at(-1) ?? null,
      shift: seen.shifts.reduce((sum, value) => sum + value, 0),
      firstPaint,
      page: arrived('navigation', () => true),
      styles: arrived('resource', (file) => new URL(file.name).pathname.endsWith('.css') && file.fetchStart < firstPaint),
      words: at('first-contentful-paint'),
      ready: at('home-film-ready'),
      files: [location.href, ...began],
    };
  });

  const files: Run['files'] = [];
  for (const file of read.files) {
    const size = sizes.get(file);
    if (size) files.push({ path: new URL(file).pathname, gzip: await size });
  }
  const every = await Promise.all(sizes.values());
  const later: Run['later'] = [];
  for (const [file, size] of sizes) {
    if (!read.files.includes(file)) later.push({ path: new URL(file).pathname, gzip: await size });
  }
  await context.close();

  return {
    all: every.reduce((sum, size) => sum + size, 0),
    allFiles: every.length,
    later,
    headline: read.headline?.at ?? Number.NaN,
    headlineIs: read.headline?.what ?? 'nothing',
    firstPaint: read.firstPaint,
    page: read.page,
    styles: read.styles,
    shift: read.shift,
    ready: read.ready !== null && read.words !== null ? read.ready - read.words : null,
    files,
    filmPage,
    strip,
    refused,
  };
}

const middle = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const weight = (run: Run): number => run.files.reduce((sum, file) => sum + file.gzip, 0);
const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

function table(before: Run[], after: Run[]): string {
  const row = (name: string, read: (runs: Run[]) => string) => `| ${name} | ${read(before)} | ${read(after)} |`;
  const each = (runs: Run[], value: (run: Run) => number, show: (n: number) => string) =>
    `${show(middle(runs.map(value)))} (${runs.map((run) => show(value(run))).join(', ')})`;
  const list = (files: Run['files']) => files.map((file) => `- \`${file.path}\` ${kb(file.gzip)}`).join('\n') || '- none';
  const files = (runs: Run[]) => list(runs[0].files);
  const later = (runs: Run[]) => list(runs[0].later);
  return [
    `| Middle of ${RUNS} runs (each run) | Before | After |`,
    '| --- | --- | --- |',
    row('Time to the headline', (runs) => each(runs, (run) => run.headline, seconds)),
    row('First paint', (runs) => each(runs, (run) => run.firstPaint, seconds)),
    row('The page file arrived', (runs) => each(runs, (run) => run.page, seconds)),
    // The page carries its first rules and does not wait for this. One from before the film did.
    row('Its stylesheet arrived', (runs) => each(runs, (run) => run.styles, seconds)),
    row('Layout shift, app strip showing', (runs) => each(runs, (run) => run.shift, (n) => n.toFixed(4))),
    row('Fetched before first paint, gzip', (runs) => `${each(runs, weight, kb)} in ${runs[0].files.length} files`),
    row('Fetched in all, gzip (no bar: for the reader)', (runs) => `${each(runs, (run) => run.all, kb)} in ${runs[0].allFiles} files`),
    row('First words to film on', (runs) => (runs.some((run) => run.ready === null) ? 'no film' : each(runs, (run) => run.ready ?? 0, seconds))),
    row('What the headline time is of', (runs) => runs[0].headlineIs),
    '',
    `Before, files fetched before first paint (first run):\n${files(before)}`,
    '',
    `After, files fetched before first paint (first run):\n${files(after)}`,
    '',
    `Before, files fetched after first paint (first run):\n${later(before)}`,
    '',
    `After, files fetched after first paint (first run):\n${later(after)}`,
  ].join('\n');
}

test.describe('speed and size, before and after @measure', () => {
  test.skip(!BEFORE, 'only when told where the page from before the change is served (HOME_MEASURE_BEFORE)');

  test('the page is no slower to its headline, no heavier to first paint and moves no more than before', async ({ browser, browserName, baseURL }) => {
    test.skip(browserName !== 'chromium', 'the slowed processor and line, and the two timings, are Chromium’s');
    test.setTimeout(15 * 60_000);

    const before: Run[] = [];
    const after: Run[] = [];
    // Turn about, so that whatever else this machine is doing falls on both alike.
    for (let run = 0; run < RUNS; run += 1) {
      before.push(await load(browser, BEFORE!));
      after.push(await load(browser, AFTER ?? baseURL!));
    }

    const report = table(before, after);
    writeFileSync(test.info().outputPath('measure.md'), `${report}\n`);
    await test.info().attach('measure.md', { body: report, contentType: 'text/markdown' });
    console.log(`\n${report}\n`);

    // One build served twice fetches the same files, named by their contents, both times.
    const fetched = (run: Run) => [...run.files, ...run.later].map((file) => file.path).sort().join('\n');
    expect.soft(fetched(before[0]), 'HOME_MEASURE_BEFORE serves another build than the one measured against it').not.toBe(fetched(after[0]));
    for (const run of after) {
      expect.soft(run.filmPage, 'the page with the change is the home page').toBe(true);
      expect.soft(run.ready, 'the film came on').not.toBeNull();
    }
    for (const run of [...before, ...after]) {
      expect.soft(run.strip, 'the app strip is showing').toBe(true);
      expect.soft(run.refused, 'asked of another host').toEqual([]);
      expect.soft(Number.isFinite(run.headline), 'a headline time was read').toBe(true);
    }

    const of = (runs: Run[], value: (run: Run) => number) => middle(runs.map(value));
    expect.soft(of(after, (run) => run.headline), 'time to the headline, ms').toBeLessThanOrEqual(of(before, (run) => run.headline));
    expect.soft(of(after, weight), 'fetched before first paint, gzip bytes').toBeLessThanOrEqual(of(before, weight));
    // A late font can nudge a word by a pixel; that comes to less than a thousandth.
    expect.soft(of(after, (run) => run.shift), 'layout shift').toBeLessThanOrEqual(of(before, (run) => run.shift) + 0.001);
  });
});
