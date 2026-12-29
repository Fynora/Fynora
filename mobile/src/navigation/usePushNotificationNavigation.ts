import { useCallback, useEffect, useRef } from 'react';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { reportHandledError } from '../lib/monitoring';
import { defaultMessaging, type PushMessaging, type RemoteMessage } from '../lib/pushRegistration';
import { peopleApi } from '../api/endpoints';
import { onSystemNotificationPress, type PressData } from '../lib/systemNotification';
import type { RootParamList } from './types';

/**
 * Phase 5 (Low-Priority Polish). A tapped push notification currently opens the app to wherever
 * it happens to land (whatever screen was last on screen, or the default Home tab on a cold
 * start) -- the notification's own content is never acted on. This routes the tap to the screen
 * it's actually about, by the same `type` FirebaseFcmMessageSender now attaches as FCM data (see
 * that class's own doc comment).
 *
 * <h2>Only routes by type, never to a specific entity</h2>
 *
 * The `Notification` domain entity carries no target/reference-entity id column at all (confirmed
 * by reading it directly, not assumed) -- there is nothing here to deep-link a
 * IMPORT_STATEMENT_READY tap to the one statement it's about, only to the Import tab, whose list of
 * statements waiting for review holds it. That is the ceiling of what this can do without a backend schema change; routing by
 * type is still a real improvement over today's "wherever the app happens to be."
 *
 * <h2>Two distinct signals, not one</h2>
 *
 * `onNotificationOpenedApp` fires when a BACKGROUNDED (not killed) app is brought forward by a
 * notification tap -- the JS engine and this listener are already alive. `getInitialNotification`
 * answers a different question: did THIS cold launch happen because of a notification tap, for an
 * app that was fully killed? Both are needed; relying on only one silently drops the other launch
 * path -- FCM's own documented behavior, not a workaround.
 *
 * <h2>Gating borrows from both useEmailChangeDeepLink and useReferralDeepLink</h2>
 *
 * A tapped push should survive the same kind of transient `ready` dip useEmailChangeDeepLink
 * already accounts for (e.g. the tap lands mid a phone re-verification challenge) -- so `ready`
 * gates consumption (in tryConsume) the same way, and clearing on a real sign-out (`signedIn`
 * true -> false) is copied verbatim from that hook's own D6 fix.
 *
 * But UNLIKE useEmailChangeDeepLink, `handleMessage` also borrows useReferralDeepLink's "don't
 * stash while inactive" rule, gated on `signedIn` specifically (not `ready`, which a still-signed-
 * in user legitimately dips through): a system notification tapped while genuinely signed out --
 * most plausibly one that was delivered and sat in the tray before sign-out, since sign-out
 * revokes this device's token but cannot retract an already-shown notification -- is dropped
 * outright rather than stashed. Every one of this hook's destinations (Settings, Statements, Import, Subscription, Insights,
 * and a People reminder's person, looked up by the signed-in user's own token) is
 * generic, backend-scoped-to-whoever's-signed-in screens with no equivalent of the email link's
 * own findByIdAndUserId rejection, so nothing else would stop a stale tap from opening the wrong
 * screen for whoever signs in next on the device -- unlike the confirmed-harmless replay
 * useEmailChangeDeepLink's own doc comment describes for its case.
 */
export interface PushNotificationNavigationDeps {
  messaging?: PushMessaging;
  /** Taps on a push the app showed again while it was open (systemNotification.ts). */
  onSystemPress?: (listener: (data: PressData) => void) => () => void;
  /** Which person a reminder is about, from its ref (peopleApi.pushTarget). */
  pushTarget?: (ref: string) => Promise<string | null>;
}

/** The destinations a notification `type` can resolve to -- kept as literals (not
 *  `keyof MoreStackParamList`) so `navigationRef.navigate('More', { screen: ... })` below stays
 *  inside NavigatorScreenParams' discriminated union instead of a widened, unnavigable one.
 *  'Import' is the Import tab itself, whose unfinished-imports list is where a statement waiting to
 *  be confirmed is reopened. */
type PushRoute = 'Settings' | 'Statements' | 'Import' | 'Subscription' | 'Referrals' | 'Insights' | 'Person';

/** A tap waiting to be acted on: where it goes, and a reminder's ref when it has one. */
interface PendingTap {
  route: PushRoute;
  ref?: string;
  /** The push is about an upload that never became a statement, so the closed list of those has to open. */
  uploads?: true;
}

