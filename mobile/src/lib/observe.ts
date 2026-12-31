import { useEffect } from 'react';
import { Observe, useObserve } from 'expo-observe';
import { useLaunchCovering } from '../components/AppModal';
import { reportHandledEvent } from './monitoring';

/**
 * Expo Observe: startup and per-screen performance timings, plus JavaScript errors and native
 * crashes, sent to Expo (https://docs.expo.dev/eas/observe/introduction/).
 *
 * Runs alongside Sentry (lib/monitoring.ts), not in place of it. Sentry stays the scrubbed error
 * pipeline; Observe adds the timings Sentry is deliberately not collecting (tracesSampleRate: 0).
 *
 * **Switched off.** Nothing is collected or sent until Expo answers our processor questions and
 * counsel reviews the notice (docs/engineering/observability.md §18). Three switches hold it off:
 *
 * 1. `consent: 'not-granted'` on the config plugin in app.config.ts. The native side collects
 *    nothing from the first launch, including errors thrown before `configureObserve` runs.
 * 2. `dispatchingEnabled: false` below. Anything recorded anyway is marked sent without leaving the
 *    device.
 * 3. `ignoredEvents` below drops JavaScript errors and native crashes. Observe cannot scrub error
 *    text, so error reports stay with Sentry even once the timings are switched back on.
 *
 * Switching the timings on later takes a new build with switches 1 and 2 reversed, and the
 * activation checklist in observability.md §18 complete. The "Observe data ingestion" switch in the
 * Expo organisation settings is a fourth, server-side hold.
 */

/** Event names never sent to Observe: error and crash reports, whose text it cannot scrub. */
export const OBSERVE_IGNORED_EVENTS = ['js.exception', 'native.exception'] as const;

/**
 * Route-parameter keys removed from every navigation metric before it leaves the device.
 *
 * The React Navigation integration attaches the focused screen's params to each timing as
 * `routeParams`. This app's params carry a password (Import's re-import), reset and suspension
 * tokens, an email address and phone number (Register), a sign-in identifier, the ledger's free-text
 * search keyword, and statement files. None of it is needed: the dashboard groups timings by route
 * name, which the library builds from screen names only.
 *
 * The library only supports a deny-list, so this lists every top-level key of every param list in
 * navigation/types.ts. observe.test.ts parses those types and fails when a key is missing here, so
 * a new param cannot start leaving the device unnoticed.
 *
 * The last group is React Navigation's own keys for navigating into a nested navigator
 * (`navigate('More', { screen, params })`), whose `params` would otherwise carry the inner
 * screen's values.
 */
export const OBSERVE_FILTERED_PARAMS: readonly string[] = [
  // AuthStackParamList
  'message',
  'identifier',
  'email',
  'phoneNumber',
  'referralCode',
  'passCode',
  'token',
  // MoreStackParamList
  'start',
  'end',
  'month',
  'personKey',
  'eventId',
  'linkId',
  'sessionId',
  'ticketId',
  'ask',
  'openUploads',
  'accountId',
  // OverTabsParamList
  'place',
  // AppTabParamList
  'openAddTransaction',
  'nonce',
  'filters',
  'everything',
  'resume',
  'reimport',
  'sharedFile',
  'sharedFileError',
  // Query keys of finora:// links (lib/appLinks.ts). React Navigation's own `linking` turns a
  // link's query into route params when its path names a screen; `token` and `sessionId` are above.
  'ref',
  'c',
  // React Navigation's nested-navigation keys
  'screen',
  'params',
  'initial',
  'merge',
  'pop',
  'path',
  'state',
];

/**
 * One call, at module scope in App.tsx, before any screen mounts. The library throws if the
 * navigation integration is switched after mount, and each `configure` call replaces the whole
 * configuration, so every option belongs in this one place.
 */
export function configureObserve(): void {
  Observe.configure({
    dispatchingEnabled: false,
    ignoredEvents: [...OBSERVE_IGNORED_EVENTS],
    integrations: {
      'react-navigation': { filteredParams: [...OBSERVE_FILTERED_PARAMS] },
    },
  });
}

/**
 * Marks the calling screen interactive once `ready` is true, for the per-screen and app-wide
 * time-to-interactive metrics. Call it inside a screen component (the hook reads the screen's
 * route), with `ready` meaning the screen shows its real content rather than a loading state.
 *
 * Also waits for the cold-start launch animation to finish, since it covers the app until then and
 * nothing under it can be used. Repeated calls are safe: the library records only the first per
 * navigation.
 */
export function useMarkInteractive(ready: boolean): void {
  const { markInteractive } = useObserve();
  const launching = useLaunchCovering();
  useEffect(() => {
    if (!ready || launching) return;
    // Typed as returning nothing, but the React Navigation integration's version is async and
    // awaits a native write, so a failure would surface as an unhandled rejection. A lost timing
    // is not worth more than one note per launch.
    Promise.resolve(markInteractive()).catch(reportMarkFailureOnce);
  }, [ready, launching, markInteractive]);
}

let markFailureReported = false;
function reportMarkFailureOnce(): void {
  if (markFailureReported) return;
  markFailureReported = true;
  reportHandledEvent('Expo Observe could not record time to interactive', 'observe-mark-interactive');
}

/**
 * The same, for a component that is not inside a navigator screen (OnboardingNavigator renders its
 * steps directly under the NavigationContainer). `useObserve()` would throw there, since React
 * Navigation's useRoute does outside a screen, so this records the app-wide time to interactive
 * only, with no route attached.
 */
export function useMarkAppInteractive(ready: boolean): void {
  const launching = useLaunchCovering();
  useEffect(() => {
    if (ready && !launching) Observe.markInteractive();
  }, [ready, launching]);
}
