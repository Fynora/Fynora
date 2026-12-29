import { renderHook } from '@testing-library/react-native';
import { usePushNotificationNavigation } from './usePushNotificationNavigation';
import type { PushMessaging, RemoteMessage } from '../lib/pushRegistration';

function fakeMessaging(overrides: Partial<PushMessaging> = {}) {
  let openedListener: ((message: RemoteMessage) => void) | null = null;
  return {
    requestPermission: jest.fn(),
    getToken: jest.fn(),
    onTokenRefresh: jest.fn(() => () => {}),
    onMessage: jest.fn(() => () => {}),
    onNotificationOpenedApp: jest.fn((listener: (message: RemoteMessage) => void) => {
      openedListener = listener;
      return jest.fn();
    }),
    getInitialNotification: jest.fn(async () => null),
    __emitOpened(message: RemoteMessage) {
      openedListener?.(message);
    },
    ...overrides,
  } as unknown as PushMessaging & { __emitOpened(message: RemoteMessage): void };
}

function fakeNavigationRef(overrides: Partial<{ isReady: () => boolean }> = {}) {
  return {
    current: {},
    isReady: overrides.isReady ?? (() => true),
    navigate: jest.fn(),
  } as unknown as Parameters<typeof usePushNotificationNavigation>[0];
}

function readyMessage(type: string): RemoteMessage {
  return { data: { type } } as unknown as RemoteMessage;
}

function reminder(type: string, ref?: string): RemoteMessage {
  return { data: ref === undefined ? { type } : { type, ref } } as unknown as RemoteMessage;
}

