import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QUERIES } from './motion/mode';
import { TAG_TEXT } from './sampleMonth';

/**
 * The home page's colours, measured from index.css itself with the WCAG contrast formula (the
 * same arithmetic as src/lib/glassContrast.test.ts). A grey that fails here gets changed; the
 * threshold does not.
 */
const css = readFileSync('src/index.css', 'utf8');
/** home.css without its comments, so a comment may name what the rules must not use. */
const homeCss = readFileSync('src/pages/landing/home/home.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const NEW = [
  '--m-graphite', '--m-paper', '--m-text', '--m-text-2', '--m-text-3', '--m-mint', '--m-green',
  '--m-red', '--m-part-2', '--m-part-3', '--m-part-4', '--m-part-5', '--m-red-ink', '--m-green-ink',
  '--m-graphite-2', '--m-mint-wash',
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

  // The month cards: a category chip in mint with ink text, on a box in a pale wash of the same
  // mint, whose small print is the second ink and whose amount is the statement red.
  it('keeps the month cards readable', () => {
    expect(contrast(colour('--m-ink'), colour('--m-mint'))).toBeGreaterThanOrEqual(AA_TEXT);
    for (const name of ['--m-ink', '--m-ink-2', '--m-red-ink']) {
      expect(contrast(colour(name), colour('--m-mint-wash')), `${name} on the wash`).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  // The owner's decision, 2026-12-25, after seeing the cards on the live page: the box behind the
  // remembered row is not the page's warm paper colour. It is a wash of the chip's green, light
  // enough that the box is still a part of the white card, and the chip stands out from it no less
  // than it did from paper.
  it('draws the remembered row of a month card on a pale mint wash, not on paper', () => {
    const box = /\.home-film \.hf-month-key \{([^}]*)\}/.exec(homeCss)?.[1] ?? '';
    expect(box).toMatch(/background:\s*var\(--m-mint-wash\);/);
    const [r, g, b] = rgb(colour('--m-mint-wash'));
    expect(g, 'green leads in the wash').toBeGreaterThan(Math.max(r, b));
    expect(contrast(colour('--m-mint-wash'), colour('--m-surface')), 'the wash against the card').toBeLessThan(1.2);
    expect(contrast(colour('--m-mint'), colour('--m-mint-wash'))).toBeGreaterThanOrEqual(contrast(colour('--m-mint'), colour('--m-paper')));
  });

  // The block of other features. Its tiles come in four colours: the statement white, the mint
  // wash, mint itself, and the raised panel. Each sentence is checked on the colour it sits on.
  it('keeps the features block readable on each of its four tile colours', () => {
    for (const ground of ['--m-surface', '--m-mint-wash', '--m-mint']) {
      expect(contrast(colour('--m-ink'), colour(ground)), `a tile's name on ${ground}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    for (const ground of ['--m-surface', '--m-mint-wash']) {
      expect(contrast(colour('--m-ink-2'), colour(ground)), `a tile's sentence on ${ground}`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    for (const name of ['--m-text', '--m-text-2']) {
      expect(contrast(colour(name), colour('--m-graphite-2')), `${name} on the raised tile`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    // The sample rows under People are white, on the wash: owed to you in the statement green,
    // you owe in its red, the name in ink.
    for (const name of ['--m-green-ink', '--m-red-ink', '--m-ink']) {
      expect(contrast(colour(name), colour('--m-surface')), `${name} on a white row`).toBeGreaterThanOrEqual(AA_TEXT);
    }
    // The sample bars under Budgets are shapes on white: 3 to 1.
    expect(contrast(colour('--m-green-ink'), colour('--m-surface'))).toBeGreaterThanOrEqual(3);
  });

  /** What one rule of home.css declares, by its whole selector. */
  const rule = (selector: string) =>
    new RegExp(`${selector.replace(/[.*+?^$()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(homeCss)?.[1] ?? '';

  it('gives each tone of tile its ground, and writes the mint tile in ink throughout', () => {
    expect(rule('.home-film .hf-more-tile')).toMatch(/background:\s*var\(--m-surface\);/);
    expect(rule('.home-film .hf-more-tile')).toMatch(/color:\s*var\(--m-ink\);/);
    expect(rule('.home-film .hf-more-tile p')).toMatch(/color:\s*var\(--m-ink-2\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="wash"]')).toMatch(/background:\s*var\(--m-mint-wash\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="mint"]')).toMatch(/background:\s*var\(--m-mint\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="mint"] p')).toMatch(/color:\s*var\(--m-ink\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="dark"]')).toMatch(/background:\s*var\(--m-graphite-2\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="dark"]')).toMatch(/color:\s*var\(--m-text\);/);
    expect(rule('.home-film .hf-more-tile[data-tone="dark"] p')).toMatch(/color:\s*var\(--m-text-2\);/);
    expect(rule('.home-film .hf-more-bars i')).toMatch(/background:\s*var\(--m-green-ink\);/);
  });

  // The link in a tile is the tile's own ink, so its colour does not say it is a link: the line
  // under it does.
  it('underlines the one link in the features block', () => {
    expect(rule('.home-film .hf-more-link')).toMatch(/text-decoration:\s*underline;/);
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

  // Seen in a browser at 1024px: the tilted statement reaches past the right edge of the screen,
  // and without this the whole page scrolls sideways. `clip` rather than `hidden`, so the film
  // does not become a scroll container (which would stop anything inside it from sticking).
  it('cuts the tilted statement off at the edge of the page, sideways only', () => {
    const film = /\.home-film \.hf-film \{([^}]*)\}/.exec(homeCss)?.[1] ?? '';
    expect(film).toMatch(/overflow-x:\s*clip;/);
    expect(film).not.toMatch(/overflow(-y)?:\s*(hidden|clip|auto|scroll)/);
  });

  // Seen in a browser: the header's 12px top margin ran through the page root (nothing drawn sits
  // above the header while no offer is live), so the root started 12px down and the pale body
  // colour showed above it. A flow root keeps its children's margins inside itself.
  it('keeps the header margin inside the page, so no strip of the body colour shows above it', () => {
    const root = /\.marketing\.home-film \{([^}]*)\}/.exec(homeCss)?.[1] ?? '';
    expect(root).toMatch(/display:\s*flow-root;/);
  });

  // Measured in a browser at 1280px: "Trust" and "FAQ" in the header were 36px and 29px wide,
  // "FAQ" and "About" in the footer 27px and 39px, and the logo link 32px tall. A target is 44px
  // both ways.
  it('makes short links and the logo at least 44px in both directions', () => {
    const rule = (selector: string) =>
      new RegExp(`${selector.replace(/[.*+?^$()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(homeCss)?.[1] ?? '';
    expect(rule('.home-film .hf-footer a')).toMatch(/min-width:\s*44px;/);
    expect(rule('.home-film .hf-footer a')).toMatch(/min-height:\s*44px;/);
    expect(rule('.home-film .hf-logo a')).toMatch(/min-height:\s*44px;/);
    // Below 360px the word is clipped and the mark stands alone: 32px wide, measured at 320px.
    expect(rule('.home-film .hf-logo a')).toMatch(/min-width:\s*44px;/);
    // 29px, the narrowest header link, plus 8px each side is 45px.
    const pad = /padding:\s*10px (\d+)px;/.exec(rule('.home-film .hf-header-nav > a,\n.home-film .hf-header-signin'));
    expect(Number(pad?.[1])).toBeGreaterThanOrEqual(8);
  });

  // The bar's last item, "Get the app", holds two links of its own: the store badges. A rule for
  // every link under the bar's nav gave them the section links' padding and colour, and moved the
  // badges off the codes above them.
  it('styles the bar’s section links as the nav’s own children, not every link under it', () => {
    expect(homeCss).not.toMatch(/\.hf-header-nav a\b/);
    expect(homeCss).toMatch(/\.hf-header-nav > a\b/);
  });

  // Seen in a browser: with the same layer number as the header, the header (later in the page)
  // was drawn over the focused link and its logo covered the first word.
  it('draws the focused skip link above the header', () => {
    const layer = (selector: string) =>
      Number(new RegExp(`${selector.replace(/[.*+?^$()|[\]\\]/g, '\\$&')} \\{[^}]*z-index:\\s*(\\d+);`).exec(homeCss)?.[1]);
    expect(layer('.home-film .hf-skip:focus-visible')).toBeGreaterThan(layer('.home-film .hf-header'));
  });

  it('has no @layer, which a file without Tailwind directives cannot use', () => {
    expect(homeCss).not.toMatch(/@layer\b/);
  });

  // The layout rule's own words (motion/mode.ts), which the movement asks the browser with too.
  const BESIDE_WIDE: string = QUERIES.wide;
  const BESIDE_SHORT: string = QUERIES.compact;

  // Seen in a browser: with the tilted statement beside the words on a short screen narrower than
  // this (640x360, 667x375 and 568x320, phones on their side, among the sizes tried), the white
  // statement lay over the hero's words and its second button. Words in the page's light colour
  // cannot be read on it. Below 800px such a screen gets the flat statement under the words
  // instead. From 800px up, measured at ten widths and twelve heights from 200px to 619px, the
  // statement came no nearer the words than 30px.
  it('lays the statement beside the words on a short screen only when the screen is at least 800px wide', () => {
    const beside = mediaBlocks().filter(
      (b) => /\.hf-sheet \{[^}]*(position:\s*absolute|transform:)/.test(b.body) || /\.hf-ticks \{[^}]*display:\s*none/.test(b.body),
    );
    expect(beside.length).toBeGreaterThanOrEqual(3);
    for (const block of beside) {
      for (const condition of block.conditions) {
        if (condition !== BESIDE_WIDE) expect(condition).toBe(BESIDE_SHORT);
      }
    }
  });

  // Measured at 800x232 (a phone on its side with the browser's bars showing): the hero's words
  // are 284px tall. A fixed height of one screen would let them run out of the hero; a minimum
  // height lets the hero grow instead (it ends at 284px there), so the next block starts under
  // them.
  it('lets the first screen grow when its words need more room than the screen has', () => {
    const shared = mediaBlocks().find((b) => b.conditions.includes(BESIDE_WIDE) && b.conditions.includes(BESIDE_SHORT));
    expect(shared?.body).toMatch(/\.hf-hero \{\s*min-height:\s*100svh;/);
    // No rule sets a fixed height of one screen (the browser-support question is not a rule).
    expect(homeCss).not.toMatch(/[^-(]height:\s*100svh/);
  });

  // Measured in a browser at twelve widths from 1000px to 3440px and ten heights from 620px to
  // 1440px, each size left to settle first: sized by the width of the screen alone, the
  // headline's second line ran under the statement at every measured width from 1680px up when
  // the screen was 620px to 740px tall (30px under at 1920x700, a wide monitor with a short
  // window), and at 1536px and 1600px wide when it was 620px tall. The statement moves up as the
  // screen gets shorter, so the headline has to get smaller with it. With the height in the sum,
  // the statement came no nearer than 40px at any of those sizes.
  it('sizes the wide headline by the height of the screen as well as its width', () => {
    const wide = mediaBlocks().find((b) => b.conditions.join() === BESIDE_WIDE && /\.hf-sheet \{[^}]*transform/.test(b.body));
    const headline = /\.hf-hero h1 \{([^}]*)\}/.exec(wide?.body ?? '')?.[1] ?? '';
    expect(headline).toMatch(/font-size:\s*clamp\(39px, min\(4\.4vw, 9vh\), 72px\);/);
  });

  // The statement's scale divides one length by another with tan(atan2()) and a container unit,
  // which browsers learned later than 3D transforms. A browser without either drops the whole
  // declaration, and the statement then lies flat across the headline. So the tilt is declared
  // twice: first at the smallest scale the formula can give (the statement is never larger than
  // that, so it cannot reach the words), then with the formula.
  it('tilts the statement in a browser that cannot divide one length by another', () => {
    const wide = mediaBlocks().find((b) => b.conditions.join() === BESIDE_WIDE && /\.hf-sheet \{[^}]*transform/.test(b.body));
    const sheet = /\.hf-sheet \{([^}]*)\}/.exec(wide?.body ?? '')?.[1] ?? '';
    const transforms = [...sheet.matchAll(/transform:\s*([^;]+);/g)].map((m) => m[1]);
    expect(transforms).toHaveLength(2);
    expect(transforms[0]).toBe('scale(0.85) rotateX(50deg) rotateZ(-26deg)');
    expect(transforms[1]).toBe('scale(clamp(0.85, tan(atan2(100cqw, 1300px)), 1.15)) rotateX(50deg) rotateZ(-26deg)');
  });

  // The statement is placed beside the words with the small-viewport unit, and what reaches past
  // the edge of the page is cut off with `overflow-x: clip`. A browser that knows neither would
  // drop those declarations one by one and draw the statement over the next block. Asking the
  // browser itself first means such a browser keeps the one-column page at every size.
  it('lays the statement beside the words only in a browser that can place and cut it', () => {
    const gate = '@supports (height: 100svh) and (overflow-x: clip) {';
    const from = homeCss.indexOf(gate);
    expect(from, 'the stylesheet asks the browser first').toBeGreaterThan(-1);
    let depth = 1;
    let to = from + gate.length;
    while (depth > 0 && to < homeCss.length) {
      if (homeCss[to] === '{') depth += 1;
      else if (homeCss[to] === '}') depth -= 1;
      to += 1;
    }
    const outside = homeCss.slice(0, from) + homeCss.slice(to);
    expect(outside).not.toMatch(/\d+svh/);
    expect(outside).not.toMatch(/\.hf-sheet \{[^}]*(position:\s*absolute|transform:)/);
    expect(homeCss.slice(from, to)).toMatch(/\.hf-sheet \{[^}]*position:\s*absolute/);
  });

  // Found by the browser checks (e2e/home/plain.spec.ts), which are the real test of this: on a
  // screen shorter than 620px and narrower than 800px the first button was below the first screen
  // at seventeen of the checked sizes, and with the "Get the app" strip showing the headline was
  // cut off at seven. These pin the rules that fixed it, so a later edit cannot drop one unseen.
  it('puts the buttons straight after the headline on a short one-column screen', () => {
    const SHORT_NARROW = '(max-height: 619.98px) and (max-width: 799.98px)';
    const blocks = mediaBlocks().filter((b) => b.conditions.join() === SHORT_NARROW);
    const body = blocks.map((b) => b.body).join('\n');
    expect(body).toMatch(/\.hf-hero \{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/);
    expect(body).toMatch(/\.hf-ctas \{[^}]*order:\s*1;/);
    expect(body).toMatch(/\.hf-lead \{[^}]*order:\s*2;/);
    expect(body).toMatch(/\.hf-ticks \{[^}]*order:\s*3;/);
    // Every word stays on the page: nothing is hidden to make room.
    expect(body).not.toMatch(/display:\s*none/);
  });

  it('sizes the headline of a short one-column screen by the height that is left', () => {
    const short = mediaBlocks().filter((b) => b.conditions.some((c) => c.startsWith('(max-height: 619.98px)') && c.includes('(max-width: 799.98px)')));
    const sizes = short.flatMap((b) => [...b.body.matchAll(/\.hf-hero h1 \{[^}]*?font-size:\s*([^;]+);/g)].map((m) => m[1]));
    // Once for every browser (with the plain unit), once more where the small-viewport unit is
    // known, for a phone whose browser bars are showing; each below and from 600px wide.
    expect(sizes).toHaveLength(4);
    for (const size of sizes) {
      expect(size).toMatch(/^clamp\(20px, /);
      expect(size).toMatch(/100s?vh - \d+px/);
    }
    expect(sizes.filter((s) => s.includes('svh'))).toHaveLength(2);
  });

  // Measured at 280px wide: the mark, the button and the menu needed 285px on a 256px bar, so the
  // menu button ended 11px past the edge and the page scrolled sideways.
  it('keeps the mark, the button and the menu on the bar under 300px wide', () => {
    const narrow = mediaBlocks().find((b) => b.conditions.join() === '(max-width: 299.98px)');
    expect(narrow?.body).toMatch(/\.hf-header-bar \{\s*gap:\s*4px;/);
    const button = /\.hf-btn-small \{([^}]*)\}/.exec(narrow?.body ?? '')?.[1] ?? '';
    expect(button).toMatch(/padding:\s*0 10px;/);
    // Still at least the smallest size the browser checks allow for text (10.9px).
    expect(Number(/font-size:\s*([\d.]+)px/.exec(button)?.[1])).toBeGreaterThanOrEqual(13);
    // The button keeps its 44px height: this block does not touch it.
    expect(button).not.toMatch(/height/);
  });

  // See Landing.test.tsx, "arrives marked as taking the prerendered page's place". Anchoring is
  // switched off for the marked page only, and nowhere else: it is what keeps a reader's place
  // while fonts arrive, and when an offer strip appears above them.
  it('switches scroll anchoring off only while the page takes the prerendered one\'s place', () => {
    expect(homeCss).toMatch(/\.marketing\.home-film\[data-swap\] \{\s*overflow-anchor:\s*none;\s*\}/);
    expect(homeCss.match(/overflow-anchor/g)).toHaveLength(1);
  });

  it('switches off every transition for a visitor who asked for less motion', () => {
    const reduced = mediaBlocks().find((b) => b.conditions.join() === '(prefers-reduced-motion: reduce)');
    expect(reduced?.body).toMatch(/transition:\s*none;/);
    const quiet = reduced!.body.slice(0, reduced!.body.indexOf('{')).split(',').map((s) => s.trim());
    // The brace before a rule is looked at, not taken: taking it would leave the next rule without
    // one, and every second rule of the file would go unread.
    const moving = [...homeCss.replace(reduced!.body, '').matchAll(/(?<=^|[{}])\s*([^{}@]+?)\s*\{([^{}]*)\}/g)]
      .filter((m) => /\btransition:/.test(m[2]))
      .flatMap((m) => m[1].split(',').map((s) => s.trim()));
    expect(moving.length).toBeGreaterThanOrEqual(10);
    for (const selector of moving) expect(quiet, selector).toContain(selector);
  });
});

/** Every @media block of home.css: its conditions, one per comma, and what is inside it. */
function mediaBlocks(): { conditions: string[]; body: string }[] {
  const blocks: { conditions: string[]; body: string }[] = [];
  const opening = /@media([^{]+)\{/g;
  for (let found = opening.exec(homeCss); found; found = opening.exec(homeCss)) {
    let depth = 1;
    let at = opening.lastIndex;
    while (depth > 0 && at < homeCss.length) {
      if (homeCss[at] === '{') depth += 1;
      else if (homeCss[at] === '}') depth -= 1;
      at += 1;
    }
    blocks.push({
      conditions: found[1].split(',').map((s) => s.replace(/\s+/g, ' ').trim()),
      body: homeCss.slice(opening.lastIndex, at - 1),
    });
    opening.lastIndex = at;
  }
  return blocks;
}
