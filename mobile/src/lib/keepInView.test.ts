import { scrollToReveal } from './keepInView';

describe('scrollToReveal', () => {
  it('scrolls just far enough to clear the button', () => {
    expect(scrollToReveal({ buttonBottom: 570, fieldTop: 220, viewHeight: 455, current: 0 })).toBe(115);
  });

  it('gives the same answer part way through a scroll', () => {
    expect(scrollToReveal({ buttonBottom: 570, fieldTop: 220, viewHeight: 455, current: 60 })).toBe(115);
  });

  it('stays put when the button is already in sight, or exactly at the edge', () => {
    expect(scrollToReveal({ buttonBottom: 400, fieldTop: 220, viewHeight: 455, current: 0 })).toBe(0);
    expect(scrollToReveal({ buttonBottom: 455, fieldTop: 220, viewHeight: 455, current: 0 })).toBe(0);
  });

  it('never pushes the field off the top, on a small phone or with large text', () => {
    expect(scrollToReveal({ buttonBottom: 900, fieldTop: 220, viewHeight: 300, current: 0 })).toBe(220);
  });

  it('does not scroll back when already further down', () => {
    expect(scrollToReveal({ buttonBottom: 570, fieldTop: 220, viewHeight: 455, current: 300 })).toBe(300);
  });
});