/** Lets a pending lookup and the navigation after it run. */
async function settle() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('usePushNotificationNavigation', () => {
  // People Part 17 PR 2: a reminder opens the person it is about, asked for by the push's private ref.
  it.each(['PEOPLE_DUE_PASSED', 'PEOPLE_REPAY_DUE_PASSED', 'PEOPLE_OWED_A_WHILE', 'PEOPLE_REIMBURSEMENT_WAITING'])(
    'opensPersonForDueReminder: %s opens the person the lookup names', async (type) => {
      const navigationRef = fakeNavigationRef();
      const messaging = fakeMessaging();
      const pushTarget = jest.fn(async () => 'vpa:asha.verma.test');
      renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging, pushTarget }));
      await Promise.resolve();

      messaging.__emitOpened(reminder(type, 'ref-1'));
      await settle();

      expect(pushTarget).toHaveBeenCalledWith('ref-1');
      expect(navigationRef.navigate).toHaveBeenCalledWith('More', {
        screen: 'Person', params: { personKey: 'vpa:asha.verma.test' }, initial: false,
      });
    });

  it.each([
    ['rejects', () => Promise.reject(new Error('offline'))],
    ['finds nothing', () => Promise.resolve(null)],
  ])('opensPeopleListWhenLookupFails: the lookup %s', async (_label, lookup) => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    const pushTarget = jest.fn(lookup as () => Promise<string | null>);
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging, pushTarget }));
    await Promise.resolve();

    messaging.__emitOpened(reminder('PEOPLE_OWED_A_WHILE', 'ref-2'));
    await settle();

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'People', initial: false });
  });

  it('opensPeopleListWithoutRef: a reminder with no ref opens the People list without asking', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    const pushTarget = jest.fn(async () => 'vpa:asha.verma.test');
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging, pushTarget }));
    await Promise.resolve();

    messaging.__emitOpened(reminder('PEOPLE_DUE_PASSED'));
    await settle();

    expect(pushTarget).not.toHaveBeenCalled();
    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'People', initial: false });
  });

  it('opens the person when the in-app copy of a reminder is tapped', async () => {
    const navigationRef = fakeNavigationRef();
    let pressed: ((data: { type: string; ref?: string }) => void) | undefined;
    const onSystemPress = jest.fn((listener: (data: { type: string; ref?: string }) => void) => { pressed = listener; return jest.fn(); });
    const pushTarget = jest.fn(async () => 'name:acme widgets');
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging: fakeMessaging(), onSystemPress, pushTarget }));
    await Promise.resolve();

    pressed!({ type: 'PEOPLE_REIMBURSEMENT_WAITING', ref: 'ref-3' });
    await settle();

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', {
      screen: 'Person', params: { personKey: 'name:acme widgets' }, initial: false,
    });
  });

  it('ignores a reminder tapped while signed out, and never asks the server', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    const pushTarget = jest.fn(async () => 'vpa:asha.verma.test');
    renderHook(() => usePushNotificationNavigation(navigationRef, true, false, { messaging, pushTarget }));
    await Promise.resolve();

    messaging.__emitOpened(reminder('PEOPLE_DUE_PASSED', 'ref-4'));
    await settle();

    expect(pushTarget).not.toHaveBeenCalled();
    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('does not open a person if the user signed out while the lookup was in flight', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    let answer: (key: string) => void = () => {};
    const pushTarget = jest.fn(() => new Promise<string | null>((resolve) => { answer = resolve; }));
    const { rerender } = renderHook(({ signedIn }: { signedIn: boolean }) => usePushNotificationNavigation(navigationRef, true, signedIn, { messaging, pushTarget }),
      { initialProps: { signedIn: true } });
    await Promise.resolve();

    messaging.__emitOpened(reminder('PEOPLE_DUE_PASSED', 'ref-5'));
    await settle();
    rerender({ signedIn: false });
    answer('vpa:asha.verma.test');
    await settle();

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('navigates to Settings for a PASSWORD_CHANGED tap while already ready', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('navigates to Settings for a NEW_SIGN_IN tap, where the password and device list are', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('NEW_SIGN_IN'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('navigates to Settings for a SIGN_IN_CODE_PAUSED tap', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('SIGN_IN_CODE_PAUSED'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  // A customer on 2026-11-09 was sent to Statements by this notification and found nothing to
  // review: a statement waiting to be confirmed is reopened from the Import tab, never Statements.
  it('navigates to the Import tab for IMPORT_STATEMENT_READY, where the waiting statement is reviewed', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_READY'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('Import');
    expect(navigationRef.navigate).not.toHaveBeenCalledWith('More', { screen: 'Statements', initial: false });
  });

  // People Part 17: the after-upload push opens Insights, where the "What came in" card is.
  it('navigates to the Insights tab for PEOPLE_UPLOAD_NEWS', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('PEOPLE_UPLOAD_NEWS'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('Insights');
    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
  });

  // With the app open the push is shown again from inside the app; tapping that copy must go to the
  // same screen as tapping one the phone drew.
  it('navigates to Insights when the in-app copy of a PEOPLE_UPLOAD_NEWS push is tapped', async () => {
    const navigationRef = fakeNavigationRef();
    let pressed: ((data: { type: string; ref?: string }) => void) | null = null;
    const onSystemPress = jest.fn((listener: (data: { type: string; ref?: string }) => void) => { pressed = listener; return jest.fn(); });
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging: fakeMessaging(), onSystemPress }));
    await Promise.resolve();

    pressed!({ type: 'PEOPLE_UPLOAD_NEWS' });

    expect(navigationRef.navigate).toHaveBeenCalledWith('Insights');
  });

  it('ignores a tap on an in-app copy while signed out', async () => {
    const navigationRef = fakeNavigationRef();
    let pressed: ((data: { type: string; ref?: string }) => void) | null = null;
    const onSystemPress = jest.fn((listener: (data: { type: string; ref?: string }) => void) => { pressed = listener; return jest.fn(); });
    renderHook(() => usePushNotificationNavigation(navigationRef, true, false, { messaging: fakeMessaging(), onSystemPress }));
    await Promise.resolve();

    pressed!({ type: 'PEOPLE_UPLOAD_NEWS' });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('navigates to Statements for IMPORT_STATEMENT_HELD', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_HELD'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  it('navigates to Statements for IMPORT_STATEMENT_RESOLVED', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_RESOLVED'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', initial: false });
  });

  it('navigates to Statements for IMPORT_STATEMENT_REJECTED', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_REJECTED'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  // V381: a locked statement's password is added on the Statements screen.
  it.each([
    'IMPORT_STATEMENT_PASSWORD_NEEDED',
    'IMPORT_STATEMENT_PASSWORD_REMINDER',
    'IMPORT_STATEMENT_PASSWORD_RESUMED',
    'IMPORT_STATEMENT_CLOSED_NO_PASSWORD',
  ])('navigates to Statements for %s, where the password is added', async (type) => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage(type));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', params: { openUploads: expect.any(Number) }, initial: false });
  });

  it('navigates to the Import tab for IMPORT_STATEMENT_CONFIRM_REMINDER, where unfinished imports are confirmed', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_CONFIRM_REMINDER'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('Import');
    expect(navigationRef.navigate).not.toHaveBeenCalledWith('More', expect.anything());
  });

  // Gate 2b PR 5 (spec §6): both month-start nudges open the import screen.
  it.each(['STATEMENT_MONTH_START_FIRST', 'STATEMENT_MONTH_START_NEXT'])('monthStartOpensImport (%s)', async (type) => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage(type));

    expect(navigationRef.navigate).toHaveBeenCalledWith('Import');
  });

  it('navigates to Statements for STATEMENT_REFRESH_AVAILABLE, where the update banner is', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('STATEMENT_REFRESH_AVAILABLE'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', initial: false });
  });

  it('navigates to Statements for STATEMENT_CORRECTED_BY_SUPPORT, where the corrected statement is', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('STATEMENT_CORRECTED_BY_SUPPORT'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Statements', initial: false });
  });

  it('opens Subscription for PLUS_GIFT_GRANTED, where the gift and its end date show', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('PLUS_GIFT_GRANTED'));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Subscription', initial: false });
  });

  it.each([
    // A friend used a pass: the count and the earned days are on Refer and earn.
    ['SEALED_PASS_USED', 'Referrals'],
    // The receiver's free Plus: Subscription says until when.
    ['SEALED_PASS_PLUS_STARTED', 'Subscription'],
  ])('opens the right screen for %s', async (type, screen) => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage(type));

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen, initial: false });
  });

  it('does nothing for a type this app does not know how to route', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('SOME_FUTURE_TYPE'));

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('does nothing for a message carrying no data.type at all', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened({} as unknown as RemoteMessage);

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  // Signed IN throughout (a persisted session restored on cold start, still bootstrapping) --
  // distinct from the fully-signed-out case below, which this hook now drops rather than stashes.
  it('stashes the tap and does not navigate yet when not ready but still signed in (e.g. still bootstrapping)', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    renderHook(() => usePushNotificationNavigation(navigationRef, false, true, { messaging }));
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('replays the stashed tap once ready becomes true, for a session that was signed in throughout', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    const { rerender } = renderHook(
      ({ ready }: { ready: boolean }) => usePushNotificationNavigation(navigationRef, ready, true, { messaging }),
      { initialProps: { ready: false } },
    );
    await Promise.resolve();
    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    rerender({ ready: true });

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  // Bug fix: this used to stash unconditionally regardless of signedIn, relying only on the
  // true -> false transition effect to clear a stale tap -- which never fires for a tap that
  // arrived while ALREADY signed out (there was no transition to catch it). A system notification
  // delivered before sign-out can still sit in the OS tray and be tapped after sign-out (revoking
  // the device token doesn't retract it), and unlike useEmailChangeDeepLink's token -- which the
  // backend rejects for the wrong user -- Settings/Statements have no such scoping to catch a
  // replay for whoever signs in next.
  it('drops a tap that arrives while fully signed out, never replaying it for a later sign-in', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) =>
        usePushNotificationNavigation(navigationRef, ready, signedIn, { messaging }),
      { initialProps: { ready: false, signedIn: false } },
    );
    await Promise.resolve();

    // A stale notification, delivered before this signed-out state, tapped from the OS tray now.
    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    // A (possibly different) user signs in on this device.
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  // Mirrors useEmailChangeDeepLink's own D6 regression lock: a mid-session ready dip that is NOT
  // a sign-out (signedIn stays true throughout) must not drop a still-pending tap.
  it('does NOT clear a pending tap when ready drops for a still-signed-in user', async () => {
    let navReady = false;
    const navigationRef = fakeNavigationRef({ isReady: () => navReady });
    const messaging = fakeMessaging();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) =>
        usePushNotificationNavigation(navigationRef, ready, signedIn, { messaging }),
      { initialProps: { ready: true, signedIn: true } },
    );
    await Promise.resolve();

    messaging.__emitOpened(readyMessage('IMPORT_STATEMENT_READY'));
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    rerender({ ready: false, signedIn: true });

    navReady = true;
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).toHaveBeenCalledWith('Import');
  });

  // The counterpart: a REAL sign-out (signedIn true -> false) must drop a still-pending tap so a
  // different account signing in next never has someone else's push replayed at them.
  it('clears a still-pending tap on a real sign-out', async () => {
    let navReady = false;
    const navigationRef = fakeNavigationRef({ isReady: () => navReady });
    const messaging = fakeMessaging();
    const { rerender } = renderHook(
      ({ ready, signedIn }: { ready: boolean; signedIn: boolean }) =>
        usePushNotificationNavigation(navigationRef, ready, signedIn, { messaging }),
      { initialProps: { ready: false, signedIn: true } },
    );
    await Promise.resolve();
    // Genuinely stashed here: signedIn is already true, only `ready`/the navigator itself lag.
    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));

    rerender({ ready: true, signedIn: true });
    // navReady still false -- the navigator itself hasn't finished mounting -- so this proves the
    // tap is still sitting in pendingRef, not that it was never stashed at all.
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    // A real sign-out.
    rerender({ ready: false, signedIn: false });

    // A different user signs in, and this time the navigator is ready too.
    navReady = true;
    rerender({ ready: true, signedIn: true });

    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('picks up a cold-launch tap from getInitialNotification, not just onNotificationOpenedApp', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = fakeMessaging({
      getInitialNotification: jest.fn(async () => readyMessage('PASSWORD_CHANGED')),
    });
    renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();
    await Promise.resolve();

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });

  it('never throws when messaging is unavailable (e.g. no native Firebase app registered)', async () => {
    const navigationRef = fakeNavigationRef();
    const messaging = {
      onNotificationOpenedApp: () => { throw new Error('no native Firebase app registered'); },
    } as unknown as PushMessaging;

    expect(() => {
      renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    }).not.toThrow();
  });

  it('calls onNavigationReady (wired to NavigationContainer.onReady) to retry a pending tap once the ref actually reports ready', async () => {
    let navReady = false;
    const navigationRef = fakeNavigationRef({ isReady: () => navReady });
    const messaging = fakeMessaging();
    const { result } = renderHook(() => usePushNotificationNavigation(navigationRef, true, true, { messaging }));
    await Promise.resolve();
    messaging.__emitOpened(readyMessage('PASSWORD_CHANGED'));
    expect(navigationRef.navigate).not.toHaveBeenCalled();

    navReady = true;
    result.current.onNavigationReady();

    expect(navigationRef.navigate).toHaveBeenCalledWith('More', { screen: 'Settings', initial: false });
  });
});
