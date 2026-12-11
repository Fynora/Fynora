import { Platform } from 'react-native';
import {
  PUSH_CHANNEL_ID, onSystemNotificationPress, registerSystemNotificationEvents, showSystemNotification,
} from './systemNotification';

// The native library is replaced with a fake that records what it was asked, so these tests pin what
// systemNotification.ts sends to it and what it reports back -- including the old-build case where
// the library cannot be loaded at all.
const mockNotifee = {
  getNotificationSettings: jest.fn(),
  createChannel: jest.fn(),
  displayNotification: jest.fn(),
  onBackgroundEvent: jest.fn(),
  onForegroundEvent: jest.fn(() => jest.fn()),
  getInitialNotification: jest.fn(async () => null),
};

jest.mock('react-native-notify-kit', () => ({
  __esModule: true,
  default: mockNotifee,
  AuthorizationStatus: { NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2 },
  AndroidImportance: { HIGH: 4 },
  EventType: { DISMISSED: 0, PRESS: 1, DELIVERED: 3 },
}));


const originalOS = Platform.OS;

function setPlatform(os: 'ios' | 'android') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockNotifee.getNotificationSettings.mockResolvedValue({ authorizationStatus: 1 });
  mockNotifee.createChannel.mockResolvedValue(PUSH_CHANNEL_ID);
  mockNotifee.displayNotification.mockResolvedValue('shown');
  setPlatform('android');
});

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  jest.restoreAllMocks();
});

describe('showSystemNotification', () => {
  it('on Android, posts on a channel that makes sound and vibrates (a channel with no sound is silent)', async () => {
    const shown = await showSystemNotification('Welcome to Fynora', 'Welcome to Fynora.', 'msg-1');

    expect(shown).toBe(true);
    expect(mockNotifee.createChannel).toHaveBeenCalledWith({
      id: PUSH_CHANNEL_ID, name: 'Notifications', importance: 4, sound: 'default', vibration: true,
    });
    expect(mockNotifee.displayNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'msg-1',
        title: 'Welcome to Fynora',
        body: 'Welcome to Fynora.',
        android: { channelId: PUSH_CHANNEL_ID, pressAction: { id: 'default' } },
      }),
    );
  });

  it('on iOS, asks the system to show the banner, keep it in the notification centre, AND play the sound', async () => {
    setPlatform('ios');

    const shown = await showSystemNotification('Welcome to Fynora', 'Welcome to Fynora.');

    expect(shown).toBe(true);
    expect(mockNotifee.createChannel).not.toHaveBeenCalled();
    expect(mockNotifee.displayNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        ios: { sound: 'default', foregroundPresentationOptions: { banner: true, list: true, sound: true, badge: false } },
        android: undefined,
      }),
    );
  });

  it('accepts provisional permission (iOS delivers quietly) as permission to show', async () => {
    mockNotifee.getNotificationSettings.mockResolvedValue({ authorizationStatus: 2 });

    expect(await showSystemNotification('T', 'B')).toBe(true);
  });

  it.each([0, -1])('shows nothing and says so when notifications are not allowed (status %i)', async (status) => {
    mockNotifee.getNotificationSettings.mockResolvedValue({ authorizationStatus: status });

    expect(await showSystemNotification('T', 'B')).toBe(false);
    expect(mockNotifee.displayNotification).not.toHaveBeenCalled();
  });

  it('reports failure instead of throwing when posting fails', async () => {
    mockNotifee.displayNotification.mockRejectedValue(new Error('boom'));

    await expect(showSystemNotification('T', 'B')).resolves.toBe(false);
  });

  it('reports failure instead of throwing when the channel cannot be created', async () => {
    mockNotifee.createChannel.mockRejectedValue(new Error('no channel'));

    await expect(showSystemNotification('T', 'B')).resolves.toBe(false);
    expect(mockNotifee.displayNotification).not.toHaveBeenCalled();
  });

  it('never puts the message text in a log line', async () => {
    mockNotifee.displayNotification.mockRejectedValue(new Error('boom'));

    await showSystemNotification('A private title', 'A private body');

    const logged = JSON.stringify((console.warn as jest.Mock).mock.calls);
    expect(logged).not.toContain('A private title');
    expect(logged).not.toContain('A private body');
  });
});

// The build with no native module is covered in systemNotification.oldBuild.test.ts (it needs a mock
// that throws, which cannot share a file with the working fake above).

describe('registerSystemNotificationEvents', () => {
  // Pushes that arrive while the app is closed are drawn by the phone itself, on the channel the
  // backend names -- so the channel has to exist before any push does, not only once a foreground
  // message happens to call showSystemNotification.
  it('on Android, creates the sound-and-vibration channel at start-up', async () => {
    await registerSystemNotificationEvents();

    expect(mockNotifee.createChannel).toHaveBeenCalledWith({
      id: PUSH_CHANNEL_ID, name: 'Notifications', importance: 4, sound: 'default', vibration: true,
    });
  });

  it('on iOS, creates no channel', async () => {
    setPlatform('ios');

    await registerSystemNotificationEvents();

    expect(mockNotifee.createChannel).not.toHaveBeenCalled();
  });

  it('does not throw at start-up when the channel cannot be created', async () => {
    mockNotifee.createChannel.mockRejectedValue(new Error('no channel'));

    await expect(registerSystemNotificationEvents()).resolves.toBeUndefined();
    expect(mockNotifee.onBackgroundEvent).toHaveBeenCalledTimes(1);
  });

  it('registers a background event handler that does nothing', async () => {
    await registerSystemNotificationEvents();

    expect(mockNotifee.onBackgroundEvent).toHaveBeenCalledTimes(1);
    const handler = mockNotifee.onBackgroundEvent.mock.calls[0][0] as () => Promise<void>;
    await expect(handler()).resolves.toBeUndefined();
  });
});