const ABOUT_AN_UPLOAD = new Set([
  'IMPORT_STATEMENT_HELD', 'IMPORT_STATEMENT_REJECTED', 'IMPORT_STATEMENT_PASSWORD_NEEDED', 'IMPORT_STATEMENT_PASSWORD_REMINDER',
  'IMPORT_STATEMENT_PASSWORD_RESUMED', 'IMPORT_STATEMENT_CLOSED_NO_PASSWORD',
]);

const TYPE_ROUTE: Record<string, PushRoute> = {
  PASSWORD_CHANGED: 'Settings',
  // "Your account was just signed in to": Settings is where the password and the device list are.
  // A build from before this has no entry and opens the app without routing.
  NEW_SIGN_IN: 'Settings',
  // "Sign-in codes are paused" after too many wrong codes: same place, for the same reason.
  SIGN_IN_CODE_PAUSED: 'Settings',
  // "Your statement is ready to review": the review opens from the Import tab's list of statements
  // waiting to be confirmed. Statements deliberately leaves such a statement out of its recent
  // imports (listedRecentImports drops a COMPLETED job until its review expires), so a customer sent
  // there on 2026-11-09 found nothing to review.
  IMPORT_STATEMENT_READY: 'Import',
  IMPORT_STATEMENT_HELD: 'Statements',
  IMPORT_STATEMENT_RESOLVED: 'Statements',
  IMPORT_STATEMENT_REJECTED: 'Statements',
  // A locked statement held for review: its password is added on the Statements screen. A build
  // from before these opens the app without routing (and has no password field to add it with).
  IMPORT_STATEMENT_PASSWORD_NEEDED: 'Statements',
  IMPORT_STATEMENT_PASSWORD_REMINDER: 'Statements',
  IMPORT_STATEMENT_PASSWORD_RESUMED: 'Statements',
  IMPORT_STATEMENT_CLOSED_NO_PASSWORD: 'Statements',
  // The confirm step lives on the Import tab's unfinished-imports list, not on Statements.
  IMPORT_STATEMENT_CONFIRM_REMINDER: 'Import',
  // Statement refresh, step 5: the banner that updates them is on the Statements screen.
  STATEMENT_REFRESH_AVAILABLE: 'Statements',
  // A statement correction support applied for the user: their corrected transactions are there.
  STATEMENT_CORRECTED_BY_SUPPORT: 'Statements',
  // Gate 2b: the month-start nudge asks for a statement, so it opens the import screen. A 1.0.0 build
  // has no entry for these and opens the app without routing, which the spec accepts.
  STATEMENT_MONTH_START_FIRST: 'Import',
  STATEMENT_MONTH_START_NEXT: 'Import',
  // "You have Fynora Plus": an admin's gift. The Subscription screen says it is free and until when.
  // A build from before this opens the app without routing; the gift works either way.
  PLUS_GIFT_GRANTED: 'Subscription',
  // Sealed pass (V387): the sender's "used" count and earned days are on Refer and earn; the
  // receiver's free Plus is on Subscription. A build from before these opens the app without routing.
  SEALED_PASS_USED: 'Referrals',
  SEALED_PASS_PLUS_STARTED: 'Subscription',
  // People Part 17: the after-upload push; Insights shows the "What came in" card.
  PEOPLE_UPLOAD_NEWS: 'Insights',
  // People Part 17 PR 2: reminders open the person they are about, asked for by the push's ref; the
  // People list when that cannot be found. A build from before this opens the app without routing.
  PEOPLE_DUE_PASSED: 'Person',
  PEOPLE_REPAY_DUE_PASSED: 'Person',
  PEOPLE_OWED_A_WHILE: 'Person',
  PEOPLE_REIMBURSEMENT_WAITING: 'Person',
};

function tapFor(data: { type?: unknown; ref?: unknown } | undefined): PendingTap | null {
  const route = routeForType(data?.type);
  if (!route) return null;
  if (ABOUT_AN_UPLOAD.has(data?.type as string)) return { route, uploads: true };
  const ref = data?.ref;
  return typeof ref === 'string' && ref.length > 0 ? { route, ref } : { route };
}

function routeForType(type: unknown): PushRoute | null {
  if (typeof type !== 'string') return null;
  return TYPE_ROUTE[type] ?? null;
}

