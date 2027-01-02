import { renderHook } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { isClaimedPath, resetLaunchUrlGuards } from '../lib/appLinks';
import { __resetNoteWithoutUnlockForTests, setLinkTaker, takeWaitingNoteLink } from '../lib/noteWithoutUnlock';
import { parseAppPathDeepLink, useAppPathDeepLink, useAppPathLinkInbox } from './useAppPathDeepLink';

const getInitialURLSpy = jest.spyOn(Linking, 'getInitialURL');
const addEventListenerSpy = jest.spyOn(Linking, 'addEventListener');

describe('parseAppPathDeepLink', () => {
  it.each([
    ['https://app.fynora.net/app/settings', 'Settings'],
    ['https://app.fynora.net/app/imports/6f2a-job', 'Statements'],
    ['https://dev-app.fynora.net/app/imports', 'Statements'],
    // The first-statement email's button.
    ['https://app.fynora.net/app/imports/new', 'Import'],
    ['https://app.fynora.net/app/imports/new-job', 'Statements'],
    ['finora://app/settings', 'Settings'],
    // The opt-out link in every FINANCIAL email: the switches are in General on mobile.
    ['https://app.fynora.net/app/settings?tab=notifications', 'SettingsGeneral'],
    // Any other tab has no mobile equivalent mapped, so it keeps the plain Settings landing.
    ['https://app.fynora.net/app/settings?tab=security', 'Settings'],
    // The web's "My Tickets" page.
    ['https://app.fynora.net/app/support', 'SupportTickets'],
  ])('%s -> %s', (url, route) => {
    expect(parseAppPathDeepLink(url)).toEqual({ screen: route });
  });

  // The ticket acknowledgement email's "View your request" button.
  it.each([
    ['https://app.fynora.net/app/support/3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90', '3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90'],
    ['https://dev-app.fynora.net/app/support/3F0C9A52-7E1B-4D6A-9C34-2B8E5A1F7D90', '3F0C9A52-7E1B-4D6A-9C34-2B8E5A1F7D90'],
    ['finora://app/support/3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90', '3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90'],
  ])('%s opens that ticket', (url, ticketId) => {
    expect(parseAppPathDeepLink(url)).toEqual({ screen: 'SupportTicketDetail', ticketId });
  });

  it.each([
    // The app opens this page in a browser itself (SubscriptionScreen), so it must not divert it.
    'https://app.fynora.net/app/billing',
    // Deeper than the exact settings link the backend emails: no mapping, so not dropped on Settings.
    'https://app.fynora.net/app/settings/bank-sync/abc/confirm',
    'https://app.fynora.net/app/dashboard',
    'https://app.fynora.net/app/settingsX',
    // Not a link the backend emails: an id that is not a UUID, and anything beneath a ticket.
    'https://app.fynora.net/app/support/not-a-ticket-id',
    'https://app.fynora.net/app/support/3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90/extra',
    'https://app.fynora.net/app/supportX',
    'https://app.fynora.net/reset-password?token=abc',
    'https://evil.example/app/settings',
    'not a url',
  ])('ignores %s', (url) => {
    expect(parseAppPathDeepLink(url)).toBeNull();
  });
});

// The person's own iPhone Shortcut (Back Tap) sends this one; it carries nothing but the page.
describe('the quick note link', () => {
  it.each([
    'https://app.fynora.net/app/note', 'https://dev-app.fynora.net/app/note', 'finora://app/note', 'finora-dev://app/note',
    'https://app.fynora.net/app/note?x=1', 'finora://app/note/',
  ])('opens the typing screen from both link forms: %s', (url) => {
    expect(parseAppPathDeepLink(url)).toEqual({ screen: 'QuickNote' });
  });

  it.each(['https://app.fynora.net/app/note/x', 'finora://app/note/x', 'https://app.fynora.net/app/notes', 'finora://note'])(
    'ignores anything deeper or beside it: %s', (url) => {
      expect(parseAppPathDeepLink(url)).toBeNull();
    });

  // Claimed, so the https form reaches the app at all; exactly, so nothing under it is taken from the browser.
  it('is a path the phone claims, exactly', () => {
    expect(isClaimedPath('/app/note')).toBe(true);
    expect(isClaimedPath('/app/note/x')).toBe(false);
    expect(isClaimedPath('/app/notes')).toBe(false);
  });
});

