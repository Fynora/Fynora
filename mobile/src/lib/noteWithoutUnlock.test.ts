import * as SecureStore from 'expo-secure-store';
import {
  __resetNoteWithoutUnlockForTests, isKnownOn, isOn, knownChoice, offerNoteLink, setLinkTaker, setOn, setWaitingLink,
  takeWaitingNoteLink, watchChoice,
} from './noteWithoutUnlock';

/** The person's choice to write a quick note in front of the app lock
 *  (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md). */
let stored: Map<string, string>;

beforeEach(() => {
  __resetNoteWithoutUnlockForTests();
  stored = new Map();
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => stored.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { stored.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { stored.delete(key); });
});
afterEach(() => jest.restoreAllMocks());

describe('the choice', () => {
  it('is off until the person turns it on', async () => {
    expect(await isOn()).toBe(false);
    expect(isKnownOn()).toBe(false);
  });

  it('is on once turned on, and off again once turned off, leaving nothing stored', async () => {
    expect(await setOn(true)).toBe(true);
    expect(await isOn()).toBe(true);
    expect(isKnownOn()).toBe(true);

    expect(await setOn(false)).toBe(false);
    expect(await isOn()).toBe(false);
    expect(isKnownOn()).toBe(false);
    expect(stored.size).toBe(0);
  });

  it('is known without asking the phone again once it has been read', async () => {
    stored.set('finora_note_without_unlock', 'true');
    expect(isKnownOn()).toBe(false);
    await isOn();
    expect(isKnownOn()).toBe(true);
  });

  it('counts as off when the phone cannot read it', async () => {
    await setOn(true);
    jest.mocked(SecureStore.getItemAsync).mockRejectedValue(new Error('keychain locked'));
    expect(await isOn()).toBe(false);
    expect(isKnownOn()).toBe(false);
  });

  it('says off when the phone did not keep the choice', async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('no room'));
    expect(await setOn(true)).toBe(false);
    expect(isKnownOn()).toBe(false);
  });

  it('is off after being turned off even when the phone will not take the stored choice away', async () => {
    await setOn(true);
    jest.spyOn(SecureStore, 'deleteItemAsync').mockRejectedValue(new Error('no'));
    // Sign-in and sign-out turn it off without looking at the answer: it has to be off for the next person.
    expect(await setOn(false)).toBe(false);
    expect(isKnownOn()).toBe(false);
    expect(await isOn()).toBe(false);
  });

  it('does not let a read that began before a change undo what is known after it', async () => {
    let answer!: (value: string | null) => void;
    jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const early = isOn();
    await setOn(true);
    answer(null);
    expect(await early).toBe(false);
    expect(isKnownOn()).toBe(true);
  });
});

describe('watching the choice', () => {
  it('is not known, then on, then off, and whoever watches is told each time it changes', async () => {
    const told = jest.fn();
    const stop = watchChoice(told);
    expect(knownChoice()).toBeUndefined();

    await setOn(true);
    expect(knownChoice()).toBe(true);
    const afterOn = told.mock.calls.length;
    expect(afterOn).toBeGreaterThan(0);

    await setOn(false);
    expect(knownChoice()).toBe(false);
    expect(told.mock.calls.length).toBeGreaterThan(afterOn);

    stop();
    const atStop = told.mock.calls.length;
    await setOn(true);
    expect(told).toHaveBeenCalledTimes(atStop);
  });

  it('is told when a read finds the choice', async () => {
    stored.set('finora_note_without_unlock', 'true');
    const told = jest.fn();
    watchChoice(told);
    await isOn();
    expect(told).toHaveBeenCalled();
    expect(knownChoice()).toBe(true);
  });
});

describe('who takes the link', () => {
  it('nobody, until the lock says it will', () => {
    expect(offerNoteLink()).toBe(false);
  });

  it('the lock, when it says so, and nobody again once the lock has gone', () => {
    const taker = jest.fn(() => true);
    setLinkTaker(taker);
    expect(offerNoteLink()).toBe(true);
    taker.mockReturnValue(false);
    expect(offerNoteLink()).toBe(false);
    setLinkTaker(null);
    expect(offerNoteLink()).toBe(false);
    expect(taker).toHaveBeenCalledTimes(2);
  });
});

describe('a link that is waiting', () => {
  it('is not there until the place that keeps links says it may be', () => {
    expect(takeWaitingNoteLink()).toBe(false);
  });

  it('is asked for from the place that keeps links, each time', () => {
    const source = jest.fn(() => true);
    setWaitingLink(source);
    expect(takeWaitingNoteLink()).toBe(true);
    source.mockReturnValue(false);
    expect(takeWaitingNoteLink()).toBe(false);
    setWaitingLink(null);
    expect(takeWaitingNoteLink()).toBe(false);
  });
});
