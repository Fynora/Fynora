/**
 * Which layout the home page is in at a given size.
 *
 * - wide: at least 1000px wide and at least 620px tall. The statement lies beside the words.
 * - compact: shorter than 620px and at least 800px wide. The same, on a short screen.
 * - one column: everything else.
 *
 * The other sections of the page have their own rule (`sectionsOneColumn`), and `short` is any
 * screen under 620px tall.
 */
export interface LayoutMode {
  wide: boolean;
  compact: boolean;
  oneColumn: boolean;
  sectionsOneColumn: boolean;
  short: boolean;
}

/**
 * The same rule as `layoutMode`, as media queries.
 *
 * The limits are written in range syntax so that a size with a fraction (a zoomed browser, many
 * Android phones) falls on the same side here as in `layoutMode`: `(height < 620px)` has no gap
 * before 620, where `(max-height: 619.98px)` has one. Every browser at or above the page's
 * browser floor reads this syntax. By the CSS standard, one that does not treats each query as
 * never matching: it answers "no" to all five, and the stylesheet, which uses `wide` and `compact`
 * word for word, draws it the one-column page. (That is the standard's rule; it was not tried in
 * such a browser.)
 *
 * The movement reads the layout by asking the browser these questions with `matchMedia`, never
 * from the width and height, so it cannot disagree with what the stylesheet drew.
 */
export const QUERIES = {
  wide: '(width >= 1000px) and (height >= 620px)',
  compact: '(height < 620px) and (width >= 800px)',
  oneColumn: '(width < 800px), (width < 1000px) and (height >= 620px)',
  sectionsOneColumn: '(width < 620px), (width < 1000px) and (height >= 620px), (height < 304px)',
  short: '(height < 620px)',
} as const satisfies Record<keyof LayoutMode, string>;

export function layoutMode(width: number, height: number): LayoutMode {
  const short = height < 620;
  const compact = short && width >= 800;
  const oneColumn = !compact && width < 1000;
  return {
    wide: !compact && !oneColumn,
    compact,
    oneColumn,
    sectionsOneColumn: width < 620 || (width < 1000 && height >= 620) || height < 304,
    short,
  };
}
