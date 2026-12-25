import { useCallback, useEffect, useRef } from 'react';
import { Linking } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { createLaunchUrlGuard, parseAppLink } from '../lib/appLinks';
import { reportHandledError } from '../lib/monitoring';
import { readPassCode } from '../sealed-pass/passCopy';
import type { RootParamList } from './types';

// See createLaunchUrlGuard: a remount (RootErrorBoundary "Try again") must not replay the launch link.
const isFirstLaunchDelivery = createLaunchUrlGuard();

/** The code in a friend's sealed pass link (/pass?c=CODE), '' for that page without a real code (its
 *  screen then says the pass cannot be opened), and null for any other link. */
export function parsePassDeepLink(url: string): string | null {
  const link = parseAppLink(url);
  return link?.path === '/pass' ? readPassCode(link.params.c) ?? '' : null;
}

/**
 * Opens a friend's sealed pass wherever the person is. Signed out, over the sign-in screens at once: the
 * pass comes before anything is asked of them. Signed in, over More as soon as the app itself is on screen
 * (`ready` is RootNavigator's isAppTabsActive), so half way through sign-up it waits. A real sign-out drops
 * one still waiting.
 */
export function usePassDeepLink(
  navigationRef: NavigationContainerRefWithCurrent<RootParamList>,
  ready: boolean,
  signedIn: boolean,
) {
  const pendingRef = useRef<string | null>(null);
  const stateRef = useRef({ ready, signedIn });

  const tryConsume = useCallback(() => {
    const passCode = pendingRef.current;
    const state = stateRef.current;
    if (passCode === null || (state.signedIn && !state.ready)) return;
    if (!navigationRef.current || !navigationRef.isReady()) return;
    pendingRef.current = null;
    // initial: false keeps More's menu underneath: see useAppPathDeepLink.
    if (state.signedIn) navigationRef.navigate('More', { screen: 'Pass', params: { passCode }, initial: false });
    else navigationRef.navigate('Pass', { passCode });
  }, [navigationRef]);

  useEffect(() => {
    function handleUrl(url: string) {
      const passCode = parsePassDeepLink(url);
      if (passCode === null) return;
      pendingRef.current = passCode;
      tryConsume();
    }
    let cancelled = false;
    void Linking.getInitialURL()
      .then((url) => { if (!cancelled && url && isFirstLaunchDelivery(url)) handleUrl(url); })
      .catch((error: unknown) => reportHandledError(error, 'pass-deep-link:initial-url'));
    const subscription = Linking.addEventListener('url', (event) => handleUrl(event.url));
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [tryConsume]);

  useEffect(() => {
    if (stateRef.current.signedIn && !signedIn) pendingRef.current = null;
    stateRef.current = { ready, signedIn };
    tryConsume();
  }, [ready, signedIn, tryConsume]);

  // Wired to NavigationContainer's onReady: isReady() can still be false when the effect first runs.
  return { onNavigationReady: tryConsume };
}
