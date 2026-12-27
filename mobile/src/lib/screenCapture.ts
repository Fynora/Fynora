import { useEffect, useId } from 'react';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';

/**
 * false blocks screenshots and screen recording on the screens that show balances and statements
 * (SEC-17, docs/quality/bug-reports/2026-08-19-security-review-findings.md). It was true for a while
 * so the product could be filmed (demos, bug reports); the live release needs it false. Set it to
 * true only to film a build, and set it back before release -- see
 * docs/engineering/mobile/android-release-checklist.md.
 */
export const ALLOW_SCREEN_CAPTURE = false;

const doNothing = () => {};

export function chooseScreenCaptureGuard(allowCapture: boolean, protect: () => void): () => void {
  return allowCapture ? doNothing : protect;
}

/**
 * Blocks capture while the calling screen is mounted.
 *
 * Not expo-screen-capture's own hook, for two reasons. It gives every caller the same key unless told
 * otherwise, so closing any one screen switched blocking off for the protected screens still open.
 * And it does not catch the unblock call, which rejects when Android has already destroyed the
 * activity (Sentry FYNORA-MOBILE-13).
 */
function useCaptureBlock(): void {
  const key = useId();
  useEffect(() => {
    preventScreenCaptureAsync(key).catch((error) => {
      console.error(`Failed to prevent screen capture: ${error}`);
    });
    return () => {
      // Nothing to do if this fails: with no activity left, there is no window to unblock.
      allowScreenCaptureAsync(key).catch(() => {});
    };
  }, [key]);
}

/** Every screen that blocks capture calls this instead of using expo-screen-capture directly, so
 *  ALLOW_SCREEN_CAPTURE is the one switch for all of them. */
export const usePreventScreenCapture = chooseScreenCaptureGuard(ALLOW_SCREEN_CAPTURE, useCaptureBlock);
