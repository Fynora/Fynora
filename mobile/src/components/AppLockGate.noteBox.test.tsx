import { useEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking, Text, type AppStateStatus } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNote } from '../api/endpoints';
import * as appLock from '../lib/appLock';
import * as noteWithoutUnlock from '../lib/noteWithoutUnlock';
import * as pinLock from '../lib/pinLock';
import { todayForNote } from '../lib/quickNote';
import { resetLaunchUrlGuards } from '../lib/appLinks';
import { useAppPathLinkInbox } from '../navigation/useAppPathDeepLink';
import { AppLockGate, RELOCK_AFTER_MS } from './AppLockGate';
import { LaunchCoveredProvider } from './AppModal';
import { QuickNoteBox } from './notes/QuickNoteBox';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { ThemeProvider } from '../theme';

/**
 * The box for writing a note in front of the app lock, for a person who turned on "Write notes without
 * unlocking" (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md): when the lock puts it up
 * in place of its number pad, and when it does not.
 */
// Real SHA-256 for the PIN -- see test/expoCryptoNodeMock.ts.
jest.mock('expo-crypto', () => require('../test/expoCryptoNodeMock'));
jest.mock('../lib/revenueCat', () => ({ configureRevenueCat: jest.fn() }));

const mockedAuthenticateAsync = LocalAuthentication.authenticateAsync as jest.MockedFunction<
  typeof LocalAuthentication.authenticateAsync
>;

const LOCK_TEXT = 'Enter your Fynora PIN';
const BOX_TEXT = 'Fynora is locked';
const PIN = '4821';
const LINK = 'finora://app/note';

async function signIn() {
  await SecureStore.setItemAsync('finora_token', 'access-token');
  await SecureStore.setItemAsync('finora_refresh_token', 'refresh-token');
  await SecureStore.setItemAsync('finora_email', 'someone@example.com');
}

async function signInWithPin({ biometrics = false, noteSwitch = true } = {}) {
  await signIn();
  await pinLock.setPin(PIN);
  if (biometrics) await SecureStore.setItemAsync('finora_app_lock_enabled', 'true');
  if (noteSwitch) await SecureStore.setItemAsync('finora_note_without_unlock', 'true');
}

function serverSays(answer: 'alive' | 'ended') {
  const { rawApi, __setRenewRetryDelayForTests } = require('../api/client') as typeof import('../api/client');
  __setRenewRetryDelayForTests(0);
  const netInfo = require('@react-native-community/netinfo').default as { fetch?: () => Promise<unknown> };
  netInfo.fetch = async () => ({ isConnected: true, isInternetReachable: true });
  rawApi.defaults.adapter = ((config: unknown) => {
    if (answer === 'alive') {
      return Promise.resolve({
        config, status: 200, statusText: 'OK', headers: {},
        data: { success: true, data: { token: 'access-token-2', refreshToken: 'refresh-token-2' } },
      });
    }
    return Promise.reject(Object.assign(new Error('HTTP 401'), {
      config, response: { status: 401, data: { message: 'x', errorCode: 'AUTH_005' } },
    }));
  }) as never;
}

async function typePin(pin: string) {
  for (const d of pin) {
    await act(async () => {
      fireEvent.press(screen.getByLabelText(d));
    });
  }
}

let appStateListeners: ((status: AppStateStatus) => void)[] = [];
let now = 0;

async function fireAppState(status: AppStateStatus) {
  await act(async () => {
    appStateListeners.forEach((listener) => listener(status));
  });
}
async function awayFor(ms: number) {
  await fireAppState('background');
  now += ms;
  await fireAppState('active');
}

let signOutFromOutside: (() => void) | undefined;
function LogoutHandle() {
  const { logout } = useAuth();
  useEffect(() => {
    signOutFromOutside = logout;
  }, [logout]);
  return null;
}

/** The place App keeps a link that arrives while the lock has the navigator off the screen. */
function Inbox() {
  const { token } = useAuth();
  useAppPathLinkInbox(token !== null);
  return null;
}

function Counter() {
  const [n, setN] = useState(0);
  return <Text onPress={() => setN(n + 1)}>{`typed ${n}`}</Text>;
}

