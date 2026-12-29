/**
 * Tells a request the browser cut off because the page is being left from one that failed.
 *
 * Both reach the caller the same way: an error with no response. WebKit (Safari) cancels a page's
 * requests as soon as a reload or another address is asked for, while the old page goes on running
 * until the new one answers. Measured in WebKit: `beforeunload`, then the cancelled request a few
 * milliseconds later, then `pagehide` only once the new page has answered. Treating that request as
 * "signed out" sent the old page to /auth, and that navigation replaced the reload.
 *
 * `beforeunload` alone does not mean the page is gone: the address may turn out to be a download, or
 * the person may press Stop. So this answers only "was the page being left while this ran", and a
 * caller that cannot go without an answer has to ask again if the page is still here.
 *
 * Not covered: Safari on iPhone and iPad has no `beforeunload`, so there a cut-off request still
 * looks like any other failure.
 */
export function watchForLeaving(): { cutOff: (error: unknown) => boolean; stop: () => void } {
  let left = false;
  const onLeave = () => { left = true; };
  window.addEventListener('beforeunload', onLeave);
  window.addEventListener('pagehide', onLeave);
  return {
    /** True when the page was being left and the server gave no answer. An answer always counts. */
    cutOff: (error) => left && !(error as { response?: unknown } | null | undefined)?.response,
    stop: () => {
      window.removeEventListener('beforeunload', onLeave);
      window.removeEventListener('pagehide', onLeave);
    },
  };
}