// People Part 17: with the app open, a push is shown again as a local notification. That copy carries
// the push's type, and tapping it goes through the same routing as tapping a push the phone drew.
describe('a tap on a notification shown from inside the app', () => {
  it('carries the push type on the notification it posts', async () => {
    await showSystemNotification('Money with people', 'News.', 'm-1', { type: 'PEOPLE_UPLOAD_NEWS' });

    expect(mockNotifee.displayNotification).toHaveBeenCalledWith(
      expect.objectContaining({ data: { type: 'PEOPLE_UPLOAD_NEWS' } }),
    );
  });

  it('reports the type of a notification tapped while the app is open', async () => {
    const onPress = jest.fn();
    const unsubscribe = onSystemNotificationPress(onPress);
    const observer = (mockNotifee.onForegroundEvent.mock.calls[0] as unknown as [(e: unknown) => void])[0];

    observer({ type: 1, detail: { notification: { data: { type: 'PEOPLE_UPLOAD_NEWS' } } } });
    observer({ type: 0, detail: { notification: { data: { type: 'PEOPLE_UPLOAD_NEWS' } } } });
    observer({ type: 1, detail: { notification: { data: {} } } });

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_UPLOAD_NEWS' });
    unsubscribe();
  });

  it('reports the ref of a reminder with its type, in every way a tap arrives', async () => {
    await registerSystemNotificationEvents();
    const background = (mockNotifee.onBackgroundEvent.mock.calls[0] as unknown as [(e: unknown) => Promise<void>])[0];
    mockNotifee.getInitialNotification.mockResolvedValueOnce(
      { notification: { data: { type: 'PEOPLE_OWED_A_WHILE', ref: 'ref-c' } }, pressAction: { id: 'default' } } as never);
    const onPress = jest.fn();
    const unsubscribe = onSystemNotificationPress(onPress);
    const observer = (mockNotifee.onForegroundEvent.mock.calls[0] as unknown as [(e: unknown) => void])[0];

    observer({ type: 1, detail: { notification: { data: { type: 'PEOPLE_DUE_PASSED', ref: 'ref-a' } } } });
    await background({ type: 1, detail: { notification: { data: { type: 'PEOPLE_REPAY_DUE_PASSED', ref: 'ref-b' } } } });
    await Promise.resolve();
    await Promise.resolve();

    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_DUE_PASSED', ref: 'ref-a' });
    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_REPAY_DUE_PASSED', ref: 'ref-b' });
    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_OWED_A_WHILE', ref: 'ref-c' });
    unsubscribe();
  });

  it('reports a tap that came while the app was in the background', async () => {
    await registerSystemNotificationEvents();
    const background = (mockNotifee.onBackgroundEvent.mock.calls[0] as unknown as [(e: unknown) => Promise<void>])[0];
    const onPress = jest.fn();
    const unsubscribe = onSystemNotificationPress(onPress);

    await background({ type: 1, detail: { notification: { data: { type: 'PEOPLE_UPLOAD_NEWS' } } } });

    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_UPLOAD_NEWS' });
    unsubscribe();
  });

  it('keeps a background tap that came before anyone listened, for the first listener only', async () => {
    await registerSystemNotificationEvents();
    const background = (mockNotifee.onBackgroundEvent.mock.calls[0] as unknown as [(e: unknown) => Promise<void>])[0];
    await background({ type: 1, detail: { notification: { data: { type: 'PEOPLE_UPLOAD_NEWS' } } } });

    const first = jest.fn();
    const unsubscribe = onSystemNotificationPress(first);
    unsubscribe();
    const second = jest.fn();
    onSystemNotificationPress(second)();

    expect(first).toHaveBeenCalledWith({ type: 'PEOPLE_UPLOAD_NEWS' });
    expect(second).not.toHaveBeenCalled();
  });

  it('reports the notification that opened the app from closed', async () => {
    mockNotifee.getInitialNotification.mockResolvedValueOnce(
      { notification: { data: { type: 'PEOPLE_UPLOAD_NEWS' } }, pressAction: { id: 'default' } } as never);
    const onPress = jest.fn();

    const unsubscribe = onSystemNotificationPress(onPress);
    await Promise.resolve();
    await Promise.resolve();

    expect(onPress).toHaveBeenCalledWith({ type: 'PEOPLE_UPLOAD_NEWS' });
    unsubscribe();
  });

  it('stops reporting after unsubscribing', () => {
    const stop = jest.fn();
    mockNotifee.onForegroundEvent.mockReturnValueOnce(stop);

    onSystemNotificationPress(jest.fn())();

    expect(stop).toHaveBeenCalled();
  });
});
