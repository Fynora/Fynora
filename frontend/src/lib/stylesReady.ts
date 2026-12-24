/** How long the app waits for a stylesheet that reports nothing, in ms. */
export const STYLES_WAIT_MS = 10_000;

/**
 * Calls `start` once every stylesheet linked from the page's body is in.
 *
 * Only the new home page's file has such a link: it carries the rules it can use before any
 * script, and links the full stylesheet at its end so the first paint does not wait for it
 * (scripts/firstPaintCss.mjs). Chromium does not run the page's script while that link loads.
 * WebKit does (seen in e2e/home/first-paint.spec.ts): there the app could draw the film's states,
 * and anything of its own, before the rules for them had arrived. So the app waits here.
 *
 * A link in the head is never waited for. No browser runs a script while one is loading, so on
 * every other page this starts the app at once, as before.
 *
 * A stylesheet that fails starts the app too, and so does one that reports nothing for
 * {@link STYLES_WAIT_MS}: one that failed before this ran has no event left to send.
 */
export function whenStylesAreIn(doc: Document, start: () => void): void {
  const loading = [...doc.querySelectorAll<HTMLLinkElement>('body link[rel="stylesheet"]')].filter((link) => !link.sheet);
  if (loading.length === 0) {
    start();
    return;
  }
  let left = loading.length;
  let started = false;
  const begin = () => {
    if (started) return;
    started = true;
    clearTimeout(timer);
    start();
  };
  const timer = setTimeout(begin, STYLES_WAIT_MS);
  for (const link of loading) {
    const settle = () => {
      left -= 1;
      if (left === 0) begin();
    };
    link.addEventListener('load', settle, { once: true });
    link.addEventListener('error', settle, { once: true });
  }
}
