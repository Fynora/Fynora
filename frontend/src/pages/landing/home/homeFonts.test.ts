import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The rupee sign on the home page. It is the page's only character outside the fonts' "latin"
 * files, and one sign was enough to make a browser fetch the whole "latin-ext" file of every weight
 * it is set in: five files, 121 KB, before first paint (measured, e2e/home/measure.spec.ts). So the
 * page carries the sign alone, cut out of those same files, in two families of its own that go
 * first in every font list. These are the rules that keep it so.
 */
const homeCss = readFileSync('src/pages/landing/home/home.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const fontsTs = readFileSync('src/fonts.ts', 'utf8');
const FONTS = 'src/pages/landing/home/fonts';

/** The weights the app ships of a family, read from src/fonts.ts. */
const shipped = (family: string) =>
  [...fontsTs.matchAll(new RegExp(`@fontsource/${family}/(\\d+)\\.css`, 'g'))].map((m) => Number(m[1]));

const faces = [...homeCss.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
const rupeeFaces = (family: string) => faces.filter((face) => face.includes(`'${family} Rupee'`));

// Measured in task 24: with the 500 weight set on three small notes, the page began 23.7 KB more
// before first paint than the home page before it did, for that one file, and missed its size bar
// by 11.9 KB. The page sets its text in the weights that page already fetched (400, 600, 700).
describe('the page sets no text in a weight of its own', () => {
  it('uses no 500 weight', () => {
    const rules = homeCss.replace(/@font-face\s*\{[^}]*\}/g, '');
    expect(rules.match(/font-weight:\s*500\b|font:\s*500\b/g) ?? []).toEqual([]);
  });
});

describe('the rupee sign has font files of its own', () => {
  it.each(['inter', 'manrope'])('%s: one face for every weight the app ships', (family) => {
    const name = family[0].toUpperCase() + family.slice(1);
    const weights = shipped(family);
    expect(weights.length).toBeGreaterThan(0);
    const declared = rupeeFaces(name);
    expect(declared.map((face) => Number(/font-weight:\s*(\d+)/.exec(face)?.[1])).sort()).toEqual([...weights].sort());
    for (const face of declared) {
      const weight = /font-weight:\s*(\d+)/.exec(face)![1];
      // Only the sign: a wider range would send other characters to a file that has no glyph for them.
      expect(/unicode-range:\s*([^;]+);/.exec(face)?.[1].trim()).toBe('U+20B9');
      expect(face).toMatch(/font-display:\s*swap/);
      expect(face).toContain(`url('./fonts/${family}-rupee-${weight}.woff2') format('woff2')`);
      const file = `${FONTS}/${family}-rupee-${weight}.woff2`;
      expect(existsSync(file), file).toBe(true);
      // One glyph. A file of several kilobytes would be the whole subset again.
      expect(statSync(file).size).toBeLessThan(1500);
    }
  });

  it('goes first wherever a font family is named', () => {
    const lists = [...homeCss.matchAll(/\bfont(?:-family)?:\s*([^;{}]*'(?:Inter|Manrope)'[^;{}]*);/g)].map((m) => m[1]);
    // The page's own rules name a family in a dozen places; none found would mean the pattern broke.
    expect(lists.length).toBeGreaterThanOrEqual(10);
    for (const list of lists) {
      const families = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
      const first = families[0];
      expect(['Inter Rupee', 'Manrope Rupee'], list).toContain(first);
      // Straight after it, the family the sign was cut from, so the sign matches the figures beside it.
      expect(families[1], list).toBe(first.replace(' Rupee', ''));
    }
  });
});
