import { safeStorage } from './safeStorage';

/**
 * Which notifications someone has marked as read, in this browser.
 *
 * The server builds notifications afresh on every request and gives them no id, so each one is
 * remembered by its exact text. That text names accounts and amounts, so it is kept only while its
 * owner is signed in: every sign-out removes it, at the cost of those notifications counting as
 * unread again at the next sign-in. Kept per account all the same, so that a list which outlived its
 * session can never mark another person's notifications as read.
 */
const KEY_PREFIX = 'finora_read_notifications_';

function storageKey(email: string | null): string {
  return KEY_PREFIX + (email ?? 'anonymous');
}

export function loadReadNotifications(email: string | null): Set<string> {
  try {
    return new Set(JSON.parse(safeStorage.getItem(storageKey(email)) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function saveReadNotifications(email: string | null, read: Set<string>): void {
  safeStorage.setItem(storageKey(email), JSON.stringify([...read]));
}

/** Removes every account's list from this browser, except `keepFor`'s when someone is signed in. */
export function forgetReadNotifications(keepFor?: string): void {
  const kept = keepFor === undefined ? null : storageKey(keepFor);
  safeStorage.keys()
    .filter((key) => key.startsWith(KEY_PREFIX) && key !== kept)
    .forEach((key) => safeStorage.removeItem(key));
}
