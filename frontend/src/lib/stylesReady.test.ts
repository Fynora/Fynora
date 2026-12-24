import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STYLES_WAIT_MS, whenStylesAreIn } from './stylesReady';

/** A page whose body ends with a stylesheet link, the way the new home page's file does. */
function pageWith(...links: { loaded: boolean; inHead?: boolean }[]) {
  const doc = document.implementation.createHTMLDocument('t');
  doc.body.innerHTML = '<div id="root"></div>';
  return links.map(({ loaded, inHead }) => {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    // jsdom loads no stylesheet, so `sheet` is set by hand: an object once loaded, null before.
    Object.defineProperty(link, 'sheet', { configurable: true, value: loaded ? {} : null });
    (inHead ? doc.head : doc.body).append(link);
    return { doc, link };
  });
}

describe('whenStylesAreIn', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts at once on a page with no stylesheet link in its body', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('starts at once when the link in the body has loaded', () => {
    const [{ doc }] = pageWith({ loaded: true });
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  // Every other page links its stylesheet from the head, and a browser does not run a script
  // while that one is loading. Waiting on it could only ever delay the app.
  it('does not wait for a link in the head', () => {
    const [{ doc }] = pageWith({ loaded: false, inHead: true });
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('waits for a link in the body that is still loading, then starts once', () => {
    const [{ doc, link }] = pageWith({ loaded: false });
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    expect(start).not.toHaveBeenCalled();
    link.dispatchEvent(new Event('load'));
    expect(start).toHaveBeenCalledTimes(1);
    link.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(STYLES_WAIT_MS * 2);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('starts when the stylesheet fails: an unstyled app is better than none', () => {
    const [{ doc, link }] = pageWith({ loaded: false });
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    link.dispatchEvent(new Event('error'));
    expect(start).toHaveBeenCalledTimes(1);
  });

  // A stylesheet that failed before the script ran reports nothing more. The app still starts.
  it('gives up waiting after a while', () => {
    const [{ doc }] = pageWith({ loaded: false });
    const start = vi.fn();
    whenStylesAreIn(doc, start);
    vi.advanceTimersByTime(STYLES_WAIT_MS - 1);
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('waits for every such link', () => {
    const [first, second] = pageWith({ loaded: false }, { loaded: false });
    second.doc.body.append(first.link);
    const start = vi.fn();
    whenStylesAreIn(second.doc, start);
    first.link.dispatchEvent(new Event('load'));
    expect(start).not.toHaveBeenCalled();
    second.link.dispatchEvent(new Event('load'));
    expect(start).toHaveBeenCalledTimes(1);
  });
});
