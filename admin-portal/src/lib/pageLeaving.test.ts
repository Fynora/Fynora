import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchForLeaving } from './pageLeaving';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
const NO_ANSWER = new Error('Network Error');

function on(userAgent: string, maxTouchPoints: number, onLine = true) {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints, onLine });
}

describe('watchForLeaving', () => {
  let watch: ReturnType<typeof watchForLeaving>;
  beforeEach(() => {
    vi.useFakeTimers();
    on(MAC, 0);
    watch = watchForLeaving();
  });
  afterEach(() => {
    watch.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('takes a request with no answer as failed when nobody is leaving', () => {
    expect(watch.cutOff(NO_ANSWER)).toBe(false);
  });

  it.each(['beforeunload', 'pagehide'])('takes it as cut off after %s, for up to a minute', (event) => {
    window.dispatchEvent(new Event(event));
    expect(watch.cutOff(NO_ANSWER)).toBe(true);
    vi.advanceTimersByTime(59_999);
    expect(watch.cutOff(NO_ANSWER)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(watch.cutOff(NO_ANSWER)).toBe(false);
  });

  it('starts the minute again when the page is left again', () => {
    window.dispatchEvent(new Event('beforeunload'));
    watch.cutOff(NO_ANSWER);
    vi.advanceTimersByTime(60_000);
    window.dispatchEvent(new Event('beforeunload'));
    expect(watch.cutOff(NO_ANSWER)).toBe(true);
  });

  it('hears nothing once stopped', () => {
    watch.stop();
    window.dispatchEvent(new Event('beforeunload'));
    expect(watch.cutOff(NO_ANSWER)).toBe(false);
  });

  it.each([['an iPhone', IPHONE, 5], ['an iPad, which calls itself a Mac', MAC, 5]])(
    'on %s, where nothing says the page is being left, asks again for six seconds only', (_what, agent, touch) => {
      on(agent, touch);
      expect(watch.cutOff(NO_ANSWER)).toBe(true);
      vi.advanceTimersByTime(5999);
      expect(watch.cutOff(NO_ANSWER)).toBe(true);
      vi.advanceTimersByTime(1);
      expect(watch.cutOff(NO_ANSWER)).toBe(false);
      vi.advanceTimersByTime(3000);
      expect(watch.cutOff(NO_ANSWER)).toBe(false);
    });

  it('believes an iPhone that is offline', () => {
    on(IPHONE, 5, false);
    expect(watch.cutOff(NO_ANSWER)).toBe(false);
  });

  it.each([401, 403, 500])('never sets aside an answer (%i), on any device', (status) => {
    on(IPHONE, 5);
    window.dispatchEvent(new Event('beforeunload'));
    expect(watch.cutOff({ response: { status } })).toBe(false);
  });
});
