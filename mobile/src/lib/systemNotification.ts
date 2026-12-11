import { Platform } from 'react-native';

/** Message only, never the error object: nothing here should put a token or payload in a log. */
function logPushFailure(context: string, error: unknown): void {
  const message = error instanceof Error ? error.message : 'unknown error';
  console.warn(`[systemNotification] ${context}`, { message });
}

// Posts a real SYSTEM notification from inside the app: the kind the phone itself draws, that slides
// in at the top, and that stays in the notification centre after a swipe so it can be read again.
//
// Why this exists: while the app is open the phone never shows a push on its own (FCM is silent in
// the foreground on both platforms), so a campaign message used to be drawn by the app (AppBanner)
// and was gone for good once swiped away. Posting it as a local notification is how other apps get
// the swipe-to-notification-centre behaviour.
//
// The native piece (react-native-notify-kit) only exists in builds made after it was added, but
// over-the-air JavaScript reaches every build on the same runtime version, old ones included. So
// the library is loaded lazily, inside a try/catch, and every failure -- module missing in an
// old build, notifications switched off, anything else -- is reported as "not shown" so the caller
// can fall back to the in-app banner instead of losing the message.
//
// A lazy require(), not import(): both load the module only when first needed and both throw
// inside the try when the native side is missing, but under this repo's Jest setup (vm-modules) a
// dynamic import() bypasses jest.mock and loads the real library, so it could not be tested.

/**
 * The Android channel every push uses, both the ones the phone draws itself while the app is closed
 * (the backend names this id in its FCM message) and the ones drawn here while the app is open.
 *
 * A channel decides sound and vibration on Android 8+, and a channel created with no `sound` plays
 * none -- which is what the old "campaigns" channel did. Channel settings cannot be changed once a
 * channel exists on a phone, so this is a new id rather than an edit of the old one. HIGH importance
 * is also what makes it slide in at the top.
 *
 * The backend sends this exact string (FirebaseFcmMessageSender.ANDROID_CHANNEL_ID); keep the two
 * equal. A phone that does not have the channel yet is handled by FCM itself, which falls back to
 * its own default channel, so deploying the backend before this reaches a phone loses nothing.
 */
export const PUSH_CHANNEL_ID = 'pushes';
const PUSH_CHANNEL_NAME = 'Notifications';

type NotifyKit = typeof import('react-native-notify-kit');

function loadNotifyKit(): NotifyKit | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-notify-kit') as NotifyKit;
  } catch (error) {
    // An old build with no native module lands here; that is expected, not an error to alarm on.
    logPushFailure('react-native-notify-kit is not available in this build', error);
    return null;
  }
}

/** Idempotent: creating a channel that already exists leaves it as it is. */
async function ensurePushChannel(kit: NotifyKit): Promise<string> {
  return kit.default.createChannel({
    id: PUSH_CHANNEL_ID,
    name: PUSH_CHANNEL_NAME,
    importance: kit.AndroidImportance.HIGH,
    sound: 'default',
    vibration: true,
  });
}

/**
 * Shows `title` / `body` as a system notification.
 *
 * @param id optional stable id (the push's own message id): the same push shown twice replaces
 *     itself instead of stacking.
 * @param data the push's own data (its `type`), so a tap on this copy can open the screen the push
 *     is about ({@link onSystemNotificationPress}).
 * @returns true if the system accepted it; false if it could not be shown, in which case nothing
 *     was posted and the caller should show its own banner. Never throws.
 */
