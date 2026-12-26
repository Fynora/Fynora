// Checks a finished build, so it is skipped in an ordinary test run. CI runs it in its "Home page
// film" job, after the build:
//
//   npm run build && HOME_FILM_BUILD_CHECK=on npm test -- scripts/homeFilmBuild.test.ts
//
// What it holds the build to: the prerender wrote the home page for "/" as a plain page, and that
// file carries its own first-paint rules.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const mode = process.env.HOME_FILM_BUILD_CHECK;
const dist = path.join(__dirname, '..', 'dist');

/** Every file under a folder. */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const files = () =>
  walk(dist)
    .filter((f) => /\.(html|js|css|txt)$/.test(f))
    .map((f) => [path.relative(dist, f), fs.readFileSync(f, 'utf8')] as const);

describe.skipIf(mode !== 'on')('the built home page', () => {
  it('prerenders the plain page for /', () => {
    const doc = new DOMParser().parseFromString(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), 'text/html');
    expect(doc.querySelector('[data-home-film]')).not.toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('canvas')).toBeNull();
    expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
    for (const id of ['film', 'features', 'more-features', 'ask-fyn', 'trust', 'security', 'pricing', 'faq', 'final', 'how'])
      expect(doc.getElementById(id), id).not.toBeNull();
    expect(doc.querySelector('link[rel="preload"][as="font"]')).not.toBeNull();
  });

  // Only the running page carries `data-swap`, which switches the browser's scroll anchoring off
  // (Landing.tsx says why). On the prerendered page it would cost a reader their place while the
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
  // first build of this page: the prerender put a preload line for three of them at the very top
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

  // The page is built twice, once for the browser and once for the prerender. Both must hold the
  // same page, or the browser would replace the prerendered page with another one.
  it('ships the page in the browser’s scripts too', () => {
    const scripts = files().filter(([name]) => name.endsWith('.js'));
    expect(scripts.some(([, body]) => body.includes('data-home-film'))).toBe(true);
  });
});
