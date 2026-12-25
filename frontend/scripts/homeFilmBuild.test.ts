// Checks a finished build, so it is skipped in an ordinary test run. CI runs it after two builds,
// the first in its "User frontend" job and the second in "Home page film":
//
//   npm run build                         && HOME_FILM_BUILD_CHECK=off npm test -- scripts/homeFilmBuild.test.ts
//   FINORA_HOME_FILM=true npm run build   && HOME_FILM_BUILD_CHECK=on  npm test -- scripts/homeFilmBuild.test.ts
//
// Off: today's page ships and nothing of the new page is in any file. On: the new page is what
// the prerender wrote for "/", as a plain page. See scripts/homeFilmSwitch.mjs for the switch.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { homeCopy } from '../src/pages/landing/home/homeCopy';

const mode = process.env.HOME_FILM_BUILD_CHECK;
const dist = path.join(__dirname, '..', 'dist');

/** Every file under a folder. */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

/** Every string reachable in a value. A function is called with a sample amount for each argument. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    const build = value as (...args: string[]) => unknown;
    return strings(build(...Array.from({ length: build.length }, () => '₹1')));
  }
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

const files = () =>
  walk(dist)
    .filter((f) => /\.(html|js|css|txt)$/.test(f))
    .map((f) => [path.relative(dist, f), fs.readFileSync(f, 'utf8')] as const);

// The rest of the app's own source: everything but the new page and the tests.
const src = path.join(__dirname, '..', 'src');
const NEW_PAGE = [path.join(src, 'pages', 'landing', 'home') + path.sep, path.join(src, 'pages', 'HomeFilm.tsx')];
const otherSource = walk(src)
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !NEW_PAGE.some((p) => f.startsWith(p)))
  .map((f) => fs.readFileSync(f, 'utf8'));

// A sentence proves the new page is in a build only if nothing else says it. Two rules:
// - four words or more: a short label such as "Import a statement" is said all over the app;
// - not written in any other source file. Measured on the first run of this check: today's
//   pricing section has the same heading as the new one, and the signed-in app's dashboard
//   and reports say one of the new page's labels. Read from the source, not listed here, so
//   the next sentence two pages share does not need this file changed.
const longEnough = strings(homeCopy).filter((s) => s.split(' ').length >= 4);
const sentences = longEnough.filter((s) => !otherSource.some((body) => body.includes(s)));

describe('the helpers of this check', () => {
  it('finds sentences in the new page’s words, including the ones built from an amount', () => {
    expect(sentences.length).toBeGreaterThanOrEqual(10);
    expect(sentences).toContain(homeCopy.see.kept('₹1', '₹1'));
    expect(sentences).toContain(homeCopy.remembers.heading);
  });

  it('leaves out a sentence another page also says, and a short label', () => {
    expect(longEnough).toContain(homeCopy.pricingHeading);
    expect(sentences).not.toContain(homeCopy.pricingHeading);
    expect(sentences).not.toContain(homeCopy.see.keptLabel);
  });
});

describe.skipIf(mode !== 'off')('switch off', () => {
  it('ships no file and no sentence of the new page', () => {
    const built = files();
    expect(built.length).toBeGreaterThan(10);
    // Gathered into one list so a failure names every file and sentence, not only the first.
    const found: string[] = [];
    for (const [name, body] of built) {
      // The page's root class and attribute: in its markup, its script and its stylesheet.
      if (body.includes('home-film')) found.push(`${name}: home-film`);
      for (const s of sentences) if (body.includes(s)) found.push(`${name}: ${s}`);
    }
    expect(found).toEqual([]);
  });

  // The new page's own way of loading its styles (scripts/firstPaintCss.mjs) is not today's page's.
  it('links the stylesheet from the head of the home page, as before', () => {
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
    expect(doc.body.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    expect(html).not.toContain('data-first-paint');
  });
});

describe.skipIf(mode !== 'on')('switch on', () => {
  it('prerenders the new plain page for /', () => {
    const doc = new DOMParser().parseFromString(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'text/html');
    expect(doc.querySelector('[data-home-film]')).not.toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('canvas')).toBeNull();
    expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
    for (const id of ['film', 'features', 'ask-fyn', 'trust', 'security', 'pricing', 'faq', 'final', 'how'])
      expect(doc.getElementById(id), id).not.toBeNull();
    expect(doc.querySelector('link[rel="preload"][as="font"]')).not.toBeNull();
  });

  // Only the running page carries `data-swap`, which switches the browser's scroll anchoring off
  // (HomeFilm.tsx says why). On the prerendered page it would cost a reader their place while the
  // fonts arrive: measured in Chromium, a reload then ended 28px out.
  it('leaves scroll anchoring on in the prerendered page', () => {
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    expect(html).not.toContain('data-swap');
    // The running page's mark and the stylesheet's rule for it are in the build all the same.
    const shipped = files();
    expect(shipped.some(([name, body]) => name.endsWith('.js') && body.includes('data-swap'))).toBe(true);
    expect(shipped.some(([name, body]) => name.endsWith('.css') && body.includes('[data-swap]'))).toBe(true);
  });

  // The page's only pictures are at its foot: two QR codes and two store badges. Found in the
  // first switched-on build: the prerender put a preload line for three of them at the very top
  // of the page, so a browser fetched pictures the visitor is a long scroll from (and that a
  // phone never draws) ahead of the stylesheet's fonts. A picture marked lazy gets no such line.
  it('asks the browser to fetch no picture early', () => {
    const doc = new DOMParser().parseFromString(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'text/html');
    const early = [...doc.querySelectorAll('link[rel="preload"][as="image"]')].map((link) => link.getAttribute('href'));
    expect(early).toEqual([]);
    expect(doc.querySelectorAll('[data-home-film] img').length).toBeGreaterThanOrEqual(4);
  });

  // The first paint does not wait for the app's whole stylesheet: the page file carries the rules
  // it can use, and the link to the full stylesheet is the last thing in the body, where it holds
  // up nothing above it. scripts/firstPaintCss.mjs says why; e2e/home/first-paint.spec.ts checks
  // in a browser that the page looks the same before that stylesheet arrives as after.
  it('carries the home page’s first-paint rules, and links the full stylesheet last', () => {
    const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(0);
    const rules = doc.head.querySelector('style[data-first-paint]')?.textContent ?? '';
    // Asked as yes or no: a failure then prints one word, not the page's whole stylesheet.
    expect(rules.includes('.home-film .hf-header')).toBe(true);
    expect(rules.includes('Inter Rupee')).toBe(true);
    const links = doc.body.querySelectorAll('link[rel="stylesheet"]');
    expect(links).toHaveLength(1);
    expect(doc.body.lastElementChild).toBe(links[0]);
    // A fraction of the full stylesheet, or the page file would have grown for nothing.
    const full = fs.readFileSync(path.join(dist, links[0].getAttribute('href')!.replace(/^\//, '')), 'utf8');
    expect(rules.length).toBeLessThan(full.length / 2);
    // No rule for a state only the page's script sets: that script runs after the full stylesheet.
    expect(full.includes('[data-swap]')).toBe(true);
    expect(rules.includes('[data-swap]')).toBe(false);
  });

  // Found in the first build with them: at under a kilobyte each, the build wrote all eight
  // rupee-only font files into the stylesheet as text, 5.8 KB more for every page whether it sets
  // the sign or not. As files, a browser fetches only the weights a page sets the sign in.
  it('ships the rupee-only fonts as files, not as text in the stylesheet', () => {
    const fonts = fs.readdirSync(path.join(dist, 'assets')).filter((name) => /-rupee-\d+-[\w-]+\.woff2$/.test(name));
    expect(fonts).toHaveLength(8);
    const stylesheet = files().find(([name]) => /^assets[\\/]index-[^\\/]*\.css$/.test(name))![1];
    for (const font of fonts) expect(stylesheet.includes(`/assets/${font}`), font).toBe(true);
  });

  it('leaves every other page’s stylesheet link in its head', () => {
    for (const name of ['privacy.html', 'help.html', '404.html', 'spa-shell.html']) {
      const html = fs.readFileSync(path.join(dist, name), 'utf8');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.head.querySelectorAll('link[rel="stylesheet"]'), name).toHaveLength(1);
      expect(html, name).not.toContain('data-first-paint');
    }
  });

  // The page is built twice, once for the browser and once for the prerender. Both must have
  // taken the switch, or the browser would replace the prerendered page with the other one.
  it('ships the new page in the browser’s scripts too', () => {
    const scripts = files().filter(([name]) => name.endsWith('.js'));
    expect(scripts.some(([, body]) => body.includes('data-home-film'))).toBe(true);
  });
});