function renderGate(children = <Text>protected content</Text>, { launching = false, inbox = false } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const tree = (isLaunching: boolean) => (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <LaunchCoveredProvider value={isLaunching}>
          <AuthProvider>
            <LogoutHandle />
            {inbox ? <Inbox /> : null}
            <AppLockGate>{children}</AppLockGate>
          </AuthProvider>
        </LaunchCoveredProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
  const result = render(tree(launching));
  return { ...result, setLaunching: (value: boolean) => result.rerender(tree(value)) };
}

/** The Shortcut's link arriving, as the reader of links hands it on. True when the lock took it. */
async function linkArrives(): Promise<boolean> {
  let taken = false;
  await act(async () => {
    taken = noteWithoutUnlock.offerNoteLink();
  });
  return taken;
}

const note = (over: Partial<QuickNote> = {}): QuickNote => ({
  id: 'n1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote(), createdAt: '2027-01-02T06:00:00Z',
  removed: false, ...over,
});
const box = () => screen.getByPlaceholderText('250 chai');
async function saveLine(line: string) {
  fireEvent.changeText(box(), line);
  fireEvent.press(screen.getByRole('button', { name: 'Save note' }));
  await act(async () => {});
}

let create: jest.SpyInstance;
let list: jest.SpyInstance;
let plan: jest.SpyInstance;

beforeEach(() => {
  appStateListeners = [];
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event !== 'change') return { remove: jest.fn() };
    const entry = listener as (status: AppStateStatus) => void;
    appStateListeners.push(entry);
    return {
      remove: jest.fn(() => {
        appStateListeners = appStateListeners.filter((l) => l !== entry);
      }),
    };
  });
  now = Date.now() + 10 * 60_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  appLock.__resetAuthenticatingStateForTests();
  appLock.__resetSharingStateForTests();
  appLock.__resetLockedFlagForTests();
  appLock.__resetEnabledCacheForTests();
  noteWithoutUnlock.__resetNoteWithoutUnlockForTests();
  resetLaunchUrlGuards();
  mockedAuthenticateAsync.mockReset();
  mockedAuthenticateAsync.mockResolvedValue({ success: false, error: 'user_cancel' });
  signOutFromOutside = undefined;
  serverSays('alive');
  create = jest.spyOn(notesApi, 'create').mockResolvedValue(note());
  list = jest.spyOn(notesApi, 'list').mockResolvedValue({ notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
  plan = jest.spyOn(entitlementsApi, 'mine').mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function openApp(options: { biometrics?: boolean; noteSwitch?: boolean } = {}) {
  await signInWithPin(options);
  renderGate(<Counter />);
  await screen.findByText(LOCK_TEXT);
  await typePin(PIN);
  await screen.findByText('typed 0');
  // Whatever the lock at the start asked for is not what these tests count.
  mockedAuthenticateAsync.mockClear();
}

describe('with the switch off', () => {
  it('leaves the link alone: the number pad stays and Face ID is asked for, as before', async () => {
    await signInWithPin({ biometrics: true, noteSwitch: false });
    renderGate();
    await screen.findByText(LOCK_TEXT);
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1));

    expect(await linkArrives()).toBe(false);
    expect(screen.getByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('shows the number pad and asks for Face ID when the link was what opened the app', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(LINK);
    await signInWithPin({ biometrics: true, noteSwitch: false });
    renderGate(undefined, { inbox: true });

    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('leaves the link alone when the app locks again over itself', async () => {
    await openApp({ noteSwitch: false });
    await fireAppState('background');
    now += RELOCK_AFTER_MS + 1000;
    expect(await linkArrives()).toBe(false);
    await fireAppState('active');
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });
});

describe('with the switch on, as the app starts', () => {
  it('shows the box in place of the number pad, without asking for Face ID and with nothing of the app mounted', async () => {
    await signInWithPin({ biometrics: true });
    renderGate();
    await screen.findByText(LOCK_TEXT);

    expect(await linkArrives()).toBe(true);
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    expect(box()).toBeOnTheScreen();
    expect(screen.queryByText(LOCK_TEXT)).toBeNull();
    expect(screen.queryByText('protected content', { includeHiddenElements: true })).toBeNull();
    expect(appLock.isLocked()).toBe(true);
    await act(async () => {});
    expect(list).not.toHaveBeenCalled();
    expect(plan).not.toHaveBeenCalled();
  });

  it('never asks for Face ID when the link was what opened the app', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(LINK);
    await signInWithPin({ biometrics: true });
    renderGate(undefined, { inbox: true });

    expect(await screen.findByText(BOX_TEXT)).toBeOnTheScreen();
    await act(async () => {});
    expect(mockedAuthenticateAsync).not.toHaveBeenCalled();
    expect(screen.queryByText(LOCK_TEXT)).toBeNull();
  });

  it('waits for the launch animation like the lock does, and still does not ask for Face ID after it', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue(LINK);
    await signInWithPin({ biometrics: true });
    const gate = renderGate(undefined, { launching: true, inbox: true });
    expect(await screen.findByText(BOX_TEXT)).toBeOnTheScreen();
    gate.setLaunching(false);
    await act(async () => {});
    expect(mockedAuthenticateAsync).not.toHaveBeenCalled();
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
  });

  it('shows the number pad when the app was opened by some other link', async () => {
    jest.mocked(Linking.getInitialURL).mockResolvedValue('finora://app/settings');
    await signInWithPin();
    renderGate(undefined, { inbox: true });
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    await act(async () => {});
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('shows the number pad when the app was opened with no link at all', async () => {
    await signInWithPin();
    renderGate(undefined, { inbox: true });
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    await act(async () => {});
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('does not ask for Face ID over the box when the link arrives while the Face ID choice is being read', async () => {
    await signInWithPin({ biometrics: true });
    // The stand-in storage of the test set-up (src/test/setup.ts), read through a door that can be held.
    // Put back by hand afterwards: it is shared by every test in this file.
    const kept = (SecureStore as unknown as { __store: Map<string, string> }).__store;
    const plain = async (key: string) => (kept.has(key) ? kept.get(key)! : null);
    let reads = 0;
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => {
      // The first read is the lock's own. The second is the one just before Face ID is asked for.
      if (key === 'finora_app_lock_enabled') {
        reads += 1;
        if (reads === 2) await held;
      }
      return plain(key);
    });
    try {
      renderGate();
      await waitFor(() => expect(reads).toBe(2));

      // The link and the answer in the same moment, before the screen has been drawn again: drawing the
      // box would call the question off, so this is the one moment only the lock's own record covers.
      let taken = false;
      await act(async () => {
        taken = noteWithoutUnlock.offerNoteLink();
        letGo();
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(taken).toBe(true);
      await act(async () => {});
      expect(mockedAuthenticateAsync).not.toHaveBeenCalled();
      expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    } finally {
      letGo();
      jest.mocked(SecureStore.getItemAsync).mockImplementation(plain);
    }
  });

  it('leaves the link alone while Face ID is already being asked for', async () => {
    await signInWithPin({ biometrics: true });
    let answer!: (result: { success: false; error: 'user_cancel' }) => void;
    mockedAuthenticateAsync.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    renderGate();
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1));

    expect(await linkArrives()).toBe(false);
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
    await act(async () => answer({ success: false, error: 'user_cancel' }));
  });
});

describe('with the switch on, when it is not the lock screen', () => {
  it('leaves the link alone while signed out', async () => {
    await SecureStore.setItemAsync('finora_note_without_unlock', 'true');
    await noteWithoutUnlock.isOn();
    renderGate();
    await screen.findByText('protected content');
    expect(await linkArrives()).toBe(false);
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('leaves the link alone during Set a PIN', async () => {
    await signIn();
    await SecureStore.setItemAsync('finora_note_without_unlock', 'true');
    await noteWithoutUnlock.isOn();
    renderGate();
    await screen.findByText('Choose a 4-digit PIN');
    expect(await linkArrives()).toBe(false);
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('takes the box away, with the session, when the server says the session has ended', async () => {
    serverSays('ended');
    jest.mocked(Linking.getInitialURL).mockResolvedValue(LINK);
    await signInWithPin();
    renderGate(undefined, { inbox: true });
    // The app's own stand-in shows for a moment while the saved session is read, so that is not the
    // sign to wait for: the session being gone from the phone is.
    await waitFor(async () => expect(await SecureStore.getItemAsync('finora_token')).toBeNull());
    expect(await screen.findByText('protected content')).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
    expect(screen.queryByText(LOCK_TEXT)).toBeNull();
    expect(await linkArrives()).toBe(false);
  });

  it('leaves the link alone while the app is open and in front', async () => {
    await openApp();
    expect(await linkArrives()).toBe(false);
    expect(screen.getByText('typed 0')).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });

  it('leaves the link alone after a trip away too short to lock', async () => {
    await openApp();
    await fireAppState('background');
    now += RELOCK_AFTER_MS - 1000;
    expect(await linkArrives()).toBe(false);
    await fireAppState('active');
    expect(screen.getByText('typed 0')).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });
});

describe('with the switch on, over an app left in the background', () => {
  it('shows the box over the hidden app when the link arrives after the lock', async () => {
    await openApp({ biometrics: false });
    await awayFor(RELOCK_AFTER_MS + 1000);
    await screen.findByText(LOCK_TEXT);

    expect(await linkArrives()).toBe(true);
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(LOCK_TEXT)).toBeNull();
    expect(screen.queryByText('typed 0')).toBeNull();
    expect(screen.getByText('typed 0', { includeHiddenElements: true })).toBeTruthy();
  });

  it('locks at once and shows the box when the link arrives before the app knows it is back', async () => {
    await openApp({ biometrics: true });
    await fireAppState('background');
    now += RELOCK_AFTER_MS + 1000;

    expect(await linkArrives()).toBe(true);
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText('typed 0')).toBeNull();
    expect(appLock.isLocked()).toBe(true);

    await fireAppState('active');
    await act(async () => {});
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    expect(mockedAuthenticateAsync).not.toHaveBeenCalled();
  });
});

describe('leaving the box', () => {
  async function boxOverApp(options: { biometrics?: boolean } = {}) {
    await openApp(options);
    await fireAppState('background');
    now += RELOCK_AFTER_MS + 1000;
    expect(await linkArrives()).toBe(true);
    await fireAppState('active');
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
  }

  it('Done shows the ordinary lock, with the app still hidden, and Face ID is asked for then', async () => {
    await boxOverApp({ biometrics: true });
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));

    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
    expect(screen.queryByText('typed 0')).toBeNull();
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1));

    await typePin(PIN);
    expect(await screen.findByText('typed 0')).toBeOnTheScreen();
  });

  it('Done asks for Face ID again even when it was asked for, and refused, before the box came up', async () => {
    await signInWithPin({ biometrics: true });
    renderGate();
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1));
    await screen.findByText(LOCK_TEXT);

    expect(await linkArrives()).toBe(true);
    await act(async () => {});
    expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(mockedAuthenticateAsync).toHaveBeenCalledTimes(2));
    expect(screen.getByText(LOCK_TEXT)).toBeOnTheScreen();
  });

  it('a trip away of more than a minute ends on the ordinary lock', async () => {
    await boxOverApp();
    fireEvent.changeText(box(), '250 chai');
    await awayFor(RELOCK_AFTER_MS + 1000);
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
    expect(screen.queryByText('typed 0')).toBeNull();
  });

  it('a shorter trip away keeps the box and the line in it', async () => {
    await boxOverApp();
    fireEvent.changeText(box(), '250 chai');
    await awayFor(RELOCK_AFTER_MS - 1000);
    expect(box()).toHaveProp('value', '250 chai');
  });

  it('the link again keeps the box and the line in it', async () => {
    await boxOverApp();
    fireEvent.changeText(box(), '250 chai');
    expect(await linkArrives()).toBe(true);
    expect(box()).toHaveProp('value', '250 chai');
  });

  it('the link after more than a minute away starts an empty box', async () => {
    await boxOverApp();
    fireEvent.changeText(box(), '250 chai');
    await fireAppState('background');
    now += RELOCK_AFTER_MS + 1000;
    expect(await linkArrives()).toBe(true);
    await fireAppState('active');
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();
    expect(box()).toHaveProp('value', '');
  });

  it('a server that says quick notes are off ends on the ordinary lock', async () => {
    await boxOverApp();
    create.mockRejectedValue({ isAxiosError: true, response: { status: 404, data: { message: 'Not found' } } });
    await saveLine('250 chai');
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
    expect(screen.queryByText('typed 0')).toBeNull();
  });

  it('signing out takes the box away', async () => {
    await boxOverApp();
    await act(async () => signOutFromOutside!());
    await waitFor(() => expect(screen.queryByText(BOX_TEXT)).toBeNull());
    expect(screen.queryByText(LOCK_TEXT)).toBeNull();
  });

  it('the next lock is the ordinary one, with no box left over', async () => {
    await boxOverApp();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText(LOCK_TEXT);
    await typePin(PIN);
    await screen.findByText('typed 0');

    await awayFor(RELOCK_AFTER_MS + 1000);
    expect(await screen.findByText(LOCK_TEXT)).toBeOnTheScreen();
    expect(screen.queryByText(BOX_TEXT)).toBeNull();
  });
});

