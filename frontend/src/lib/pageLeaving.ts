/**
 * Tells a request the browser cut off because the page is being left from one that failed.
 *
 * Both reach the caller the same way: an error with no response. WebKit (Safari) cancels a page's
 * requests as soon as a reload or another address is asked for, and refuses new ones, while the old
 * page goes on running until the new one answers. Measured: `beforeunload`, the cancelled request a
 * few milliseconds later, then `pagehide` only once the new page has answered. Taking that request
 * as "signed out" moved the old page to the sign-in page, and the reload could end up there.
 *
 * Neither event means the page is gone: the address may turn out to be a download, or the person may
 * press Stop. So a cut-off request is one to ask again, for a while, if the page is still here.
 *
 * iPhone and iPad have no `beforeunload` (seen in the iOS 27 simulator, 2026-12-29), so nothing says
 * the page is being left until too late. There a request with no answer may always be a cut-off one,
 * unless the device is offline, and is worth asking again for a few seconds only.
 *
 * The same file is in both web apps (frontend and admin-portal). Keep the two alike.
 */

/** How long to wait before asking again. */
export const ASK_AGAIN_AFTER_MS = 3000;
/** For a page known to be left. A slow new page can take this long; the old one can do nothing until then. */
const LEAVING_FOR_MS = 60_000;
/** For an iPhone or iPad, where it is only a possibility: someone may be looking at a blank page. */
const PERHAPS_LEAVING_FOR_MS = 6000;

function isAppleTouch(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac; no Mac has a touch screen.
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function watchForLeaving() {
  let left = false;
  const onLeave = () => { left = true; };
  window.addEventListener('beforeunload', onLeave);
  window.addEventListener('pagehide', onLeave);
  let askUntil: number | null = null;
  return {
    /** True when the request got no answer because the page is, or may be, being left. An answer from
     *  the server always counts. Turns false once it has been so for too long. */
    cutOff(error: unknown): boolean {
      if ((error as { response?: unknown } | null | undefined)?.response) return false;
      if (left) {
        left = false;
        askUntil = Date.now() + LEAVING_FOR_MS;
      } else if (askUntil === null && navigator.onLine && isAppleTouch()) {
        askUntil = Date.now() + PERHAPS_LEAVING_FOR_MS;
      }
      return askUntil !== null && Date.now() < askUntil;
    },
    stop() {
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', onLeave);
    },
  };
}
