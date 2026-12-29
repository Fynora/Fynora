import {
  PILL_HEIGHT, PLUS_GAP, PLUS_SIZE, TAB_BAR_CLEARANCE, TAB_LABEL_MAX_SCALE, TAB_MIN_WIDTH,
  barTravel, pillBottomGap, pillCoverHeight, pillFrame, pillHideDuration, pillWidth, tabWidths,
} from './tabBarLayout';

describe('tabBarLayout', () => {
  it('holds the approved sizes', () => {
    expect(PILL_HEIGHT).toBe(60);
    expect(PLUS_SIZE).toBe(56);
    expect(PLUS_GAP).toBe(8);
    expect(TAB_LABEL_MAX_SCALE).toBe(1.3);
    expect(TAB_BAR_CLEARANCE).toBe(12);
  });

  it('sits just above the home indicator, and 12 pt up on a phone without one', () => {
    expect(pillBottomGap(34)).toBe(28);
    expect(pillBottomGap(0)).toBe(12);
    // An inset smaller than 18 would put the pill under 12 pt; the floor holds.
    expect(pillBottomGap(16)).toBe(12);
  });

  it('covers its own height plus its bottom gap', () => {
    expect(pillCoverHeight(34)).toBe(88);
    expect(pillCoverHeight(0)).toBe(72);
  });

  it('is 14 pt from each side on a phone', () => {
    expect(pillFrame(393, 34)).toEqual({ left: 14, width: 365, bottom: 28, height: 60 });
    expect(pillFrame(320, 0)).toEqual({ left: 14, width: 292, bottom: 12, height: 60 });
  });

  it('stops at 480 pt and centres on a wide screen', () => {
    expect(pillFrame(1024, 20)).toEqual({ left: 272, width: 480, bottom: 14, height: 60 });
    // Exactly at the cap: 480 + 2 x 14.
    expect(pillFrame(508, 0)).toEqual({ left: 14, width: 480, bottom: 12, height: 60 });
  });

  it('slides in 200 ms, at once under Reduce Motion', () => {
    expect(pillHideDuration(false)).toBe(200);
    expect(pillHideDuration(true)).toBe(0);
  });

  it('goes down past its own shadow', () => {
    expect(barTravel(34)).toBe(104);
    expect(barTravel(0)).toBe(88);
  });

  it('leaves the pill the bar less "+" and the gap', () => {
    expect(pillWidth(390)).toBe(298);
    expect(pillWidth(320)).toBe(228);
    expect(pillWidth(1024)).toBe(416);
  });
});

describe('tabWidths', () => {
  const LABELS = ['Home', 'Transactions', 'Insights', 'More'];

  it.each([320, 360, 390, 430, 1024])('fills the pill, with every tab at least 44 pt, on a %i pt screen', (screen) => {
    const pill = pillWidth(screen);
    for (const fontScale of [0.8, 1, 1.3, 3]) {
      for (const label of [...LABELS, null]) {
        const { open, closed } = tabWidths(pill, label, fontScale);
        expect((label === null ? 4 * closed : open + 3 * closed)).toBeCloseTo(pill - 12);
        // 0.001: thirds do not add up exactly.
        expect(closed).toBeGreaterThanOrEqual(TAB_MIN_WIDTH - 0.001);
        expect(open).toBeGreaterThanOrEqual(TAB_MIN_WIDTH);
      }
    }
  });

  it('gives a longer name a wider tab', () => {
    expect(tabWidths(298, 'Transactions', 1).open).toBeGreaterThan(tabWidths(298, 'Home', 1).open);
  });

  it('shares the pill equally while no tab is open', () => {
    expect(tabWidths(298, null, 1)).toEqual({ open: 71.5, closed: 71.5, iconWithName: true });
  });

  it('keeps icon and name together on common phones, at the largest text the bar takes', () => {
    for (const label of LABELS) expect(tabWidths(pillWidth(360), label, 1.3).iconWithName).toBe(true);
  });

  it('keeps only the name where the two do not fit', () => {
    expect(tabWidths(pillWidth(320), 'Transactions', 1).iconWithName).toBe(false);
    expect(tabWidths(pillWidth(320), 'Home', 1).iconWithName).toBe(true);
  });
});
