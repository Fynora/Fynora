import * as SecureStore from 'expo-secure-store';
import { safeStorage } from './safeStorage';

/**
 * "Write notes without unlocking": the person's own choice that the quick-note link opens a box for
 * writing one note in front of the app lock (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md).
 * Off until they turn it on, and kept on this phone only, like the Face ID choice (lib/appLock.ts): it
 * has to be readable before anything has been proven, because the lock itself asks it.
 *
 * Off is the safe answer. A read that fails counts as off, and a write is believed only once it has
 * been read back: "on" by mistake would open the box for someone who never chose it, and "off" by
 * mistake costs one Face ID.
 */
const KEY = 'finora_note_without_unlock';

// The last confirmed answer, or undefined while it is not known (never read, a read failed, a write is
// in flight). setOn is the only writer of the key, so this never goes stale.
let known: boolean | undefined;
// Bumped by every write: a read records its answer only if no write happened while it ran.
let version = 0;
// Whoever shows the choice (the switch, in Settings and on the Back Tap page) is told when it changes.
const watchers = new Set<() => void>();

function learn(next: boolean | undefined) {
  if (known === next) return;
  known = next;
  watchers.forEach((told) => told());
}

/** Tells `told` each time what is known about the choice changes. Answers with how to stop. */
export function watchChoice(told: () => void): () => void {
  watchers.add(told);
  return () => {
    watchers.delete(told);
  };
}

/** What is known right now: on, off, or not known (never read, unreadable, or being changed). */
export function knownChoice(): boolean | undefined {
  return known;
}

async function read(): Promise<boolean | undefined> {
  try {
    return (await SecureStore.getItemAsync(KEY)) === 'true';
  } catch {
    return undefined;
  }
}

/** Whether the person has turned it on. Off when the phone cannot say. */
export async function isOn(): Promise<boolean> {
  const at = version;
  const answer = await read();
  if (at === version) learn(answer);
  return answer === true;
}

/**
 * True only when it is known to be on, without asking the phone. A link has to be answered the moment
 * it arrives, and the lock reads the choice as the app opens and each time it locks, so by then it is
 * known. Not known is not on.
 */
export function isKnownOn(): boolean {
  return known === true;
}

/** Turns it on or off. Answers with what the phone now holds, which is off if it did not keep "on". */
export async function setOn(on: boolean): Promise<boolean> {
  const at = ++version;
  learn(undefined);
  if (on) await safeStorage.setItem(KEY, 'true');
  else await safeStorage.removeItem(KEY);
  let answer = await read();
  // The phone would not take "on" away. Every end of a session and every sign-in turns this off without
  // looking at the answer, and the next person on this phone must not inherit it, so "off" is written
  // over it instead: anything stored that is not "on" reads as off.
  if (!on && answer === true) {
    await safeStorage.setItem(KEY, 'false');
    answer = await read();
  }
  if (at === version) learn(answer);
  return answer === true;
}

// Who takes a quick-note link for the box in front of the lock: the app lock, while it is mounted. It
// answers true when it has taken the link (the box is up, or comes up with the lock), and the link is
// then not opened anywhere else. Kept here because the reader of links (navigation) and the lock
// (components) do not otherwise know each other.
let taker: (() => boolean) | null = null;

export function setLinkTaker(next: (() => boolean) | null): void {
  taker = next;
}

/** Offers a quick-note link that has just arrived. True when the box in front of the lock took it. */
export function offerNoteLink(): boolean {
  return taker ? taker() : false;
}

// The other way round: a quick-note link that arrived before the lock was up (the link the app was
// opened with, most of all) waits where links are kept, and the lock asks for it once it is up.
let waiting: (() => boolean) | null = null;

export function setWaitingLink(next: (() => boolean) | null): void {
  waiting = next;
}

/** Takes a quick-note link that is waiting, if there is one. True when there was: it is then used up. */
export function takeWaitingNoteLink(): boolean {
  return waiting ? waiting() : false;
}

export function __resetNoteWithoutUnlockForTests(): void {
  known = undefined;
  version = 0;
  watchers.clear();
  taker = null;
  waiting = null;
}