export async function showSystemNotification(
  title: string, body: string, id?: string, data?: Record<string, string>,
): Promise<boolean> {
  try {
    const kit = loadNotifyKit();
    if (!kit) return false;
    const notifee = kit.default;

    // Switched off in the phone's settings (or never granted): the system would drop it silently.
    const settings = await notifee.getNotificationSettings();
    if (settings.authorizationStatus !== kit.AuthorizationStatus.AUTHORIZED
      && settings.authorizationStatus !== kit.AuthorizationStatus.PROVISIONAL) {
      return false;
    }

    const channelId = Platform.OS === 'android' ? await ensurePushChannel(kit) : undefined;

    await notifee.displayNotification({
      id,
      title,
      body,
      data,
      android: channelId ? { channelId, pressAction: { id: 'default' } } : undefined,
      // Without these the system hides an iOS notification while the app is open. banner = the slide-in,
      // list = keep it in the notification centre, sound = play the default tone (both the
      // notification's own sound and the foreground option are needed). No badge: nothing counts unread.
      ios: { sound: 'default', foregroundPresentationOptions: { banner: true, list: true, sound: true, badge: false } },
    });
    return true;
  } catch (error) {
    logPushFailure('showSystemNotification failed', error);
    return false;
  }
}

/** What a tap reports: the push's `type`, and for a People reminder its private `ref` (the notification's
 *  id, which the app trades for the person it is about). */
export interface PressData {
  type: string;
  ref?: string;
}

type PressListener = (data: PressData) => void;
const pressListeners = new Set<PressListener>();
// A background tap that came before anything listened (the navigator mounts after start-up). Kept for
// the first listener only, so it opens one screen once.
let pendingPress: PressData | null = null;

/** The type (and ref) a notification's data carries, or null when it has no type. */
function pressData(data: Record<string, unknown> | undefined): PressData | null {
  const type = data?.type;
  if (typeof type !== 'string' || type.length === 0) return null;
  const ref = data?.ref;
  return typeof ref === 'string' && ref.length > 0 ? { type, ref } : { type };
}

/** What a tap event carries, when it is a tap on a notification shown from inside the app. */
function pressedData(kit: NotifyKit, event?: { type: number; detail?: { notification?: { data?: Record<string, unknown> } } }): PressData | null {
  if (event?.type !== kit.EventType.PRESS) return null;
  return pressData(event.detail?.notification?.data);
}

function reportPress(data: PressData): void {
  if (pressListeners.size === 0) {
    pendingPress = data;
    return;
  }
  pressListeners.forEach((listener) => listener(data));
}

/**
 * Calls `listener` with the push type (and ref) of a notification {@link showSystemNotification} posted, when the
 * person taps it: while the app is open, after it was in the background, or when the tap opened it from
 * closed. Notifications the phone drew itself are FCM's (usePushNotificationNavigation listens to those).
 * Safe in any build: where the native module is absent it listens for nothing.
 *
 * @returns a function that stops listening
 */
export function onSystemNotificationPress(listener: PressListener): () => void {
  try {
    const kit = loadNotifyKit();
    if (!kit) return () => {};
    pressListeners.add(listener);
    const stopForeground = kit.default.onForegroundEvent((event) => {
      const data = pressedData(kit, event);
      if (data) listener(data);
    });
    if (pendingPress) {
      const data = pendingPress;
      pendingPress = null;
      listener(data);
    }
    void kit.default.getInitialNotification()
      .then((initial) => {
        const data = pressData(initial?.notification?.data);
        if (data) listener(data);
      })
      .catch((error: unknown) => logPushFailure('getInitialNotification failed', error));
    return () => {
      pressListeners.delete(listener);
      stopForeground();
    };
  } catch (error) {
    logPushFailure('onSystemNotificationPress failed', error);
    return () => {};
  }
}

/**
 * Registers the handler the library asks for at start-up. A notification can be tapped when the app is
 * not in front; the library warns and may drop the event if no handler exists. The system opens the app
 * by itself; a tap is passed on so the screen the push is about can open ({@link onSystemNotificationPress}).
 * Safe to call in any build: it does nothing where the native module is absent.
 */
export async function registerSystemNotificationEvents(): Promise<void> {
  try {
    const kit = loadNotifyKit();
    kit?.default.onBackgroundEvent(async (event) => {
      const data = pressedData(kit, event);
      if (data) reportPress(data);
    });
    // Before any push can arrive, so a push drawn by the phone itself lands on a channel that
    // makes sound and vibrates. A failure here must not stop the handler registered above.
    if (kit && Platform.OS === 'android') await ensurePushChannel(kit);
  } catch (error) {
    logPushFailure('registerSystemNotificationEvents failed', error);
  }
}