describe('saving from the box', () => {
  it('sends the line once and shows it saved, still in front of the lock', async () => {
    await signInWithPin();
    renderGate();
    await screen.findByText(LOCK_TEXT);
    expect(await linkArrives()).toBe(true);

    await saveLine('250 chai');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({ amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote() });
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
    expect(screen.queryByText('protected content', { includeHiddenElements: true })).toBeNull();
  });

  it('a line it could not send is shown, and sent again, by the typing screen underneath once the app is unlocked', async () => {
    // The app was left on the typing screen, which is where a person who uses Back Tap leaves it.
    await signInWithPin();
    renderGate(<QuickNoteBox onClose={jest.fn()} />);
    await screen.findByText(LOCK_TEXT);
    await typePin(PIN);
    await screen.findByPlaceholderText('250 chai');
    await fireAppState('background');
    now += RELOCK_AFTER_MS + 1000;
    expect(await linkArrives()).toBe(true);
    await fireAppState('active');
    expect(screen.getByText(BOX_TEXT)).toBeOnTheScreen();

    create.mockRejectedValueOnce(new Error('Network Error'));
    await saveLine('250 chai');
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
    create.mockClear();

    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText(LOCK_TEXT);
    await typePin(PIN);
    await waitFor(() => expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen());
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({ amount: 250, words: 'chai' });
  });
});
