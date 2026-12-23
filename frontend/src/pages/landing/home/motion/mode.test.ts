import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { QUERIES, layoutMode } from './mode';

const css = readFileSync('src/pages/landing/home/home.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Reads the small part of media query syntax that QUERIES is written in: a list separated by
 * commas, each entry terms joined by "and", each term a width or a height against a limit in px.
 * Anything else throws, so a query this cannot read fails its test instead of passing unread.
 */
function matches(query: string, width: number, height: number): boolean {
  return query.split(', ').some((entry) =>
    entry.split(' and ').every((term) => {
      const read = /^\((width|height) (<|>=) (\d+)px\)$/.exec(term);
      if (!read) throw new Error(`cannot read "${term}" in "${query}"`);
      const size = read[1] === 'width' ? width : height;
      return read[2] === '<' ? size < Number(read[3]) : size >= Number(read[3]);
    }),
  );
}

describe('layoutMode', () => {
  it.each([
    [1000, 620, 'wide'], [999, 800, 'oneColumn'], [1000, 619, 'compact'], [799, 500, 'oneColumn'],
    [800, 500, 'compact'], [640, 360, 'oneColumn'], [667, 375, 'oneColumn'], [390, 800, 'oneColumn'],
    [844, 390, 'compact'], [1920, 600, 'compact'], [320, 300, 'oneColumn'], [400, 300, 'oneColumn'],
    // A size with a fraction, as a zoomed browser or an Android phone reports it.
    [1000, 619.99, 'compact'], [999.99, 900, 'oneColumn'], [799.99, 500, 'oneColumn'],
  ] as const)('%dx%d is %s', (w, h, name) => {
    const m = layoutMode(w, h);
    expect((['wide', 'compact', 'oneColumn'] as const).filter((k) => m[k])).toEqual([name]);
  });

  it.each([[619, 500, true], [620, 400, false], [999, 620, true], [999, 619, false], [640, 303, true], [640, 304, false], [1000, 800, false]] as const)(
    'other sections one column at %dx%d: %s',
    (w, h, expected) => {
      expect(layoutMode(w, h).sectionsOneColumn).toBe(expected);
    },
  );

  it.each([[1440, 619, true], [1440, 620, false], [390, 300, true], [390, 844, false]] as const)('short at %dx%d: %s', (w, h, expected) => {
    expect(layoutMode(w, h).short).toBe(expected);
  });

  it('is always exactly one of wide, compact and one column', () => {
    for (let w = 200; w <= 2000; w += 37) {
      for (let h = 150; h <= 1400; h += 29) {
        const m = layoutMode(w, h);
        expect([m.wide, m.compact, m.oneColumn].filter(Boolean), `${w}x${h}`).toHaveLength(1);
      }
    }
  });
});

describe('QUERIES', () => {
  // The same rule twice, once as a sum and once as a media query: at every size they must give
  // the same answer, on either side of each limit and at sizes with a fraction.
  it('says in media query syntax what layoutMode says in numbers', () => {
    const widths = [200, 280, 619, 619.99, 620, 620.5, 799, 799.99, 800, 999, 999.99, 1000, 1000.01, 1440, 2560];
    const heights = [150, 303, 303.99, 304, 359, 360, 619, 619.99, 620, 620.01, 800, 1400];
    for (const w of widths) {
      for (const h of heights) {
        const m = layoutMode(w, h);
        for (const key of Object.keys(QUERIES) as (keyof typeof QUERIES)[]) {
          expect(matches(QUERIES[key], w, h), `${key} at ${w}x${h}`).toBe(m[key]);
        }
      }
    }
  });

  it('has a query for each part of the layout, and no other', () => {
    expect(Object.keys(QUERIES).sort()).toEqual(Object.keys(layoutMode(1, 1)).sort());
  });

  // The stylesheet is written smallest screen first, so it has rules for wide, compact and short
  // and none for "one column": that is what is left. The three it has rules for it names in these
  // words, so the movement, which asks the browser the same question with `matchMedia`, cannot
  // disagree with what is drawn.
  it('is used word for word by the stylesheet, for the layouts the stylesheet has rules for', () => {
    expect(css).toContain(`@media ${QUERIES.wide} {`);
    expect(css).toContain(`@media ${QUERIES.compact} {`);
    expect(css).toContain(QUERIES.short);
    // Wide and compact together, for what the two share.
    expect(css).toMatch(new RegExp(`@media ${escape(QUERIES.wide)},\\s*${escape(QUERIES.compact)} \\{`));
  });

  it('leaves the stylesheet no other way of saying wide or compact', () => {
    expect(css).not.toContain('(min-width: 1000px) and (min-height: 620px)');
    expect(css).not.toContain('(max-height: 619.98px) and (min-width: 800px)');
    expect(css).not.toContain('(max-height: 359.98px) and (min-width: 800px)');
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
