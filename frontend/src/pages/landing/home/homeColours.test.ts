import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TAG_TEXT } from './sampleMonth';

/**
 * The new home page's colours, measured from index.css itself with the WCAG contrast formula (the
 * same arithmetic as src/lib/glassContrast.test.ts). A grey that fails here gets changed; the
 * threshold does not.
 */
const css = readFileSync('src/index.css', 'utf8');
/** home.css without its comments, so a comment may name what the rules must not use. */
const homeCss = readFileSync('src/pages/landing/home/home.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const NEW = [
  '--m-graphite', '--m-paper', '--m-text', '--m-text-2', '--m-text-3', '--m-mint', '--m-green',
  '--m-red', '--m-part-2', '--m-part-3', '--m-part-4', '--m-part-5', '--m-red-ink', '--m-green-ink',
  '--m-graphite-2',
];
/** Bar parts one to six, in order. */
const BAR = ['--m-paper', '--m-part-2', '--m-part-3', '--m-part-4', '--m-part-5', '--m-green'];
const AA_TEXT = 4.5;

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
const contrast = (a: string, b: string) => ratio(rgb(a), rgb(b));

/** The declarations of the `.marketing` block. */
function marketingBlock(): string {
  const at = css.indexOf('\n.marketing {');
  expect(at, '.marketing is in index.css').toBeGreaterThan(-1);
  return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
}
/** A variable's six-digit hex value, following one `var(--other)`. */
function colour(name: string): string {
  const found = new RegExp(`${name}:\\s*([^;]+);`).exec(marketingBlock());
  expect(found, `${name} is declared in .marketing`).not.toBeNull();
  const value = found![1].trim();
  const alias = /^var\((--[\w-]+)\)$/.exec(value);
  if (alias) return colour(alias[1]);
  expect(value, `${name} is a six-digit hex colour`).toMatch(/^#[0-9A-Fa-f]{6}$/);
  return value;
}

describe('home page colours', () => {
  it.each(['--m-text', '--m-text-2', '--m-text-3', '--m-mint', '--m-red'])('%s reads on the dark page', (name) => {
    expect(contrast(colour(name), colour('--m-graphite'))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it.each(['--m-surface', '--m-paper'])('statement ink reads on %s', (name) => {
    expect(contrast(colour('--m-ink'), colour(name))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  // On the white statement, money out is red and money in is green, in darker shades than the
  // page's own red and green, which are made for the dark background.
  it.each(['--m-red-ink', '--m-green-ink', '--m-ink-2'])('%s reads on the statement', (name) => {
    expect(contrast(colour(name), colour('--m-surface'))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  // The Free plan's card is a raised panel on the dark page; the Plus card, the ending and the
  // footer are paper, with ink text and an ink button.
  it('keeps the plan cards and the paper sections readable', () => {
    for (const name of ['--m-text', '--m-text-2', '--m-mint']) {
      expect(contrast(colour(name), colour('--m-graphite-2')), `${name} on the raised panel`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    for (const name of ['--m-ink', '--m-ink-2']) {
      expect(contrast(colour(name), colour('--m-paper')), `${name} on paper`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    // The ticks beside each feature are drawings, not text: 3 to 1. The statement green is too
    // light on paper for words (under 4.5), so no rule may use it for text there.
    expect(contrast(colour('--m-green-ink'), colour('--m-paper'))).toBeGreaterThanOrEqual(3);
    expect(contrast(colour('--m-mint'), colour('--m-graphite-2'))).toBeGreaterThanOrEqual(3);
    expect(contrast(colour('--m-paper'), colour('--m-ink'))).toBeGreaterThanOrEqual(AA_TEXT);
    expect(colour('--m-graphite-2')).not.toBe(colour('--m-graphite'));
  });

  // The month cards: a category chip in mint with ink text, on a paper-coloured box whose small
  // print is the second ink.
  it('keeps the month cards readable', () => {
    expect(contrast(colour('--m-ink'), colour('--m-mint'))).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(colour('--m-ink-2'), colour('--m-paper'))).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(colour('--m-red-ink'), colour('--m-paper'))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('keeps the not-read line readable: white on the statement red', () => {
    expect(contrast(colour('--m-surface'), colour('--m-red-ink'))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  // A row's category tag is filled with the colour of its bar part. The tag's text is ink, except
  // on the darkest grey, where the design draws it in white (TAG_TEXT in sampleMonth.ts).
  it.each(BAR)('a tag filled with bar part %s keeps its text readable', (name) => {
    const text = TAG_TEXT[BAR.indexOf(name)] === 'light' ? '--m-surface' : '--m-ink';
    expect(contrast(colour(text), colour(name))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('keeps the mock-up grey for bar part five', () => {
    expect(colour('--m-part-5').toUpperCase()).toBe('#7A766E');
  });

  it('keeps every bar part visible against the page (3:1 for shapes)', () => {
    for (const name of BAR) expect(contrast(colour(name), colour('--m-graphite')), name).toBeGreaterThanOrEqual(3);
  });

  it('declares each new variable once in index.css', () => {
    for (const name of NEW) {
      const declared = css.match(new RegExp(`^\\s*${name}:`, 'gm')) ?? [];
      expect(declared, name).toHaveLength(1);
    }
  });

  it('adds the new variables to the existing block without touching the old ones', () => {
    expect(colour('--m-surface').toUpperCase()).toBe('#FFFFFF');
    expect(colour('--m-ink')).toBe('#161513');
    expect(colour('--m-graphite')).toBe('#111317');
    expect(colour('--m-paper').toUpperCase()).toBe('#F4F1EC');
  });
});

describe('home page stylesheet', () => {
  it('uses the variables, never their hex values', () => {
    const values = [...marketingBlock().matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((m) => m[0].toLowerCase());
    for (const used of homeCss.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []) {
      expect(values, `${used} should be written as its variable`).not.toContain(used.toLowerCase());
    }
  });

  it('scopes every rule under .home-film and prefixes its own classes with hf-', () => {
    const selectors = [...homeCss.matchAll(/(^|[{}])\s*([^{}@]+?)\s*\{/g)].map((m) => m[2]);
    expect(selectors.length).toBeGreaterThan(0);
    for (const group of selectors) {
      // A comma inside :is(...) or :not(...) does not start a new selector.
      const topLevel = group.replace(/\([^()]*\)/g, (inner) => inner.replace(/,/g, ' '));
      for (const selector of topLevel.split(',').map((s) => s.trim())) {
        if (/^(from|to|\d+%)$/.test(selector)) continue; // keyframe steps
        expect(selector, selector).toMatch(/^\.marketing\.home-film\b|^\.home-film\b/);
        for (const cls of selector.match(/\.[\w-]+/g) ?? []) {
          expect(cls, `${cls} in "${selector}"`).toMatch(/^\.(marketing|home-film|hf-[\w-]+)$/);
        }
      }
    }
  });

  // The header's backing lets a little of the page through, so it is laid over the lightest and
  // the darkest thing that can pass behind it: the statement and the page itself.
  it('keeps header text readable on the header backing, whatever is behind it', () => {
    const found = /\.hf-header-bar\s*\{[^}]*?background:\s*rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/.exec(homeCss);
    expect(found, 'the header bar has an rgb() backing').not.toBeNull();
    const [r, g, b, alpha] = found!.slice(1).map(Number);
    for (const behind of ['--m-surface', '--m-graphite']) {
      const under = rgb(colour(behind));
      const backing = [r, g, b].map((c, i) => c * alpha + under[i] * (1 - alpha)) as Rgb;
      for (const text of ['--m-text', '--m-text-2']) {
        expect(ratio(rgb(colour(text)), backing), `${text} over ${behind}`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });

  it('has no @layer, which a file without Tailwind directives cannot use', () => {
    expect(homeCss).not.toMatch(/@layer\b/);
  });
});
