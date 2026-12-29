import { followScroll, settleTo } from './tabBarScroll';

const step = (over: Partial<Parameters<typeof followScroll>[0]>) =>
  followScroll({ y: 500, lastY: 500, offset: 0, end: 2000, max: 104, ...over });

describe('followScroll', () => {
  it('moves the bar a point for each point scrolled, down and up', () => {
    expect(step({ lastY: 490 })).toEqual({ y: 500, show: false, offset: 10 });
    expect(step({ lastY: 530, offset: 60 })).toEqual({ y: 500, show: false, offset: 30 });
  });

  it('stops at fully shown and fully away', () => {
    expect(step({ lastY: 100 }).offset).toBe(104);
    expect(step({ lastY: 900, offset: 104 }).offset).toBe(0);
  });

  it('is always shown near the top, and follows from the first point past it', () => {
    expect(step({ y: 23.9, lastY: 10 }).show).toBe(true);
    expect(step({ y: 24, lastY: 20 })).toEqual({ y: 24, show: false, offset: 4 });
  });

  it('is always shown at the very end of a page', () => {
    expect(step({ y: 1996, lastY: 1990, offset: 104 }).show).toBe(false);
    expect(step({ y: 1996.1, lastY: 1990, offset: 104 }).show).toBe(true);
  });

  it('does not take the bounce or a pull to refresh for scrolling', () => {
    // Pulled 80 pt past the top, then let go: the page never moved.
    expect(step({ y: -80, lastY: 0 })).toEqual({ y: 0, show: true, offset: 0 });
    expect(step({ y: 0, lastY: 0 })).toEqual({ y: 0, show: true, offset: 0 });
    // 60 pt past the end, then back to it.
    expect(step({ y: 2060, lastY: 2000 })).toEqual({ y: 2000, show: true, offset: 0 });
  });

  it('is shown on a page too short to scroll, or shorter than its screen', () => {
    expect(step({ y: 0, lastY: 0, end: 0, offset: 50 }).show).toBe(true);
    expect(step({ y: 0, lastY: 0, end: -300, offset: 50 })).toMatchObject({ y: 0, show: true });
    expect(step({ y: 15, lastY: 5, end: 20 }).show).toBe(true);
  });
});

it('a bar left part way goes back up to half, and away past it', () => {
  expect(settleTo(51.9, 104)).toBe(0);
  expect(settleTo(52, 104)).toBe(0);
  expect(settleTo(52.1, 104)).toBe(104);
});
