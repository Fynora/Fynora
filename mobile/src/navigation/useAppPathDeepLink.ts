import { useCallback, useEffect, useRef } from 'react';
import { Linking } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { createLaunchUrlGuard, parseAppLink, pathIsUnder } from '../lib/appLinks';
import { reportHandledError } from '../lib/monitoring';
import type { RootParamList } from './types';

// See createLaunchUrlGuard: a remount (RootErrorBoundary "Try again") must not replay the launch link.
const isFirstLaunchDelivery = createLaunchUrlGuard();

/** A screen in the More stack that needs nothing but its name to open. */
export type AppPathRoute = 'Settings' | 'SettingsGeneral' | 'Statements' | 'SupportTickets';

/** Where a link lands: a plain More-stack screen, the Import tab, one support ticket by id, or the
 *  quick-note typing screen, which sits over the tabs. */
export type AppPathTarget =
  | { screen: AppPathRoute }
  | { screen: 'Import' }
  | { screen: 'QuickNote' }
  | { screen: 'SupportTicketDetail'; ticketId: string };

// Ticket ids are UUIDs (SupportTicket extends BaseEntity). Anything else under /app/support/ is not a
// link the backend emails, so it is ignored rather than opened as a ticket that cannot exist.
const TICKET_PATH = /^\/app\/support\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Where a web-app link lands in the app. All but one are emailed. The one that is not is /app/note:
 * the person's own iPhone Shortcut sends it (Back Tap runs the Shortcut; the page that explains the
 * setup is QuickNoteShortcutScreen), and it opens the quick-note typing screen. It carries nothing
 * about the note, and anything after it in the path is not that link, so it is ignored.
 *
 * The emailed ones: the security alert links to /app/settings (a
 * FINANCIAL email's opt-out link to /app/settings?tab=notifications, which opens General), the
 * statement-import emails to /app/imports/<jobId>, and the support-ticket acknowledgement email to
 * /app/support/<ticketId>. The app has no per-job screen, so every import link goes to Statement
 * History, which is where a finished or held import is listed (the same destination a tapped
 * IMPORT_STATEMENT_* push already uses). /app/imports/new, the first-statement email's button, is the
 * exception: it opens the Import tab (a build from before it existed opens Statement History). A ticket does have its own screen, so that link opens it.
 * /app/billing is not here on purpose -- see APP_LINK_PATH_PREFIXES in appLinks.config.js.
 */
export function parseAppPathDeepLink(url: string): AppPathTarget | null {
  const link = parseAppLink(url);
  if (!link) return null;
  // Exact, matching what is claimed: a deeper settings page has no mapping here, so it is ignored
  // rather than dropped on the Settings root.
  // ?tab=notifications is the opt-out link every FINANCIAL email carries (EmailLayout
  // .NOTIFICATION_SETTINGS_PATH). On mobile those switches live in General, not on the Settings
  // list, so land there directly rather than one tap short of the switch the email promised.
  if (link.path === '/app/settings') {
    return { screen: link.params.tab === 'notifications' ? 'SettingsGeneral' : 'Settings' };
  }
  if (link.path === '/app/note') return { screen: 'QuickNote' };
  if (link.path === '/app/imports/new') return { screen: 'Import' };
  if (pathIsUnder(link.path, '/app/imports')) return { screen: 'Statements' };
  // The list for the bare path (the web's "My Tickets"); one ticket for /app/support/<id>. Anything
  // deeper, or an id that is not a UUID, is not a link the backend emails.
  if (link.path === '/app/support') return { screen: 'SupportTickets' };
  const ticket = TICKET_PATH.exec(link.path);
  if (ticket) return { screen: 'SupportTicketDetail', ticketId: ticket[1] };
  return null;
}

// The link that is waiting, kept where the app lock cannot take it away. Null while no inbox is
// mounted (useAppPathLinkInbox): the hook below then keeps the link itself, as it always did.
// `sinceLaunch` is true once a link has arrived here after the app was opened, so the link the app
// was opened with is older and is not opened on top of it.
let inbox: { pending: AppPathTarget | null; sinceLaunch: boolean } | null = null;
// How many navigators are listening for links themselves. While one is, the inbox leaves links to it.
let navigatorsListening = 0;

/**
 * Keeps a link that is waiting for the app while the app lock has the navigator off the screen.
 *
 * The app lock (AppLockGate) draws "Set a PIN", and the lock screen of an app not yet shown, INSTEAD
 * of the app: the navigator, and useAppPathDeepLink inside it, are not mounted then. Seen on an
 * iPhone simulator: a link sent on the sign-in screen was held by the hook, the PIN step unmounted
 * the hook, and after setup the app opened on Home with the link gone. A link that arrives while
 * only the lock screen is there had no listener at all.
 *
 * So App mounts this above the lock. It listens only while no navigator does, keeps the newest
 * link, and the navigator's hook takes it from here once the app is on the screen. A sign-out drops
 * a waiting link here too: five wrong PINs sign the phone out with no navigator there to see it.
 */
export function useAppPathLinkInbox(signedIn: boolean) {
  const wasSignedInRef = useRef(signedIn);

  useEffect(() => {
    const own: NonNullable<typeof inbox> = { pending: null, sinceLaunch: false };
    inbox = own;
    const subscription = Linking.addEventListener('url', (event) => {
      if (navigatorsListening > 0) return;
      const target = parseAppPathDeepLink(event.url);
      if (!target) return;
      own.pending = target;
      own.sinceLaunch = true;
    });
    return () => {
      subscription.remove();
      if (inbox === own) inbox = null;
    };
  }, []);

  useEffect(() => {
    if (wasSignedInRef.current && !signedIn && inbox) inbox.pending = null;
    wasSignedInRef.current = signedIn;
  }, [signedIn]);
}

/**
 * Same stash-until-ready shape as useEmailChangeDeepLink (see its doc comment for why an
 * imperative hook rather than React Navigation's declarative `linking.config`): the link can
 * arrive while signed out or mid phone verification, when the More stack these screens live in
 * isn't mounted, so it waits in a ref and is replayed the moment `ready` turns true. A real
 * sign-out drops a link still waiting, so it can't surprise whoever signs in next.
 *
 * The waiting link is kept in the inbox above the app lock when App has mounted one (see
 * useAppPathLinkInbox), because the app lock can unmount this hook while a link waits.
 *
 * `ready` is RootNavigator's isAppTabsActive; `signedIn` is `token !== null`, which -- unlike
 * `ready` -- doesn't dip on a mid-session phone re-verification challenge.
 */
export function useAppPathDeepLink(
  navigationRef: NavigationContainerRefWithCurrent<RootParamList>,
  ready: boolean,
  signedIn: boolean,
) {
  const pendingRef = useRef<AppPathTarget | null>(null);
  const readyRef = useRef(ready);
  const wasSignedInRef = useRef(signedIn);

  // One place at a time holds the waiting link, so it can never be opened from both.
  const hold = useCallback((target: AppPathTarget | null) => {
    if (inbox) inbox.pending = target;
    else pendingRef.current = target;
  }, []);

  const tryConsume = useCallback(() => {
    if (!readyRef.current) return;
    if (!navigationRef.current || !navigationRef.isReady()) return;
    const target = inbox ? inbox.pending : pendingRef.current;
    if (!target) return;
    hold(null);
    // initial: false keeps More's home underneath. An emailed link usually arrives before the More
    // tab has ever been opened, and the stack is then built from the link alone: by default the
    // target becomes its ONLY screen, so a screen with a native header (Settings, a ticket) has no
    // back button and nothing to go back to. Once the stack exists the flag changes nothing.
    // useAppPathDeepLink.integration.test.tsx shows both outcomes against the real router.
    if (target.screen === 'QuickNote') {
      // Over the tabs, so the tab that was open is still there when it closes. The number makes each
      // arrival a new opening: the screen is already there when the Shortcut is run a second time, and
      // it takes the keyboard again. Untracked: a link enters from outside the app.
      navigationRef.navigate('QuickNote', { nonce: Date.now() });
    } else if (target.screen === 'Import') {
      // A tab, not a More screen. Untracked: an emailed link enters from outside the app.
      navigationRef.navigate('Import');
    } else if (target.screen === 'SupportTicketDetail') {
      navigationRef.navigate('More', {
        screen: 'SupportTicketDetail', params: { ticketId: target.ticketId }, initial: false,
      });
    } else if (target.screen === 'Statements') {
      // Every link here is about one upload, in a list that is closed until asked for. Untracked, as above.
      navigationRef.navigate('More', { screen: 'Statements', params: { openUploads: Date.now() }, initial: false });
    } else {
      navigationRef.navigate('More', { screen: target.screen, initial: false });
    }
  }, [navigationRef, hold]);

  useEffect(() => {
    function handleUrl(url: string) {
      const target = parseAppPathDeepLink(url);
      if (!target) return;
      hold(target);
      tryConsume();
    }

    // A mount torn down before this resolves must not claim the URL: its replacement is the one that
    // can act on it, and a dead mount's handler would consume the link against a stale navigation ref.
    let cancelled = false;
    void Linking.getInitialURL()
      .then((url) => {
        if (cancelled || !url || !isFirstLaunchDelivery(url)) return;
        // A link that came in behind the lock screen is newer than the one the app was opened with.
        if (inbox?.sinceLaunch) return;
        handleUrl(url);
      })
      .catch((error: unknown) => reportHandledError(error, 'app-path-deep-link:initial-url'));
    const subscription = Linking.addEventListener('url', (event) => handleUrl(event.url));
    navigatorsListening += 1;
    return () => {
      cancelled = true;
      subscription.remove();
      navigatorsListening -= 1;
    };
  }, [tryConsume, hold]);

  useEffect(() => {
    readyRef.current = ready;
    if (wasSignedInRef.current && !signedIn) hold(null);
    wasSignedInRef.current = signedIn;
    tryConsume();
  }, [ready, signedIn, tryConsume, hold]);

  // Wired to NavigationContainer's onReady: navigationRef.isReady() can still be false on the
  // first render where `ready` flips true.
  return { onNavigationReady: tryConsume };
}
