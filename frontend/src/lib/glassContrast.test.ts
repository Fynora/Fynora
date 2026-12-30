import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COLOR_HEX } from './categoryIcons';
import { onDark } from './summaryBars';

/**
 * Text on the dashboard's glass, measured from the colours in index.css themselves. Glass lets some of what is
 * behind it through, so each surface is laid over every backdrop colour at full strength, and over nothing:
 * the worst of them has to stay readable.
 */
const css = readFileSync('src/index.css', 'utf8');
type Rgb = [number, number, number];

const hex = (value: string): { rgb: Rgb; alpha: number } => {
  const digits = value.slice(1).length === 3 ? [...value.slice(1)].map((c) => c + c).join('') : value.slice(1);
  const part = (i: number) => parseInt(digits.slice(i, i + 2), 16);
  return { rgb: [part(0), part(2), part(4)], alpha: digits.length === 8 ? part(6) / 255 : 1 };
};
const over = (top: string, below: Rgb): Rgb => {
  const { rgb, alpha } = hex(top);
  return rgb.map((c, i) => c * alpha + below[i] * (1 - alpha)) as Rgb;
};
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

/** The declarations of the first rule with exactly this selector. */
function rule(selector: string): string {
  const lines = css.split('\n');
  const at = lines.findIndex((line) => line.trimStart().startsWith(`${selector} {`));
  expect(at, `${selector} is in index.css`).toBeGreaterThan(-1);
  const from = lines.slice(at).join('\n');
  return from.slice(from.indexOf('{') + 1, from.indexOf('}'));
}
function value(selector: string, name: string): string {
  const found = new RegExp(`${name}:\\s*([^;]+);`).exec(rule(selector));
  expect(found, `${name} in ${selector}`).not.toBeNull();
  return found![1].trim();
}
const ink = (selector: string): Rgb => value(selector, '--color-ink').split(' ').map(Number) as Rgb;
const colours = (text: string) => [...text.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((m) => m[0]);

describe.each([
  { theme: 'light', root: ':root', page: '.glass-page' },
  { theme: 'dark', root: '.dark', page: '.dark .glass-page' },
])('text on glass, $theme', ({ theme, root, page }) => {
  const ground = hex(value(root, '--color-bg')).rgb;
  const backdrop = colours(value(page, '--glass-backdrop')).map((c) => hex(c.slice(0, 7)).rgb);
  const behind = [ground, ...backdrop];
  const text = {
    ink: ink(root),
    muted: hex(value(page, '--color-muted')).rgb,
    good: hex(value(page, '--color-success')).rgb,
    warning: hex(value(page, '--color-warning')).rgb,
    bad: hex(value(root, '--color-danger')).rgb,
  };

  it('has three backdrop colours', () => {
    expect(new Set(backdrop.map(String)).size).toBe(3);
  });

  it.each(Object.entries(text))('%s reads on a panel', (_name, colour) => {
    for (const under of behind) expect(contrast(colour, over(value(page, '--glass-fill'), under))).toBeGreaterThanOrEqual(4.5);
  });

  // The title, the line under it and today's date. Green, red and amber are only ever written on a panel.
  it.each([['ink', text.ink], ['muted', text.muted]] as const)('%s reads on the backdrop itself', (_name, colour) => {
    for (const under of behind) expect(contrast(colour, under)).toBeGreaterThanOrEqual(4.5);
  });

  // Transactions: the row under the pointer and the one that is open are tinted, not filled.
  it.each(Object.entries(text))('%s reads on the open payment', (_name, colour) => {
    const tint = /rgb\(var\(--color-ink\) \/ ([\d.]+)\)/.exec(value('.tx-row.is-open', 'background'))!;
    for (const under of behind) {
      const panel = over(value(page, '--glass-fill'), under);
      const row = text.ink.map((c, i) => c * Number(tint[1]) + panel[i] * (1 - Number(tint[1]))) as Rgb;
      expect(contrast(colour, row)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the top bar and the month list read over the page and over the hero', () => {
    const hero = over(value(theme === 'light' ? '.flow-hero' : '.dark .flow-hero', 'background'), ground);
    for (const under of [...behind, hero]) {
      const bar = over(value(page, '--glass-bar'), under);
      expect(contrast(text.ink, bar)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text.muted, bar)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('everything written on the hero reads, and every part of the bar can be told from it', () => {
    const fill = value(theme === 'light' ? '.flow-hero' : '.dark .flow-hero', 'background');
    for (const under of behind) {
      const hero = over(fill, under);
      // #8ED3AE is also written as text: the People totals band's "Owed to you" (`.people-hero`).
      for (const written of ['#F4F1EC', '#D3CEC4', '#B5B2A9', '#fbbf24', '#f87171', '#8ED3AE']) {
        expect(contrast(hex(written).rgb, hero), written).toBeGreaterThanOrEqual(4.5);
      }
      for (const part of ['#F4F1EC', '#D3CEC4', '#B5B0A6', '#99958C', '#837F77', '#7A766E', '#8ED3AE', '#3DA870']) {
        expect(contrast(hex(part).rgb, hero), part).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('without glass', () => {
  it('is solid, with no backdrop, for reduced transparency and for a browser that cannot blur', () => {
    const solid = /--glass-fill: var\(--color-card\); --glass-bar: var\(--color-card\);/;
    for (const condition of ['@media (prefers-reduced-transparency: reduce)', '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))']) {
      const at = css.indexOf(condition);
      expect(at, condition).toBeGreaterThan(-1);
      const block = css.slice(at, css.indexOf('\n}', at));
      expect(block).toMatch(solid);
      expect(block).toMatch(/\.glass-backdrop \{ display: none; \}/);
    }
  });

  it('never blurs the bar itself, which would trap the windows it opens inside it', () => {
    expect(rule('.glass-bar')).not.toMatch(/backdrop-filter/);
  });
});

/** Statement History's timeline is on the dark hero in both themes. A bar is told from the hero by its words and edge too. */
describe('the statement timeline', () => {
  const grounds = ['.flow-hero', '.dark .flow-hero'].map((hero) => over(value(hero, 'background'), hex(value(hero === '.flow-hero' ? ':root' : '.dark', '--color-bg')).rgb));
  const first = (selector: string, name: string) => hex(colours(value(selector, name))[0]).rgb;

  it('reads inside its bars, plain, pointed at and open', () => {
    const text = first('.cover-bar', 'color');
    expect(contrast(text, first('.cover-bar', 'background'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, first('.cover-bar:hover', 'background-color'))).toBeGreaterThanOrEqual(4.5);
    const open = ".cover-bar[aria-pressed='true']";
    expect(contrast(hex(/[^-]color: (#\w+)/.exec(rule(open))![1]).rgb, first(open, 'background-color'))).toBeGreaterThanOrEqual(4.5);
    const gap = ".cover-bar.is-gap[aria-pressed='true']";
    expect(contrast(hex(/[^-]color: (#\w+)/.exec(rule(gap))![1]).rgb, first(gap, 'background'))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([['the gap', '.cover-bar.is-gap', 'border'], ['the line under the heading', '.cover-line', 'color'], ['the months', '.cover-row.is-axis .cover-track', 'color']])(
    '%s reads on the hero', (_name, selector, name) => {
      for (const ground of grounds) expect(contrast(first(selector, name), ground)).toBeGreaterThanOrEqual(4.5);
    });
});

/** The Transactions summary card's own parts. Its words are the hero's, measured above. */
describe('the summary card', () => {
  it.each([['the grey part of a bar', '.sum-bar b', 'background', 3], ['money received', '.sum-bar .is-in', 'background', 3], ['the green dot', '.sum-bar em', 'background', 3], ['the small words', '.sum-bar', 'color', 4.5]] as const)(
    '%s reads on it, plain and pressed', (_name, selector, name, least) => {
      for (const [hero, root] of [['.flow-hero', ':root'], ['.dark .flow-hero', '.dark']]) {
        const plain = over(value(hero, 'background'), hex(value(root, '--color-bg')).rgb);
        const pressed = over(value('.sum-bar:hover:not(:disabled)', 'background'), plain);
        for (const ground of [plain, pressed]) expect(contrast(hex(value(selector, name)).rgb, ground)).toBeGreaterThanOrEqual(least);
      }
    });
});

/** The net worth card on Accounts: words on the card itself, and names inside its bars. */
describe('the net worth card', () => {
  const cards = [['.flow-hero', ':root'], ['.dark .flow-hero', '.dark']].map(([hero, root]) => over(value(hero, 'background'), hex(value(root, '--color-bg')).rgb));
  it.each(['.worth h2', '.worth-dates', '.worth-owed', '.worth-left', '.first-steps span'])('%s reads on it', (selector) => {
    for (const card of cards) expect(contrast(hex(value(selector, 'color')).rgb, card)).toBeGreaterThanOrEqual(4.5);
  });
  it.each([
    ['.worth-incomplete', '.worth-incomplete'], ['.worth-incomplete', 'button.worth-incomplete:hover'], ['.worth-bar', '.worth-bar'], ['.worth-bar', 'button.worth-bar:hover'],
    [".worth-bar[aria-pressed='true']", ".worth-bar[aria-pressed='true']"], ['.worth-bar.is-owed', '.worth-bar.is-owed'], ['.worth-bar.is-owed', 'button.worth-bar.is-owed:hover'],
    [".worth-bar.is-owed[aria-pressed='true']", ".worth-bar.is-owed[aria-pressed='true']"],
  ])('the words of %s read on %s', (words, ground) => {
    const colour = /[^-]color: (#\w+)/.exec(rule(words))![1];
    for (const card of cards) expect(contrast(hex(colour).rgb, over(value(ground, 'background'), card))).toBeGreaterThanOrEqual(4.5);
  });
});

/** A category's own colour, mixed as the browser mixes it (`color-mix(in oklab, ...)`), read from the rules themselves. */
describe('category colours', () => {
  const linear = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const gamma = (c: number) => 255 * Math.min(1, Math.max(0, c <= 0.00313 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
  const toLab = (rgb: Rgb) => {
    const [r, g, b] = rgb.map(linear);
    const l = Math.cbrt(0.41222 * r + 0.53633 * g + 0.05145 * b);
    const m = Math.cbrt(0.21190 * r + 0.68070 * g + 0.10740 * b);
    const s = Math.cbrt(0.08830 * r + 0.28172 * g + 0.62998 * b);
    return [
      0.21045 * l + 0.79362 * m - 0.00407 * s,
      1.97800 * l - 2.42859 * m + 0.45059 * s,
      0.02590 * l + 0.78277 * m - 0.80868 * s,
    ];
  };
  const fromLab = ([L, a, b]: number[]): Rgb => {
    const l = (L + 0.39634 * a + 0.21580 * b) ** 3;
    const m = (L - 0.10556 * a - 0.06385 * b) ** 3;
    const s = (L - 0.08948 * a - 1.29149 * b) ** 3;
    return [
      4.07674 * l - 3.30771 * m + 0.23097 * s,
      -1.26844 * l + 2.60976 * m - 0.34132 * s,
      -0.00420 * l - 0.70342 * m + 1.70761 * s,
    ].map(gamma) as Rgb;
  };
  const mix = (one: Rgb, share: number, other: Rgb) => {
    const [x, y] = [toLab(one), toLab(other)];
    return fromLab(x.map((c, i) => c * share + y[i] * (1 - share)));
  };
  const mixes = css.slice(css.indexOf('@supports (color: color-mix(in oklab, red, blue))'));
  /** The mix a rule gives a property, laid out for one category colour. */
  const drawn = (selector: string, property: string, category: Rgb, card: Rgb) => {
    const line = mixes.split('\n').find((l) => l.includes(`${selector} {`) || l.includes(`${selector}, `) && l.includes(`{ ${property}`))!;
    const [, share, other] = new RegExp(`[{ ]${property}: color-mix\\(in oklab, var\\(--category\\) (\\d+)%, ([^)]+\\)?)\\);`).exec(line)!;
    return mix(category, Number(share) / 100, other.startsWith('#') ? hex(other).rgb : card);
  };

  it.each(Object.entries(COLOR_HEX))('%s can be told from the dark summary card, in a bar and in a tile', (_token, value_) => {
    for (const [hero, root] of [['.flow-hero', ':root'], ['.dark .flow-hero', '.dark']]) {
      const ground = over(value(hero, 'background'), hex(value(root, '--color-bg')).rgb);
      expect(contrast(hex(onDark(value_)).rgb, ground), `${root} bar`).toBeGreaterThanOrEqual(3);
      // The card is dark in both themes, so its tiles take the dark mixes in both.
      const tile = drawn('.flow-hero .category-tile', 'background', hex(value_).rgb, ground);
      expect(contrast(drawn('.flow-hero .category-ink', 'color', hex(value_).rgb, ground), tile), `${root} icon`).toBeGreaterThanOrEqual(3);
    }
  });

  it('mixes as a browser does', () => {
    // Half red, half blue in oklab, as Chrome draws it.
    expect(mix([255, 0, 0], 0.5, [0, 0, 255]).map(Math.round)).toEqual([140, 83, 162]);
  });

  it.each(Object.entries(COLOR_HEX))('%s can be told from what it is drawn on', (_token, value_) => {
    const colour = hex(value_).rgb;
    for (const [dark, root] of [['', ':root'], ['.dark ', '.dark']]) {
      const card = hex(value(root, '--color-card')).rgb;
      const tile = drawn(`${dark}.category-tile`, 'background', colour, card);
      const icon = mixes.split('\n').find((l) => l.includes(`${dark}.category-ink { color`))!;
      const [, share, other] = /var\(--category\) (\d+)%, (#\w+)/.exec(icon)!;
      const ink = mix(colour, Number(share) / 100, hex(other).rgb);
      expect(contrast(ink, tile), `${root} icon on its tile`).toBeGreaterThanOrEqual(3);
      expect(contrast(ink, card), `${root} icon on the card`).toBeGreaterThanOrEqual(3);
      const bar = dark ? drawn('.dark .category-fill', 'background', colour, card) : colour;
      expect(contrast(bar, card), `${root} bar`).toBeGreaterThanOrEqual(3);
    }
  });
});
