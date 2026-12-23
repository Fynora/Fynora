/**
 * The screen sizes the new home page is checked at, width by height.
 *
 * The first block is every size the approved mock-up's own check was ever run at (seventy of
 * them; the list is in the design doc, docs/superpowers/specs/2026-12-22-home-page-statement-film-design.md,
 * under "The size sweep"). The second block sits on edges of the layout rules that those runs
 * missed: the compact layout's width (799 against 800 wide, on a 500 tall screen), a phone on its
 * side that is one column (640x360), and the one-column edge of the other sections at 304 tall.
 * The third block was added with the fixes the first run led to.
 */
import { layoutMode } from '../../frontend/src/pages/landing/home/motion/mode';

const FROM_THE_MOCK_UP = `
  280x653 300x500 320x300 320x480 320x568 320x640 320x720 360x300 360x560 360x640
  360x740 375x553 375x667 375x812 390x664 390x800 393x852 400x300 412x915 430x932
  480x320 500x400 500x560 557x600 558x600 560x440 568x270 568x320 592x360 600x900
  619x500 619x619 620x400 620x619 640x304 653x280 667x331 667x375 700x250 700x560
  740x360 768x1024 800x304 800x500 820x1180 844x340 844x390 900x619 915x412 932x380
  932x430 999x800 1000x582 1000x619 1000x620 1000x800 1024x560 1024x600 1024x768
  1180x820 1200x260 1280x600 1280x640 1280x720 1366x768 1440x860 1536x864 1920x600
  1920x1080 2560x1440
`;

const ON_THE_EDGES = '799x500 640x360 640x303';

/**
 * Either side of each edge in the rules that put the headline and the first button on the first
 * screen of a short page (frontend/src/pages/landing/home/home.css): the narrow header at 300
 * wide, the headline's two sizes at 600 wide, the short one-column page at 800 wide and 620 tall,
 * and the compact page under 360 tall.
 */
const ON_THE_SHORT_SCREEN_EDGES = `
  280x400 299x600 300x600 599x400 600x400 799x619 799x620 800x359 800x360 1000x359 1920x300
`;

export const SIZES: readonly (readonly [number, number])[] = `${FROM_THE_MOCK_UP} ${ON_THE_EDGES} ${ON_THE_SHORT_SCREEN_EDGES}`
  .trim()
  .split(/\s+/)
  .map((size) => {
    const [width, height] = size.split('x').map(Number);
    return [width, height] as const;
  });

/** The layout a size gets, by the page's own rule (the design doc's "Screen sizes"). */
export function layoutOf(width: number, height: number): 'wide' | 'compact' | 'oneColumn' {
  const mode = layoutMode(width, height);
  return mode.compact ? 'compact' : mode.wide ? 'wide' : 'oneColumn';
}