describe('useAppPathDeepLink', () => {
  let urlListener: ((event: { url: string }) => void) | null;

  function fakeNavigationRef(overrides: Partial<{ isReady: () => boolean }> = {}) {
    return {
      current: {},
      isReady: overrides.isReady ?? (() => true),
      navigate: jest.fn(),
    } as unknown as Parameters<typeof useAppPathDeepLink>[0];
  }

  beforeEach(() => {
    urlListener = null;
    getInitialURLSpy.mockReset().mockResolvedValue(null);
    addEventListenerSpy.mockReset().mockImplementation((_event, listener) => {
      urlListener = listener as (event: { url: string }) => void;
      return { remove: jest.fn() } as never;
    });
  });

  it('navigates into the More stack straight away when the app is ready', async () => {
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/imports/job-1' });

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  it('opens the typing screen over the tabs, each opening with a number of its own', async () => {
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'finora://app/note' });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  // The number is what makes the typing screen take the keyboard again when it is already open.
  it('gives each arrival of the quick note link a number of its own', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'finora://app/note' });
    urlListener?.({ url: 'https://app.fynora.net/app/note' });

    expect(navigationRef.navigate).toHaveBeenNthCalledWith(1, 'QuickNote', { nonce: 1000 });
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(2, 'QuickNote', { nonce: 2000 });
    now.mockRestore();
  });

  it('holds the quick note link through sign-in and setup, then opens the typing screen once', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: false } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'finora://app/note' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    rerender({ ready: false, signedIn: true });
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    rerender({ ready: true, signedIn: true });
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('drops a waiting quick note link at sign-out', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: true } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'finora://app/note' });
    rerender({ ready: false, signedIn: false });
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('opens the typing screen from a link the app was started with', async () => {
    resetLaunchUrlGuards();
    getInitialURLSpy.mockResolvedValue('finora://app/note');
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();
    await Promise.resolve();

    expect(navigationRef.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('opens the Import tab, not a More screen, for the first-statement email', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: false } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/imports/new' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('Import');
  });

  it('opens the ticket itself, with its id, when the support link arrives', async () => {
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/support/3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90' });

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', {
      screen: 'SupportTicketDetail',
      params: { ticketId: '3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90' },
      initial: false,
    });
  });

  it('holds a ticket link that arrives while signed out and opens it once the app is ready', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: false } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/support/3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('More', {
      screen: 'SupportTicketDetail',
      params: { ticketId: '3f0c9a52-7e1b-4d6a-9c34-2b8e5a1f7d90' },
      initial: false,
    });
  });

  it('holds a link that arrives while signed out and replays it once the app is ready', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: false } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/imports/job-1' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  it('keeps a held link through a transient ready dip while still signed in', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: true, signedIn: true } },
    );
    await Promise.resolve();

    // Mid-session phone re-verification: ready drops, the token doesn't.
    rerender({ ready: false, signedIn: true });
    urlListener?.({ url: 'https://app.fynora.net/app/settings' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    rerender({ ready: true, signedIn: true });
    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('drops a held link on a real sign-out so the next person to sign in does not inherit it', async () => {
    const navigationRef = fakeNavigationRef();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) => useAppPathDeepLink(navigationRef, ready, signedIn),
      { initialProps: { ready: false, signedIn: true } },
    );
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/settings' });
    rerender({ ready: false, signedIn: false });
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('waits for the navigation container when it is not ready yet, then goes on onNavigationReady', async () => {
    let containerReady = false;
    const navigationRef = fakeNavigationRef({ isReady: () => containerReady });
    const { result } = renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/app/settings' });
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    containerReady = true;
    result.current.onNavigationReady();

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('picks up a cold-launch link from getInitialURL', async () => {
    getInitialURLSpy.mockResolvedValue('https://app.fynora.net/app/settings');
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();
    await Promise.resolve();

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('ignores links that are not one of its paths', async () => {
    const navigationRef = fakeNavigationRef();
    renderHook(() => useAppPathDeepLink(navigationRef, true, true));
    await Promise.resolve();

    urlListener?.({ url: 'https://app.fynora.net/verify-email?token=abc' });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  // The launch URL is module state, so each of these tests uses a URL no other test does.
  describe('launch URL replay after a remount (RootErrorBoundary "Try again")', () => {
    const LAUNCH = 'https://app.fynora.net/app/imports/remount-job';

    it('does not re-navigate when the hook remounts with the same launch URL', async () => {
      getInitialURLSpy.mockResolvedValue(LAUNCH);
      const navigationRef = fakeNavigationRef();
      const first = renderHook(() => useAppPathDeepLink(navigationRef, true, true));
      await Promise.resolve();
      await Promise.resolve();
      expect(navigationRef.navigate).toHaveBeenCalledTimes(1);

      first.unmount();
      (navigationRef.navigate as jest.Mock).mockClear();
      renderHook(() => useAppPathDeepLink(navigationRef, true, true));
      await Promise.resolve();
      await Promise.resolve();

      expect(navigationRef.navigate).not.toHaveBeenCalled();
    });

    it('still handles the same link when it is tapped again after the remount (a live event)', async () => {
      getInitialURLSpy.mockResolvedValue(LAUNCH);
      const navigationRef = fakeNavigationRef();
      const first = renderHook(() => useAppPathDeepLink(navigationRef, true, true));
      await Promise.resolve();
      await Promise.resolve();
      first.unmount();
      (navigationRef.navigate as jest.Mock).mockClear();
      renderHook(() => useAppPathDeepLink(navigationRef, true, true));
      await Promise.resolve();
      await Promise.resolve();

      (navigationRef.navigate as jest.Mock).mockClear();
      urlListener?.({ url: LAUNCH });

      expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
      expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
    });
  });

  // Android: backing out destroys the activity but keeps the JS runtime, so App remounts in the same
  // runtime with module state intact -- and the launch URL is whatever link opened the NEW activity.
  describe('launch URL guard scope', () => {
    it('handles the same link again on a fresh app mount (App calls resetLaunchUrlGuards)', async () => {
      getInitialURLSpy.mockResolvedValue('https://app.fynora.net/app/settings?guard=scope-fresh');
      const firstRef = fakeNavigationRef();
      const first = renderHook(() => useAppPathDeepLink(firstRef, true, true));
      await Promise.resolve();
      await Promise.resolve();
      expect(firstRef.navigate).toHaveBeenCalledTimes(1);

      first.unmount();
      resetLaunchUrlGuards();
      const secondRef = fakeNavigationRef();
      renderHook(() => useAppPathDeepLink(secondRef, true, true));
      await Promise.resolve();
      await Promise.resolve();

      expect(secondRef.navigate).toHaveBeenCalledTimes(1);
    });

    it('a mount torn down before getInitialURL resolves does not swallow the launch link from its replacement', async () => {
      getInitialURLSpy.mockResolvedValue('https://app.fynora.net/app/settings?guard=scope-early');
      const firstRef = fakeNavigationRef();
      const first = renderHook(() => useAppPathDeepLink(firstRef, true, true));
      first.unmount();
      const secondRef = fakeNavigationRef();
      renderHook(() => useAppPathDeepLink(secondRef, true, true));
      await Promise.resolve();
      await Promise.resolve();

      expect(firstRef.navigate).not.toHaveBeenCalled();
      expect(secondRef.navigate).toHaveBeenCalledTimes(1);
    });
  });
});

// The app lock takes the whole navigator off the screen twice: for "Set a PIN" straight after sign-in,
// and for the lock screen of an app that has not been opened yet (AppLockGate). The hook above goes
// with it. App keeps an inbox mounted above the lock, so a link waiting for the app, or arriving
// while only the lock is there, is still opened once the app is on the screen.
describe('a link and the app lock', () => {
  type Listener = (event: { url: string }) => void;
  let listeners: Listener[];
  const arrive = (url = 'finora://app/note') => [...listeners].forEach((listener) => listener({ url }));
  const navigator = () => ({ current: {}, isReady: () => true, navigate: jest.fn() }) as unknown as Parameters<typeof useAppPathDeepLink>[0];
  type Gate = { ready: boolean; signedIn: boolean };
  const mountNavigator = (ref: ReturnType<typeof navigator>, initialProps: Gate) =>
    renderHook(({ ready, signedIn }: Gate) => useAppPathDeepLink(ref, ready, signedIn), { initialProps });
  const mountInbox = (signedIn: boolean) =>
    renderHook(({ session }: { session: boolean }) => useAppPathLinkInbox(session), { initialProps: { session: signedIn } });

  const settle = async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); };

  beforeEach(() => {
    listeners = [];
    resetLaunchUrlGuards();
    getInitialURLSpy.mockReset().mockResolvedValue(null);
    addEventListenerSpy.mockReset().mockImplementation((_event, listener) => {
      listeners.push(listener as Listener);
      return { remove: () => { listeners = listeners.filter((kept) => kept !== listener); } } as never;
    });
  });

  it('keeps a link that was waiting when "Set a PIN" took the navigator away, and opens it after', async () => {
    const inbox = mountInbox(false);
    const signInScreens = navigator();
    const before = mountNavigator(signInScreens, { ready: false, signedIn: false });
    await Promise.resolve();

    arrive();
    // Signed in: the PIN step shows alone.
    inbox.rerender({ session: true });
    before.unmount();
    // PIN set: the navigator is back, a new one, and not ready until setup is through.
    const app = navigator();
    const after = mountNavigator(app, { ready: false, signedIn: true });
    expect(app.navigate).not.toHaveBeenCalled();
    after.rerender({ ready: true, signedIn: true });

    expect(signInScreens.navigate).not.toHaveBeenCalled();
    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('takes a link that arrives while only the lock screen is there, and opens it after the unlock', async () => {
    mountInbox(true);

    arrive('https://app.fynora.net/app/settings');
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });
    await Promise.resolve();

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('opens the newest of two links that arrived behind the lock screen', async () => {
    mountInbox(true);

    arrive('https://app.fynora.net/app/settings');
    arrive('finora://app/note');
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  // Opened from an emailed link, left at the lock screen, then the Shortcut is run: the newer link wins.
  it('opens the link that came in behind the lock screen, not the older one the app was opened with', async () => {
    getInitialURLSpy.mockResolvedValue('https://app.fynora.net/app/settings');
    mountInbox(true);

    arrive('finora://app/note');
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });
    await settle();

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('still opens the link the app was opened with when what came in behind the lock was not a page of the app', async () => {
    getInitialURLSpy.mockResolvedValue('https://app.fynora.net/app/settings');
    mountInbox(true);

    arrive('https://app.fynora.net/app/billing');
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });
    await settle();

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('opens the link the app was opened with once, through "Set a PIN"', async () => {
    getInitialURLSpy.mockResolvedValue('finora://app/note');
    const inbox = mountInbox(false);
    const before = mountNavigator(navigator(), { ready: false, signedIn: false });
    await settle();

    inbox.rerender({ session: true });
    before.unmount();
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });
    await settle();

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('opens a link once when the navigator and the inbox are both there, and never again', async () => {
    mountInbox(true);
    const app = navigator();
    const shown = mountNavigator(app, { ready: true, signedIn: true });
    await Promise.resolve();

    arrive();
    expect(app.navigate).toHaveBeenCalledTimes(1);
    // Nothing is left behind to open at the next change, or for a navigator that comes later.
    shown.rerender({ ready: false, signedIn: true });
    shown.rerender({ ready: true, signedIn: true });
    shown.unmount();
    const again = navigator();
    mountNavigator(again, { ready: true, signedIn: true });

    expect(app.navigate).toHaveBeenCalledTimes(1);
    expect(again.navigate).not.toHaveBeenCalled();
  });

  // Whichever of the two hears the link first, it is one link: the inbox leaves it to a navigator
  // that is listening, and does not keep a copy to open again later.
  it('opens a link once when the navigator hears it before the inbox does', async () => {
    const app = navigator();
    const shown = mountNavigator(app, { ready: true, signedIn: true });
    mountInbox(true);
    await settle();

    arrive();
    shown.rerender({ ready: false, signedIn: true });
    shown.rerender({ ready: true, signedIn: true });

    expect(app.navigate).toHaveBeenCalledTimes(1);
  });

  it('drops a link that waited behind the lock screen when the session ends there', async () => {
    const inbox = mountInbox(true);

    arrive();
    // Five wrong PINs, or "Forgot PIN?": signed out on this phone, with no navigator there to see it.
    inbox.rerender({ session: false });
    const signInScreens = navigator();
    const shown = mountNavigator(signInScreens, { ready: false, signedIn: false });
    inbox.rerender({ session: true });
    shown.rerender({ ready: true, signedIn: true });

    expect(signInScreens.navigate).not.toHaveBeenCalled();
  });

  it('drops a link from before sign-in when that session ends during "Set a PIN"', async () => {
    const inbox = mountInbox(false);
    const before = mountNavigator(navigator(), { ready: false, signedIn: false });
    await Promise.resolve();

    arrive();
    inbox.rerender({ session: true });
    before.unmount();
    inbox.rerender({ session: false });
    const next = navigator();
    const shown = mountNavigator(next, { ready: false, signedIn: false });
    inbox.rerender({ session: true });
    shown.rerender({ ready: true, signedIn: true });

    expect(next.navigate).not.toHaveBeenCalled();
  });

  it('ignores a link that is not one of the app\'s pages while only the lock screen is there', async () => {
    mountInbox(true);

    arrive('https://app.fynora.net/app/billing');
    arrive('https://evil.example/app/note');
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });

    expect(app.navigate).not.toHaveBeenCalled();
  });

  // Without the inbox nothing outlives the navigator: one test's waiting link cannot reach the next.
  it('keeps nothing once the navigator has gone and there is no inbox', async () => {
    const before = mountNavigator(navigator(), { ready: false, signedIn: true });
    await Promise.resolve();

    arrive();
    before.unmount();
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });

    expect(app.navigate).not.toHaveBeenCalled();
  });

  it('keeps nothing once the inbox itself has gone', async () => {
    const inbox = mountInbox(true);

    arrive();
    inbox.unmount();
    mountInbox(true);
    const app = navigator();
    mountNavigator(app, { ready: true, signedIn: true });

    expect(app.navigate).not.toHaveBeenCalled();
  });

  // "Write notes without unlocking" (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md):
  // the lock may take the quick-note link for a box it draws in front of itself. A link it took opens
  // nothing else; a link it left is opened exactly as before.
  describe('the quick note link and the box in front of the lock', () => {
    const NOTE = 'finora://app/note';
    const SETTINGS = 'https://app.fynora.net/app/settings';
    const lockTakes = (takes: boolean) => {
      const taker = jest.fn(() => takes);
      setLinkTaker(taker);
      return taker;
    };

    beforeEach(() => __resetNoteWithoutUnlockForTests());
    afterEach(() => __resetNoteWithoutUnlockForTests());

    it('does not open the typing screen under the lock when the lock took the link', async () => {
      const taker = lockTakes(true);
      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();

      arrive(NOTE);
      expect(taker).toHaveBeenCalledTimes(1);
      expect(app.navigate).not.toHaveBeenCalled();
    });

    it('opens the typing screen as before when the lock left the link', async () => {
      const taker = lockTakes(false);
      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();

      arrive(NOTE);
      expect(taker).toHaveBeenCalledTimes(1);
      expect(app.navigate).toHaveBeenCalledTimes(1);
      expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
    });

    it('never offers the lock any other link', async () => {
      const taker = lockTakes(true);
      mountInbox(true);
      arrive(SETTINGS);
      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      arrive(SETTINGS);

      expect(taker).not.toHaveBeenCalled();
      expect(app.navigate).toHaveBeenCalledTimes(2);
    });

    it('opens nothing after the unlock when the lock took a link that arrived behind it', async () => {
      const taker = lockTakes(true);
      mountInbox(true);
      arrive(NOTE);
      expect(taker).toHaveBeenCalledTimes(1);

      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(app.navigate).not.toHaveBeenCalled();
    });

    it('still opens, after the unlock, an earlier link that was waiting when the lock took the note link', async () => {
      lockTakes(true);
      mountInbox(true);
      arrive(SETTINGS);
      arrive(NOTE);

      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(app.navigate).toHaveBeenCalledTimes(1);
      expect(app.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
    });

    it('hands the lock the link the app was opened with, once, and does not open it again after the unlock', async () => {
      getInitialURLSpy.mockResolvedValue(NOTE);
      mountInbox(true);
      await settle();

      expect(takeWaitingNoteLink()).toBe(true);
      expect(takeWaitingNoteLink()).toBe(false);

      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(app.navigate).not.toHaveBeenCalled();
    });

    it('hands it over at once when the lock is already up as the link is read', async () => {
      const taker = lockTakes(true);
      getInitialURLSpy.mockResolvedValue(NOTE);
      mountInbox(true);
      await settle();

      expect(taker).toHaveBeenCalledTimes(1);
      expect(takeWaitingNoteLink()).toBe(false);
      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(app.navigate).not.toHaveBeenCalled();
    });

    it('opens the link the app was opened with after the unlock, once, when the lock never asked for it', async () => {
      lockTakes(false);
      getInitialURLSpy.mockResolvedValue(NOTE);
      mountInbox(true);
      await settle();

      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(app.navigate).toHaveBeenCalledTimes(1);
      expect(app.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
    });

    it('hands the lock a note link that a navigator kept and then left behind', async () => {
      getInitialURLSpy.mockResolvedValue(NOTE);
      mountInbox(true);
      // The navigator that is there while the saved session is read: it reads the launch link, cannot
      // open it, and goes away when the lock comes up.
      const early = navigator();
      const shown = mountNavigator(early, { ready: false, signedIn: true });
      await settle();
      expect(takeWaitingNoteLink()).toBe(false);
      shown.unmount();

      expect(takeWaitingNoteLink()).toBe(true);
      expect(takeWaitingNoteLink()).toBe(false);
      const app = navigator();
      mountNavigator(app, { ready: true, signedIn: true });
      await settle();
      expect(early.navigate).not.toHaveBeenCalled();
      expect(app.navigate).not.toHaveBeenCalled();
    });

    it('has nothing for the lock when a newer link arrived after the app was opened', async () => {
      getInitialURLSpy.mockResolvedValue(NOTE);
      mountInbox(true);
      await settle();
      arrive(SETTINGS);

      expect(takeWaitingNoteLink()).toBe(false);
    });

    it('has nothing for the lock when the app was opened by another link, or by none', async () => {
      getInitialURLSpy.mockResolvedValue(SETTINGS);
      const first = mountInbox(true);
      await settle();
      expect(takeWaitingNoteLink()).toBe(false);
      first.unmount();

      getInitialURLSpy.mockResolvedValue(null);
      mountInbox(true);
      await settle();
      expect(takeWaitingNoteLink()).toBe(false);
    });

    it('has nothing for the lock once the place that keeps links has gone', async () => {
      getInitialURLSpy.mockResolvedValue(NOTE);
      const inbox = mountInbox(true);
      await settle();
      inbox.unmount();
      expect(takeWaitingNoteLink()).toBe(false);
    });

    it('drops a waiting note link at sign-out, so the lock of the next session is not handed it', async () => {
      const inbox = mountInbox(true);
      arrive(NOTE);
      inbox.rerender({ session: false });
      expect(takeWaitingNoteLink()).toBe(false);
    });
  });
});