export function usePushNotificationNavigation(
  navigationRef: NavigationContainerRefWithCurrent<RootParamList>,
  ready: boolean,
  signedIn: boolean,
  deps: PushNotificationNavigationDeps = {},
) {
  const pendingRef = useRef<PendingTap | null>(null);
  const pushTargetRef = useRef(deps.pushTarget ?? peopleApi.pushTarget);
  const readyRef = useRef(ready);
  const signedInRef = useRef(signedIn);
  const wasSignedInRef = useRef(signedIn);

  // Untracked, like every destination here: a reminder tap enters from outside the app (person or People list).
  const openPerson = useCallback((ref: string | undefined) => {
    const openList = () => navigationRef.navigate('More', { screen: 'People', initial: false });
    if (!ref) {
      openList();
      return;
    }
    void pushTargetRef.current(ref)
      .then((personKey) => {
        // Signed out while the server answered: the person page is not this device's to open now.
        if (!signedInRef.current) return;
        if (personKey) navigationRef.navigate('More', { screen: 'Person', params: { personKey }, initial: false });
        else openList();
      })
      .catch((error: unknown) => {
        if (!signedInRef.current) return;
        reportHandledError(error, 'push-navigation:people-push-target');
        openList();
      });
  }, [navigationRef]);

  const tryConsume = useCallback(() => {
    if (!readyRef.current) return;
    if (!navigationRef.current || !navigationRef.isReady()) return;
    const tap = pendingRef.current;
    if (!tap) return;
    pendingRef.current = null;
    const route = tap.route;
    if (route === 'Person') {
      openPerson(tap.ref);
      return;
    }
    // A literal on each branch, not `{ screen: route }` -- see PushRoute's own doc comment.
    // Not reported to navigation analytics: a notification tap enters from outside the app, so no entry point fits.
    if (route === 'Settings') navigationRef.navigate('More', { screen: 'Settings', initial: false });
    else if (route === 'Subscription') navigationRef.navigate('More', { screen: 'Subscription', initial: false });
    else if (route === 'Referrals') navigationRef.navigate('More', { screen: 'Referrals', initial: false });
    else if (route === 'Import') navigationRef.navigate('Import');
    else if (route === 'Insights') navigationRef.navigate('Insights');
    else if (tap.uploads) navigationRef.navigate('More', { screen: 'Statements', params: { openUploads: Date.now() }, initial: false });
    else navigationRef.navigate('More', { screen: 'Statements', initial: false });
  }, [navigationRef, openPerson]);

  useEffect(() => {
    function handleMessage(message: RemoteMessage) {
      handleTap(tapFor(message.data));
    }

    function handleTap(tap: PendingTap | null) {
      if (!tap) return;
      // Bug fix: this used to stash unconditionally, relying only on the sign-out effect below to
      // clear a stale route. That effect only fires on a TRUE -> false transition, so a tap on an
      // already-delivered system notification, opened while ALREADY fully signed out (the
      // notification sat in the tray since before sign-out; revoking this device's token on
      // sign-out doesn't retract it), would sit in pendingRef with no transition to clear it --
      // and replay for whoever signs in NEXT on this device, not the identity the push was for.
      // Gated on `signedIn`, not `readyRef` (checked at consume time in tryConsume): a transient
      // ready dip for a still-signed-in user must still stash and later replay, same as
      // useEmailChangeDeepLink's own ready/signedIn distinction this hook otherwise mirrors.
      if (!signedInRef.current) return;
      pendingRef.current = tap;
      tryConsume();
    }

    let unsubscribeOpened = () => {};
    // With the app open a push is shown again from inside the app (AuthContext); a tap on that copy
    // carries the same type (and ref) and goes through the same gate.
    const unsubscribeSystem = (deps.onSystemPress ?? onSystemNotificationPress)((data) => handleTap(tapFor(data)));
    try {
      const messaging = deps.messaging ?? defaultMessaging();
      unsubscribeOpened = messaging.onNotificationOpenedApp(handleMessage);
      void messaging.getInitialNotification()
        .then((message) => { if (message) handleMessage(message); })
        .catch((error: unknown) => reportHandledError(error, 'push-navigation:initial-notification'));
    } catch {
      // Same "push is an enhancement, not a requirement" posture as pushRegistration.ts's own
      // functions -- a broken/absent native messaging module must never break navigation.
    }
    return () => {
      unsubscribeOpened();
      unsubscribeSystem();
    };
    // deps.messaging is intentionally not a dependency: production callers pass no override at
    // all (a fresh {} every render would otherwise resubscribe the native listener every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tryConsume]);

  useEffect(() => {
    readyRef.current = ready;
    signedInRef.current = signedIn;
    // Mirrors useEmailChangeDeepLink's own D6 fix verbatim -- see that hook's doc comment for the
    // failure this guards: only a genuine sign-out (signedIn true -> false) should drop a still-
    // pending route, never a transient ready dip for a user who never signed out.
    if (wasSignedInRef.current && !signedIn) {
      pendingRef.current = null;
    }
    wasSignedInRef.current = signedIn;
    tryConsume();
  }, [ready, signedIn, tryConsume]);

  return { onNavigationReady: tryConsume };
}
