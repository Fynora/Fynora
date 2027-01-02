import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, Keyboard, Platform, ScrollView, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNote, type QuickNoteSave } from '../api/endpoints';
import { AppCoveredProvider, AppModal } from '../components/AppModal';
import { todayForNote } from '../lib/quickNote';
import { clearDraft, loadDraft, loadUnsent, saveDraft, keepUnsent, type UnsentNote } from '../lib/quickNoteDraft';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { QuickNoteScreen } from './QuickNoteScreen';

/** The typing screen of Quick note (docs/superpowers/specs/2026-12-31-quick-note-design.md). */
jest.mock('../api/endpoints', () => ({
  notesApi: { list: jest.fn(), create: jest.fn(), update: jest.fn(), remove: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
// What the screen asked to be told about by the stack it sits in, by name, so a test can say it happened.
const mockHeard: Record<string, ((event: { data: { closing: boolean } }) => void)[]> = {};
const mockNav = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  addListener: jest.fn((name: string, heard: (event: { data: { closing: boolean } }) => void) => {
    (mockHeard[name] ??= []).push(heard);
    return () => { mockHeard[name] = mockHeard[name].filter((one) => one !== heard); };
  }),
};
const slidIn = () => act(() => (mockHeard.transitionEnd ?? []).forEach((heard) => heard({ data: { closing: false } })));
const slidOut = () => act(() => (mockHeard.transitionEnd ?? []).forEach((heard) => heard({ data: { closing: true } })));
let mockParams: { nonce: number } | undefined;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNav, useRoute: () => ({ params: mockParams }) }));
// The real box, with a focus that can be watched: the test renderer gives a box no focus of its own.
const mockFocus = jest.fn();
const mockBlur = jest.fn();
const mockIsFocused = jest.fn(() => false);
jest.mock('../components/TextInput', () => {
  const React = jest.requireActual('react');
  const { TextInput: Native } = jest.requireActual('react-native');
  return {
    TextInput: ({ ref, ...props }: { ref?: unknown }) => {
      React.useImperativeHandle(ref, () => ({ focus: mockFocus, blur: mockBlur, isFocused: mockIsFocused }));
      return React.createElement(Native, props);
    },
  };
});

// Yesterday by the phone's calendar, worked out and not written down: a line keeps the day it was typed
// only while the server still takes that day, so a fixed date here would fail a year on.
const DAY_BEFORE = (() => {
  const now = new Date();
  return todayForNote(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
})();
const LIMIT = 'You have 1,000 notes. Remove some to add more.';
const NOT_SAVED = 'Not saved. Your note is still here. Try again.';
const GO_FIRST = 'Not saved. Your note is still here. The notes above go first.';

/** Puts these lines on the phone as kept, one after another. */
async function saveUnsent(lines: UnsentNote[]) {
  for (const line of lines) await keepUnsent(line);
}

const note = (over: Partial<QuickNote> = {}): QuickNote => ({
  id: 'n1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote(), createdAt: '2026-12-31T06:00:00Z',
  removed: false, ...over,
});
const plan = (on: boolean) => {
  const features: Record<string, boolean> = on ? { QUICK_NOTES: true } : {};
  return { planCode: 'FREE', planName: 'Free', features };
};
const refused = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { message } } });
function waiting<T>() {
  let settle!: (value: T) => void;
  let fail!: (reason: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
  return { promise, settle, fail };
}

let client: QueryClient;
let stored: Map<string, string>;
let said: jest.SpyInstance;
const tree = (covered: boolean) => (
  <AppCoveredProvider value={covered}>
    <QueryClientProvider client={client}><QuickNoteScreen /></QueryClientProvider>
  </AppCoveredProvider>
);
async function show(covered = false) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const shown = render(tree(covered));
  await act(async () => {});
  return shown;
}
const box = () => screen.getByPlaceholderText('250 chai');
const type = (line: string) => fireEvent.changeText(box(), line);
const saveButton = () => screen.getByRole('button', { name: 'Save note' });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const undo = (line = 0) => fireEvent.press(screen.getAllByRole('button', { name: /^Undo / })[line]);
const sent = (call = 0) => jest.mocked(notesApi.create).mock.calls[call][0] as QuickNoteSave;
async function saveLine(line: string) {
  type(line);
  fireEvent.press(saveButton());
  await act(async () => {});
}

afterEach(() => client.clear());
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockIsFocused.mockReturnValue(false);
  Object.keys(mockHeard).forEach((name) => { delete mockHeard[name]; });
  stored = new Map();
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => stored.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { stored.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { stored.delete(key); });
  said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(true));
  jest.mocked(notesApi.list).mockResolvedValue({ notes: [], total: 0, count: 0 });
  jest.mocked(notesApi.create).mockResolvedValue(note());
  jest.mocked(notesApi.remove).mockResolvedValue(undefined);
});

describe('what it shows', () => {
  it('opens on one box, says what a note is, and is kept out of screenshots', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Quick note' })).toBeOnTheScreen();
    expect(box()).toHaveProp('accessibilityLabel', 'Amount first, then a few words');
    expect(screen.getByText('A note, not a payment. Your totals do not change.')).toBeOnTheScreen();
    expect(usePreventScreenCapture).toHaveBeenCalled();
  });

  it('shows the amount and the words it read, and nothing while the line has no amount', async () => {
    await show();
    expect(screen.queryByText('Today')).toBeNull();
    type('chai');
    expect(screen.queryByText('Today')).toBeNull();
    type('1250.5 chai and samosa');
    expect(screen.getByText('₹1,250.50')).toBeOnTheScreen();
    expect(screen.getByText('chai and samosa')).toBeOnTheScreen();
    expect(screen.getByText('Today')).toBeOnTheScreen();
  });

  // Seen on an iPhone simulator at a very large text size: with everything in one scrolling page, the
  // read-out pushed the box under the keyboard. The box, its button and the line under it stay put below
  // the part that scrolls.
  it('keeps the box and its button out of the part that scrolls', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
    await show();
    type('250 chai');
    const scrolls = within(screen.getByTestId('quick-note-scrolls'));
    expect(scrolls.queryByPlaceholderText('250 chai')).toBeNull();
    expect(scrolls.queryByRole('button', { name: 'Save note' })).toBeNull();
    expect(scrolls.queryByText('A note, not a payment. Your totals do not change.')).toBeNull();
    expect(scrolls.getByText('₹250')).toBeOnTheScreen();
    expect(scrolls.getByRole('radio', { name: 'Cash' })).toBeOnTheScreen();
    expect(scrolls.getByRole('button', { name: 'Add tea' })).toBeOnTheScreen();
  });

  // Seen on an iPhone simulator at the largest text size: asked to show its end while the keyboard was
  // still rising, the part that scrolls stayed at its top, and how the note is paid was cut off with the
  // words used before out of sight. Asked again once the keyboard had risen, it moved.
  it('shows the end of the part that scrolls once the keyboard has risen', async () => {
    const listeners: Record<string, (() => void)[]> = {};
    const add = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, fn) => {
      (listeners[name] ??= []).push(fn as () => void);
      return { remove: jest.fn() } as never;
    });
    const scrollToEnd = jest.spyOn(ScrollView.prototype as unknown as { scrollToEnd: (to: unknown) => void }, 'scrollToEnd').mockImplementation(() => {});
    try {
      await show();
      scrollToEnd.mockClear();
      act(() => (listeners.keyboardDidShow ?? []).forEach((risen) => risen()));
      expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
    } finally {
      add.mockRestore();
      scrollToEnd.mockRestore();
    }
  });

  it('has Close before anything is saved and Done after, and both close it', async () => {
    await show();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    press('Close');
    expect(mockNav.goBack).toHaveBeenCalledTimes(1);
    await saveLine('250 chai');
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    press('Done');
    expect(mockNav.goBack).toHaveBeenCalledTimes(2);
  });
});

describe('saving', () => {
  it('cannot save a line with no amount', async () => {
    await show();
    expect(saveButton()).toBeDisabled();
    type('chai');
    expect(saveButton()).toBeDisabled();
    fireEvent.press(saveButton());
    fireEvent(box(), 'submitEditing');
    await act(async () => {});
    expect(notesApi.create).not.toHaveBeenCalled();
  });

  it('saves the amount, the words, bank by default, and today', async () => {
    await show();
    await saveLine('250 chai');
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual({ amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote(), idempotencyKey: expect.any(String) });
  });

  it('saves as cash after one tap on Cash', async () => {
    await show();
    expect(screen.getByRole('radio', { name: 'Bank or card', checked: true })).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    expect(screen.getByRole('radio', { name: 'Cash', checked: true })).toBeOnTheScreen();
    await saveLine('40 auto');
    expect(sent()).toMatchObject({ amount: 40, words: 'auto', paidWith: 'CASH' });
  });

  it('starts the next note on Bank or card again', async () => {
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await saveLine('40 auto');
    expect(screen.getByRole('radio', { name: 'Bank or card', checked: true })).toBeOnTheScreen();
  });

  it('saves on Return and stays on the screen with an empty box', async () => {
    await show();
    expect(box()).toHaveProp('submitBehavior', 'submit');
    type('250 chai');
    fireEvent(box(), 'submitEditing');
    await waitFor(() => expect(box()).toHaveProp('value', ''));
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(mockNav.goBack).not.toHaveBeenCalled();
  });

  // On a busy phone the last letters and Return reach the app together, before the screen has drawn the
  // letters. Seen on an iPhone simulator: a line typed fast was saved without its last letters.
  it('saves the whole line when its last letters and Return arrive together', async () => {
    await show();
    type('45 sam');
    await act(async () => {
      type('45 samosa');
      fireEvent(box(), 'submitEditing');
    });
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ amount: 45, words: 'samosa' });
    expect(box()).toHaveProp('value', '');
  });

  it('saves as cash when Cash and Return arrive together', async () => {
    await show();
    type('45 samosa');
    await act(async () => {
      fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
      fireEvent(box(), 'submitEditing');
    });
    expect(sent()).toMatchObject({ paidWith: 'CASH' });
  });

  it('a second press while saving sends nothing', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    fireEvent.press(saveButton());
    fireEvent(box(), 'submitEditing');
    fireEvent(box(), 'submitEditing');
    expect(saveButton()).toBeDisabled();
    await act(async () => { answer.settle(note()); });
    expect(notesApi.create).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed while a save was on its way', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('90 tea');
    await act(async () => { answer.settle(note()); });
    expect(box()).toHaveProp('value', '90 tea');
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  // Return leaves the keyboard up, so the next note is often begun before the server has answered. The
  // box is emptied at the press, not at the answer, so the next line never lands on the end of this one.
  it('empties the box at the press and shows the note as on its way until the server answers', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    type('250 chai');
    fireEvent.press(saveButton());
    expect(box()).toHaveProp('value', '');
    expect(screen.getByRole('radio', { name: 'Bank or card' })).toBeChecked();
    expect(screen.getByText('Saving ₹250 chai')).toBeOnTheScreen();
    expect(screen.queryByText(/^Saved/)).toBeNull();
    await act(async () => { answer.settle(note({ paidWith: 'CASH' })); });
    expect(screen.queryByText(/^Saving/)).toBeNull();
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  it('saves a second line typed while the first is on its way, one after the other', async () => {
    const first = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(first.promise).mockResolvedValueOnce(note({ id: 'n2', amount: 90, words: 'tea' }));
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('90 tea');
    fireEvent.press(saveButton());
    expect(box()).toHaveProp('value', '');
    expect(screen.getByText('Saving ₹250 chai')).toBeOnTheScreen();
    expect(screen.getByText('Saving ₹90 tea')).toBeOnTheScreen();
    await act(async () => {});
    // The second waits its turn: the notes reach the server in the order they were typed.
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    await act(async () => { first.settle(note()); });
    await waitFor(() => expect(screen.getByText('Saved ₹90 tea')).toBeOnTheScreen());
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
    expect(notesApi.create).toHaveBeenCalledTimes(2);
    expect(sent(1)).toMatchObject({ amount: 90, words: 'tea' });
    expect(sent(1).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  // A phone refuses to let the app change the box while newer key presses are still on their way to it, so
  // the emptying can be lost to a key pressed in the same instant. The box then reports the old line with
  // the new letters on its end, one more with every key.
  it('keeps only the new letters when the box could not be emptied in time', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('250 chai9');
    expect(box()).toHaveProp('value', '9');
    type('250 chai90');
    expect(box()).toHaveProp('value', '90');
    type('250 chai90 ');
    type('250 chai90 t');
    expect(box()).toHaveProp('value', '90 t');
    // The phone took the change at last: from here the box reports what it shows.
    type('90 te');
    expect(box()).toHaveProp('value', '90 te');
    type('90 tea');
    expect(box()).toHaveProp('value', '90 tea');
  });

  // Seen on an iPhone simulator with three lines typed without a pause: the box still held the first line
  // when the second was saved, so it is the whole of what the box holds that has to go, not the second line.
  it('goes on keeping only the new letters through a second save the box did not empty for', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('45 samosa');
    fireEvent(box(), 'submitEditing');
    type('45 samosa6');
    type('45 samosa60');
    expect(box()).toHaveProp('value', '60');
    fireEvent(box(), 'submitEditing');
    expect(box()).toHaveProp('value', '');
    expect(screen.getByText('Saving ₹60')).toBeOnTheScreen();
    type('45 samosa601');
    expect(box()).toHaveProp('value', '1');
    type('45 samosa6015');
    expect(box()).toHaveProp('value', '15');
  });

  it('reads a word button pressed after a save as what the box holds', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    press('Add tea');
    expect(box()).toHaveProp('value', 'tea');
    type('tea ');
    expect(box()).toHaveProp('value', 'tea ');
    type('tea 2');
    expect(box()).toHaveProp('value', 'tea 2');
  });

  it('keeps only the new letters after a line put back by Undo is saved again', async () => {
    await show();
    await saveLine('250 chai');
    undo();
    await act(async () => {});
    expect(box()).toHaveProp('value', '250 chai');
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    fireEvent.press(saveButton());
    type('250 chai9');
    expect(box()).toHaveProp('value', '9');
  });

  it('takes a whole new line one letter longer than the last as it stands', async () => {
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    // Pasted, or put in by the keyboard's own suggestion: not the old line with a letter on its end.
    type('90 coffee');
    expect(box()).toHaveProp('value', '90 coffee');
  });

  it('keeps only the new letters after a line finished with a word button is saved', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await show();
    type('250');
    press('Add tea');
    expect(box()).toHaveProp('value', '250 tea');
    fireEvent.press(saveButton());
    type('250 tea9');
    expect(box()).toHaveProp('value', '9');
  });

  it('does not mistake a new line that begins like the last one for the last one', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('5');
    fireEvent.press(saveButton());
    type('5');
    expect(box()).toHaveProp('value', '5');
    type('50');
    expect(box()).toHaveProp('value', '50');
    type('50 pen');
    expect(box()).toHaveProp('value', '50 pen');
  });

  it('refreshes the notes kept on the phone after a save', async () => {
    await show();
    await waitFor(() => expect(notesApi.list).toHaveBeenCalledTimes(1));
    await saveLine('250 chai');
    await waitFor(() => expect(notesApi.list).toHaveBeenCalledTimes(2));
  });
});

describe('after a save', () => {
  it('shows "Saved ₹250 chai" with Undo, says it aloud, and Undo removes the note and gives the line back', async () => {
    await show();
    await saveLine('250 chai');
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
    expect(said).toHaveBeenCalledWith('Saved ₹250 chai');
    expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
    expect(box()).toHaveProp('value', '');

    undo();
    await waitFor(() => expect(screen.queryByText('Saved ₹250 chai')).not.toBeOnTheScreen());
    expect(notesApi.remove).toHaveBeenCalledWith('n1');
    expect(box()).toHaveProp('value', '250 chai');
  });

  it('gives a cash line back as cash', async () => {
    jest.mocked(notesApi.create).mockResolvedValue(note({ paidWith: 'CASH', amount: 40, words: 'auto' }));
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await saveLine('40 auto');
    undo();
    await waitFor(() => expect(box()).toHaveProp('value', '40 auto'));
    expect(screen.getByRole('radio', { name: 'Cash', checked: true })).toBeOnTheScreen();
  });

  it('says only the amount when the note has no words', async () => {
    jest.mocked(notesApi.create).mockResolvedValue(note({ words: '' }));
    await show();
    await saveLine('250');
    expect(screen.getByText('Saved ₹250')).toBeOnTheScreen();
    expect(said).toHaveBeenCalledWith('Saved ₹250');
  });

  it('Undo leaves a newer line in the box alone', async () => {
    await show();
    await saveLine('250 chai');
    type('90 tea');
    undo();
    await waitFor(() => expect(screen.queryByText('Saved ₹250 chai')).not.toBeOnTheScreen());
    expect(box()).toHaveProp('value', '90 tea');
  });

  it('a second press on Undo sends nothing more', async () => {
    const answer = waiting<undefined>();
    jest.mocked(notesApi.remove).mockReturnValue(answer.promise);
    await show();
    await saveLine('250 chai');
    undo();
    undo();
    await act(async () => { answer.settle(undefined); });
    expect(notesApi.remove).toHaveBeenCalledTimes(1);
  });

  it('keeps the saved line and says so when Undo fails', async () => {
    jest.mocked(notesApi.remove).mockRejectedValueOnce(new Error('offline'));
    await show();
    await saveLine('250 chai');
    undo();
    expect(await screen.findByText('Not removed. Try again.')).toBeOnTheScreen();
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
    expect(box()).toHaveProp('value', '');
    undo();
    await waitFor(() => expect(screen.queryByText('Saved ₹250 chai')).not.toBeOnTheScreen());
    expect(screen.queryByText('Not removed. Try again.')).toBeNull();
  });

  it('treats a note the server no longer has as undone', async () => {
    jest.mocked(notesApi.remove).mockRejectedValueOnce(refused(404, 'Note not found.'));
    await show();
    await saveLine('250 chai');
    undo();
    await waitFor(() => expect(screen.queryByText('Saved ₹250 chai')).not.toBeOnTheScreen());
    expect(screen.queryByText('Not removed. Try again.')).toBeNull();
    expect(box()).toHaveProp('value', '250 chai');
  });

  it('keeps the last two saved lines', async () => {
    jest.mocked(notesApi.create)
      .mockResolvedValueOnce(note({ id: 'n1', amount: 10, words: 'one' }))
      .mockResolvedValueOnce(note({ id: 'n2', amount: 20, words: 'two' }))
      .mockResolvedValueOnce(note({ id: 'n3', amount: 30, words: 'three' }));
    await show();
    await saveLine('10 one');
    await saveLine('20 two');
    await saveLine('30 three');
    expect(screen.queryByText('Saved ₹10 one')).toBeNull();
    expect(screen.getByText('Saved ₹20 two')).toBeOnTheScreen();
    expect(screen.getByText('Saved ₹30 three')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo ₹30 three' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo ₹20 two' })).toBeOnTheScreen();
  });

  // A line sent again under its old key, after its note was removed somewhere else: there is no note, and
  // the person took it away, so nothing is shown and nothing waits.
  it('shows nothing for a save the server says was already removed', async () => {
    jest.mocked(notesApi.create).mockResolvedValueOnce(note({ removed: true, words: '' }));
    await show();
    await saveLine('250 chai');
    expect(screen.queryByText(/^Saved/)).toBeNull();
    expect(screen.queryByText(/^Saving/)).toBeNull();
    expect(screen.queryByText(/^Not saved/)).toBeNull();
    expect(said).not.toHaveBeenCalled();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
    expect(box()).toHaveProp('value', '');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
    expect(await loadUnsent()).toEqual([]);
  });
});

describe('when saving fails', () => {
  // The line does not go back into the box: the next line may already be on its way into it, and the two
  // would run together. It waits in a row of its own, with the key it was sent under.
  it('keeps the line in a row of its own and says so, and Try again is the same save', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await saveLine('250 chai');
    expect(screen.getByText(NOT_SAVED)).toBeOnTheScreen();
    expect(said).toHaveBeenCalledWith(NOT_SAVED);
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
    expect(box()).toHaveProp('value', '');
    expect(screen.queryByText(/^Saved/)).toBeNull();
    expect(screen.queryByText(/^Saving/)).toBeNull();

    press('Try again, ₹250 chai');
    expect(screen.getByText('Saving ₹250 chai')).toBeOnTheScreen();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(async () => {});
    expect(notesApi.create).toHaveBeenCalledTimes(2);
    expect(sent(1)).toEqual(sent(0));
    expect(sent(1)).toMatchObject({ amount: 250, words: 'chai', paidWith: 'CASH' });
    expect(screen.queryByText('Not saved ₹250 chai')).toBeNull();
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  it('leaves the line being typed alone', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('90 tea');
    await act(async () => { answer.fail(new Error('offline')); });
    expect(box()).toHaveProp('value', '90 tea');
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
    press('Try again, ₹250 chai');
    await act(async () => {});
    expect(box()).toHaveProp('value', '90 tea');
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  it('a second press on Try again sends nothing more', async () => {
    const second = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(second.promise);
    await show();
    await saveLine('250 chai');
    // Twice before the screen has drawn the first press.
    act(() => {
      const again = screen.getByRole('button', { name: 'Try again, ₹250 chai' });
      fireEvent.press(again);
      fireEvent.press(again);
    });
    expect(screen.queryByRole('button', { name: 'Try again, ₹250 chai' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit, ₹250 chai' })).toBeNull();
    await act(async () => { second.settle(note()); });
    expect(notesApi.create).toHaveBeenCalledTimes(2);
  });

  it('a line that fails again waits again', async () => {
    jest.mocked(notesApi.create).mockRejectedValue(new Error('offline'));
    await show();
    await saveLine('250 chai');
    press('Try again, ₹250 chai');
    await act(async () => {});
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
    expect(screen.getByText(NOT_SAVED)).toBeOnTheScreen();
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
  });

  it('Edit puts the line back in the box as it was paid, and its row goes', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    expect(box()).toHaveProp('value', '250 chai');
    expect(screen.getByRole('radio', { name: 'Cash' })).toBeChecked();
    expect(screen.queryByText('Not saved ₹250 chai')).toBeNull();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    await act(async () => {});
    expect(await loadUnsent()).toEqual([]);
    // Kept with the key it was sent under and its day, so closing the screen now does not lose them.
    expect(await loadDraft()).toEqual({
      text: '250 chai', paidWith: 'CASH', given: { key: sent(0).idempotencyKey, noteDate: todayForNote(), changed: false },
    });
  });

  it('a line put back is the same save after the screen was closed and opened again', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout'));
    const first = await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await act(async () => {});
    first.unmount();
    await show();
    await waitFor(() => expect(box()).toHaveProp('value', '250 chai'));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(await loadDraft()).toBeNull();
  });

  it('a line put back, changed after the screen was opened again, changes the note its first sending made', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(note());
    jest.mocked(notesApi.update).mockResolvedValueOnce(note({ amount: 260 }));
    const first = await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await act(async () => {});
    first.unmount();
    await show();
    await waitFor(() => expect(box()).toHaveProp('value', '250 chai'));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await saveLine('260 chai');
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(notesApi.update).toHaveBeenCalledWith('n1', expect.objectContaining({ amount: 260, words: 'chai' }));
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
  });

  // The phone was closed between taking the line out of the kept ones and keeping it with the box: it is
  // in both. The kept one is sent as the screen opens; the one in the box is then a line of its own.
  it('a line in the box whose key a kept line still has is a new save', async () => {
    await saveUnsent([{ key: 'k1', line: '250 chai', paidWith: 'CASH', noteDate: DAY_BEFORE }]);
    await saveDraft('250 chai', 'CASH', { key: 'k1', noteDate: DAY_BEFORE, changed: false });
    await show();
    await waitFor(() => expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen());
    expect(box()).toHaveProp('value', '250 chai');
    expect(screen.getByText('Today')).toBeOnTheScreen();
    expect(await loadDraft()).toEqual({ text: '250 chai', paidWith: 'CASH' });
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(0).idempotencyKey).toBe('k1');
    expect(sent(1).idempotencyKey).not.toBe('k1');
    expect(sent(1)).toMatchObject({ noteDate: todayForNote() });
  });

  it('a line put back and then wiped from the box takes its key with it', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout'));
    const first = await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    type('');
    await act(async () => {});
    expect(await loadDraft()).toBeNull();
    first.unmount();
    await show();
    await waitFor(() => expect(saveButton()).toBeDefined());
    await saveLine('90 tea');
    expect(sent(1).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  it('a line put back and saved as it was is the same save', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  it('the same line typed again after a put-back line was saved is a new note', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    await saveLine('250 chai');
    expect(sent(2).idempotencyKey).not.toBe(sent(1).idempotencyKey);
  });

  it('a new save clears the last "Not saved"', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline')).mockReturnValue(waiting<QuickNote>().promise);
    await show();
    await saveLine('250 chai');
    expect(screen.getByText(NOT_SAVED)).toBeOnTheScreen();
    type('90 tea');
    fireEvent.press(saveButton());
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  // "Not saved" can be wrong in one way: the server kept the note and its answer never arrived. A line
  // put back and changed therefore goes under the key it had, so that note is found and not made twice.
  it('a line put back and changed goes under the key it had', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(note({ amount: 260 }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(sent(1)).toMatchObject({ amount: 260, words: 'chai' });
    // The server answered with what was sent: it had no earlier note, and nothing is left to change.
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
  });

  it('a line put back and paid another way goes under the key it had', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(note({ paidWith: 'CASH' }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(1)).toMatchObject({ paidWith: 'CASH' });
    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(notesApi.update).not.toHaveBeenCalled();
  });

  it('a line put back and changed changes the note its first sending made, when the server had kept it', async () => {
    // The first answer is lost; the second finds the note the first sending made, as it was typed then.
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(note());
    jest.mocked(notesApi.update).mockResolvedValueOnce(note({ amount: 260 }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    expect(notesApi.create).toHaveBeenCalledTimes(2);
    expect(notesApi.update).toHaveBeenCalledTimes(1);
    expect(notesApi.update).toHaveBeenCalledWith('n1', { amount: 260, words: 'chai', paidWith: 'BANK', noteDate: todayForNote() });
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
    expect(screen.queryByText(/250 chai/)).not.toBeOnTheScreen();
    expect(await loadUnsent()).toEqual([]);
  });

  it('a line put back and changed is "Not saved" when that change fails, and "Try again" finishes it', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout')).mockResolvedValue(note());
    jest.mocked(notesApi.update).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(note({ amount: 260 }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    expect(screen.getByText('Not saved ₹260 chai')).toBeOnTheScreen();
    expect(screen.queryByText(/^Saved/)).not.toBeOnTheScreen();
    expect((await loadUnsent()).map((line) => line.line)).toEqual(['260 chai']);
    press('Try again, ₹260 chai');
    await act(async () => {});
    expect(notesApi.update).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
    expect(await loadUnsent()).toEqual([]);
  });

  it('a line put back and changed is a new note when the one its first sending made has been removed since', async () => {
    jest.mocked(notesApi.create)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(note({ removed: true, words: '' }))
      .mockResolvedValueOnce(note({ id: 'n9', amount: 260 }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    expect(notesApi.create).toHaveBeenCalledTimes(3);
    expect(sent(2)).toMatchObject({ amount: 260, words: 'chai' });
    expect(sent(2).idempotencyKey).not.toBe(sent(0).idempotencyKey);
    expect(notesApi.update).not.toHaveBeenCalled();
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
    expect(await loadUnsent()).toEqual([]);
  });

  it('a changed line that failed, put back once more and saved as it is, still changes that note', async () => {
    jest.mocked(notesApi.create)
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(note());
    jest.mocked(notesApi.update).mockResolvedValueOnce(note({ amount: 260 }));
    await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    press('Edit, ₹260 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(2).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(notesApi.update).toHaveBeenCalledWith('n1', expect.objectContaining({ amount: 260, words: 'chai' }));
    expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen();
  });

  it('a changed line kept from an earlier visit still finds the note its first sending made', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('offline'));
    const first = await show();
    await saveLine('250 chai');
    press('Edit, ₹250 chai');
    await saveLine('260 chai');
    expect(screen.getByText('Not saved ₹260 chai')).toBeOnTheScreen();
    first.unmount();
    // The next visit: the server has the note as it was first typed.
    jest.mocked(notesApi.create).mockResolvedValueOnce(note());
    jest.mocked(notesApi.update).mockResolvedValueOnce(note({ amount: 260 }));
    await show();
    await waitFor(() => expect(screen.getByText('Saved ₹260 chai')).toBeOnTheScreen());
    expect(notesApi.update).toHaveBeenCalledWith('n1', expect.objectContaining({ amount: 260, words: 'chai' }));
  });

  it('Edit waits while the box holds another line', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    await saveLine('250 chai');
    type('90 tea');
    expect(screen.getByRole('button', { name: 'Edit, ₹250 chai' })).toBeDisabled();
    press('Edit, ₹250 chai');
    expect(box()).toHaveProp('value', '90 tea');
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
  });

  it('the same line typed again after a save is a new note', async () => {
    await show();
    await saveLine('250 chai');
    await saveLine('250 chai');
    expect(sent(1).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  // Two cups of chai, typed one after the other before the server has answered for the first.
  it('the same line typed again while the first is on its way is a second note', async () => {
    const first = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(first.promise).mockResolvedValueOnce(note({ id: 'n2' }));
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('250 chai');
    fireEvent.press(saveButton());
    expect(screen.getAllByText('Saving ₹250 chai')).toHaveLength(2);
    await act(async () => { first.settle(note()); });
    await waitFor(() => expect(notesApi.create).toHaveBeenCalledTimes(2));
    expect(sent(1).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  it('lets three lines wait and keeps a fourth in the box, saying why', async () => {
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await show();
    for (const line of ['10 a', '20 b', '30 c']) {
      type(line);
      fireEvent.press(saveButton());
    }
    type('40 d');
    fireEvent.press(saveButton());
    expect(box()).toHaveProp('value', '40 d');
    expect(screen.getByText(GO_FIRST)).toBeOnTheScreen();
    expect(said).toHaveBeenCalledWith(GO_FIRST);
    expect(screen.queryByText('Saving ₹40 d')).toBeNull();
    await act(async () => {});
    expect((await loadUnsent()).map((kept) => kept.line)).toEqual(['10 a', '20 b', '30 c']);
    expect(await loadDraft()).toEqual({ text: '40 d', paidWith: 'BANK' });
  });

  it('says why when the notes are full', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(refused(409, LIMIT));
    await show();
    await saveLine('250 chai');
    expect(screen.getByText(`Not saved. ${LIMIT}`)).toBeOnTheScreen();
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
  });

  it('gives the server\'s reason when it refuses the note', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(refused(400, 'Choose a date within the last year.'));
    await show();
    await saveLine('250 chai');
    expect(screen.getByText('Not saved. Choose a date within the last year.')).toBeOnTheScreen();
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
  });

  it('says only that it was not saved when the server fails without a reason of its own', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce({ isAxiosError: true, response: { status: 500, data: { message: 'Internal error' } } });
    await show();
    await saveLine('250 chai');
    expect(screen.getByText(NOT_SAVED)).toBeOnTheScreen();
  });

  it('closes when the server says quick notes are off now, and keeps the line for later', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(refused(404, 'Quick notes are not available.'));
    await show();
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
    await saveLine('250 chai');
    await waitFor(() => expect(mockNav.goBack).toHaveBeenCalledTimes(1));
    expect((await loadUnsent()).map((kept) => kept.line)).toEqual(['250 chai']);
  });
});

describe('lines that are not notes yet', () => {
  const kept = (over: Partial<UnsentNote> = {}): UnsentNote => (
    { key: 'k1', line: '250 chai', paidWith: 'CASH', noteDate: DAY_BEFORE, ...over }
  );

  it('keeps a line on the phone from the press until the server has it', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    type('250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(await loadUnsent()).toEqual([{ key: sent().idempotencyKey, line: '250 chai', paidWith: 'CASH', noteDate: todayForNote() }]);
    expect(await loadDraft()).toBeNull();
    await act(async () => { answer.settle(note({ paidWith: 'CASH' })); });
    expect(await loadUnsent()).toEqual([]);
  });

  it('keeps a line that failed', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await show();
    await saveLine('250 chai');
    expect((await loadUnsent()).map((line) => line.line)).toEqual(['250 chai']);
  });

  // Type, Return, close: the answer comes after the screen has gone.
  it('forgets a line whose save lands after the screen has closed', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    const shown = await show();
    type('250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    shown.unmount();
    await act(async () => { answer.settle(note()); });
    expect(await loadUnsent()).toEqual([]);
  });

  it('keeps a line whose save fails after the screen has closed', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    const shown = await show();
    type('250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    shown.unmount();
    await act(async () => { answer.fail(new Error('offline')); });
    expect((await loadUnsent()).map((line) => line.line)).toEqual(['250 chai']);
  });

  it('sends a kept line again on opening, under its own key, as it was paid and dated the day it was typed', async () => {
    await saveUnsent([kept()]);
    await show();
    await waitFor(() => expect(notesApi.create).toHaveBeenCalledTimes(1));
    expect(sent()).toEqual({ amount: 250, words: 'chai', paidWith: 'CASH', noteDate: DAY_BEFORE, idempotencyKey: 'k1' });
    await waitFor(() => expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen());
    expect(await loadUnsent()).toEqual([]);
  });

  it('shows a kept line that fails again as not saved, without saying so aloud each time the screen opens', async () => {
    jest.mocked(notesApi.create).mockRejectedValue(new Error('offline'));
    await saveUnsent([kept(), kept({ key: 'k2', line: '90 tea' })]);
    await show();
    await waitFor(() => expect(screen.getByText('Not saved ₹90 tea')).toBeOnTheScreen());
    expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen();
    expect(said).not.toHaveBeenCalled();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(await loadUnsent()).toHaveLength(2);
    expect(box()).toHaveProp('value', '');
  });

  it('a kept line put back and saved as it was keeps its key and the day it was typed', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await saveUnsent([kept()]);
    await show();
    await waitFor(() => expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen());
    press('Edit, ₹250 chai');
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(1)).toEqual(sent(0));
    expect(sent(1)).toMatchObject({ noteDate: DAY_BEFORE, idempotencyKey: 'k1', paidWith: 'CASH' });
  });

  it('counts kept lines towards the three that may wait', async () => {
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await saveUnsent([kept(), kept({ key: 'k2', line: '90 tea' }), kept({ key: 'k3', line: '15 pen' })]);
    await show();
    await waitFor(() => expect(screen.getByText('Saving ₹250 chai')).toBeOnTheScreen());
    type('40 d');
    fireEvent.press(saveButton());
    expect(box()).toHaveProp('value', '40 d');
    expect(screen.getByText(GO_FIRST)).toBeOnTheScreen();
  });

  it('drops a kept line that no longer reads as a note', async () => {
    await saveUnsent([kept({ line: 'chai' }), kept({ key: 'k2', line: '90 tea' })]);
    await show();
    await waitFor(() => expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen());
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ amount: 90, words: 'tea', idempotencyKey: 'k2' });
    expect(await loadUnsent()).toEqual([]);
  });

  // Until the kept lines have been read the screen cannot know how many are waiting, so it cannot know
  // whether the phone has room to keep one more. A line is not taken before then: it stays in the box.
  it('takes no line in the instant the screen opens, before the kept lines have been read', async () => {
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await saveUnsent([kept()]);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(tree(false));
    type('40 d');
    expect(saveButton()).toBeDisabled();
    fireEvent(box(), 'submitEditing');
    expect(box()).toHaveProp('value', '40 d');
    expect(screen.queryByText('Saving ₹40 d')).not.toBeOnTheScreen();
    // Read: now it is taken, after the kept one.
    await waitFor(() => expect(saveButton()).toBeEnabled());
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(box()).toHaveProp('value', '');
    expect((await loadUnsent()).map((line) => line.line)).toEqual(['250 chai', '40 d']);
  });

  it('never lets more wait than three, however early the press', async () => {
    jest.mocked(notesApi.create).mockReturnValue(waiting<QuickNote>().promise);
    await saveUnsent([kept(), kept({ key: 'k2', line: '90 tea' }), kept({ key: 'k3', line: '15 pen' })]);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(tree(false));
    type('40 d');
    fireEvent(box(), 'submitEditing');
    await waitFor(() => expect(screen.getByText('Saving ₹15 pen')).toBeOnTheScreen());
    await act(async () => {});
    expect((await loadUnsent()).map((line) => line.line)).toEqual(['250 chai', '90 tea', '15 pen']);
    fireEvent.press(saveButton());
    expect(box()).toHaveProp('value', '40 d');
    expect(screen.getByText(GO_FIRST)).toBeOnTheScreen();
  });

  it('takes no line for as long as the phone has not answered for its kept lines', async () => {
    jest.spyOn(SecureStore, 'getItemAsync').mockImplementation((key) => (
      key.startsWith('quick_note_unsent_') ? new Promise<string | null>(() => {}) : Promise.resolve(stored.get(key) ?? null)
    ));
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(tree(false));
    await act(async () => {});
    type('40 d');
    expect(saveButton()).toBeDisabled();
    fireEvent(box(), 'submitEditing');
    await act(async () => {});
    expect(box()).toHaveProp('value', '40 d');
    expect(notesApi.create).not.toHaveBeenCalled();
    // The line is not lost: it is kept with the box.
    expect(await loadDraft()).toEqual({ text: '40 d', paidWith: 'BANK' });
  });
});

describe('"See all"', () => {
  const seeAll = () => screen.queryByRole('button', { name: 'See all' });

  it('is not offered while there is no note to see', async () => {
    await show();
    expect(seeAll()).toBeNull();
  });

  it('opens Your notes, which closes the typing screen', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old' })], total: 250, count: 1 });
    await show();
    await waitFor(() => expect(seeAll()).toBeOnTheScreen());
    fireEvent.press(seeAll()!);
    expect(mockNav.navigate).toHaveBeenCalledTimes(1);
    expect(mockNav.navigate).toHaveBeenCalledWith('More', { screen: 'Notes', initial: false });
  });

  it('is offered once a note is saved in this visit, before the notes have been read again', async () => {
    await show();
    jest.mocked(notesApi.list).mockReturnValue(new Promise(() => {}));
    await saveLine('250 chai');
    expect(seeAll()).toBeOnTheScreen();
  });

  it('stays with the box, out of the part that scrolls', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old' })], total: 250, count: 1 });
    await show();
    await waitFor(() => expect(seeAll()).toBeOnTheScreen());
    expect(within(screen.getByTestId('quick-note-scrolls')).queryByRole('button', { name: 'See all' })).toBeNull();
  });
});

// Back Tap is an iPhone setting, so the page that explains it is offered on iPhone only.
describe('"Open this faster"', () => {
  const originalOS = Platform.OS;
  afterEach(() => { Platform.OS = originalOS; });
  const faster = () => screen.queryByRole('button', { name: 'Open this faster' });

  it('opens the Back Tap page on an iPhone, which closes the typing screen', async () => {
    Platform.OS = 'ios';
    await show();
    fireEvent.press(faster()!);
    expect(mockNav.navigate).toHaveBeenCalledTimes(1);
    expect(mockNav.navigate).toHaveBeenCalledWith('More', { screen: 'QuickNoteShortcut', initial: false });
  });

  it('is not offered on Android', async () => {
    Platform.OS = 'android';
    await show();
    expect(faster()).toBeNull();
  });

  it('stays with the box, out of the part that scrolls, beside "See all"', async () => {
    Platform.OS = 'ios';
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old' })], total: 250, count: 1 });
    await show();
    await waitFor(() => expect(screen.getByRole('button', { name: 'See all' })).toBeOnTheScreen());
    expect(faster()).toBeOnTheScreen();
    expect(within(screen.getByTestId('quick-note-scrolls')).queryByRole('button', { name: 'Open this faster' })).toBeNull();
    expect(within(screen.getByTestId('quick-note-links')).getAllByRole('button').map((b) => b.props.accessibilityLabel))
      .toEqual(['See all', 'Open this faster']);
  });
});

describe('the half-typed line', () => {
  it('offers back a half-typed line and how it was paid', async () => {
    await saveDraft('120 auto', 'CASH');
    await show();
    expect(box()).toHaveProp('value', '120 auto');
    expect(screen.getByRole('radio', { name: 'Cash', checked: true })).toBeOnTheScreen();
  });

  it('keeps every change, and forgets the line once it is saved', async () => {
    await show();
    type('90 tea');
    await act(async () => {});
    expect(await loadDraft()).toEqual({ text: '90 tea', paidWith: 'BANK' });
    fireEvent.press(screen.getByRole('radio', { name: 'Cash' }));
    await act(async () => {});
    expect(await loadDraft()).toEqual({ text: '90 tea', paidWith: 'CASH' });
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(await loadDraft()).toBeNull();
  });

  it('keeps the line being typed, and the one on its way apart from it', async () => {
    const answer = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValue(answer.promise);
    await show();
    type('250 chai');
    fireEvent.press(saveButton());
    type('90 tea');
    await act(async () => {});
    expect(await loadDraft()).toEqual({ text: '90 tea', paidWith: 'BANK' });
    expect((await loadUnsent()).map((kept) => kept.line)).toEqual(['250 chai']);
  });

  it('does not put a stored line over one already being typed', async () => {
    await saveDraft('120 auto', 'CASH');
    const reading = waiting<string | null>();
    jest.mocked(SecureStore.getItemAsync).mockReturnValueOnce(reading.promise);
    await show();
    type('5 pen');
    await act(async () => {});
    // Nothing is written, or cleared, before the stored line has been read: the one write is this test's own.
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
    await act(async () => { reading.settle(stored.get('quick_note_draft') ?? null); });
    expect(box()).toHaveProp('value', '5 pen');
    expect(screen.getByRole('radio', { name: 'Bank or card', checked: true })).toBeOnTheScreen();
    expect(await loadDraft()).toEqual({ text: '5 pen', paidWith: 'BANK' });
  });
});

describe('writing the half-typed line', () => {
  it('writes nothing more once the screen has gone, so a line cleared at sign-out is not put back', async () => {
    const shown = await show();
    const writing = waiting<void>();
    jest.mocked(SecureStore.setItemAsync).mockReturnValueOnce(writing.promise);
    type('5 p');
    await act(async () => {});
    type('5 pen');
    await act(async () => {});
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    shown.unmount();
    await act(async () => { writing.settle(); });
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  });

  it('writes one change after another, so an older one never lands last', async () => {
    await show();
    const writing = waiting<void>();
    jest.mocked(SecureStore.setItemAsync).mockReturnValueOnce(writing.promise);
    type('5 p');
    await act(async () => {});
    type('5 pen');
    await act(async () => {});
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    await act(async () => { writing.settle(); });
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
    expect(await loadDraft()).toEqual({ text: '5 pen', paidWith: 'BANK' });
  });
});

describe('words used before', () => {
  it('adds a word used before with one tap', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ words: 'chai' }), note({ id: 'n2', words: 'auto' })], total: 500, count: 2 });
    await show();
    await screen.findByRole('button', { name: 'Add chai' });
    type('40');
    press('Add chai');
    expect(box()).toHaveProp('value', '40 chai');
    press('Add auto');
    expect(box()).toHaveProp('value', '40 chai auto');
  });

  it('starts the line with the word when the box is empty', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ words: 'chai' })], total: 250, count: 1 });
    await show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add chai' }));
    expect(box()).toHaveProp('value', 'chai');
  });

  it('adds no word that would make the line longer than the box takes', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ words: 'chai' })], total: 250, count: 1 });
    await show();
    const add = await screen.findByRole('button', { name: 'Add chai' });
    const full = `250 ${'x'.repeat(492)}`;
    expect(box()).toHaveProp('maxLength', 500);
    type(full);
    fireEvent.press(add);
    expect(box()).toHaveProp('value', full);
    type(full.slice(0, 495));
    fireEvent.press(add);
    expect(box()).toHaveProp('value', `${full.slice(0, 495)} chai`);
  });

  it('shows no words to someone with no notes yet', async () => {
    await show();
    await waitFor(() => expect(notesApi.list).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();
  });
});

describe('the keyboard', () => {
  it('goes to the box on opening', async () => {
    await show();
    expect(mockFocus).toHaveBeenCalled();
  });

  it('does not focus the box while the lock covers the app, and does once it lifts', async () => {
    const shown = await show(true);
    expect(mockFocus).not.toHaveBeenCalled();
    shown.rerender(tree(false));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('puts the keyboard away when the lock comes down over the screen, so a PIN is never typed into the box', async () => {
    const shown = await show();
    expect(mockBlur).not.toHaveBeenCalled();
    shown.rerender(tree(true));
    await act(async () => {});
    expect(mockBlur).toHaveBeenCalledTimes(1);
    mockFocus.mockClear();
    shown.rerender(tree(false));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  // Seen on an iPhone simulator: the Shortcut's link reached the app a moment before the app locked,
  // so the screen opened and took the keyboard; the lock came down and put it away; and about a tenth
  // of a second later the box had the keyboard again, over the lock's own number pad, with nothing in
  // this screen having asked for it.
  it('gives the keyboard straight back if the box takes it while the lock covers the app', async () => {
    const shown = await show();
    shown.rerender(tree(true));
    await act(async () => {});
    mockBlur.mockClear();

    act(() => box().props.onFocus());

    expect(mockBlur).toHaveBeenCalledTimes(1);
  });

  it('keeps the keyboard when the box takes it with no lock over the app', async () => {
    await show();

    act(() => box().props.onFocus());

    expect(mockBlur).not.toHaveBeenCalled();
  });

  it('cannot be typed in while the lock covers the app, and can once it lifts', async () => {
    const shown = await show(true);
    expect(box()).toHaveProp('editable', false);
    shown.rerender(tree(false));
    await act(async () => {});
    expect(box()).toHaveProp('editable', true);
  });

  it('goes to the box again when the screen is opened while it is already open', async () => {
    mockParams = { nonce: 1 };
    const shown = await show();
    mockFocus.mockClear();
    mockParams = { nonce: 2 };
    shown.rerender(tree(false));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });
});

// Seen on an Android emulator, with the keyboard's own state read from the system each time. Asking for
// the keyboard as the screen opened from the quick-actions tile did not bring it: the box counted as
// focused and no keyboard came. Asked again once the screen had finished sliding in, it came. And a box
// that still held the focus after the back button had put the keyboard away was not given it by being
// asked again, until it had let go of the focus first.
describe('the keyboard on Android', () => {
  const originalOS = Platform.OS;
  let up: jest.SpyInstance;
  beforeEach(() => {
    Platform.OS = 'android';
    up = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  });
  afterEach(() => {
    Platform.OS = originalOS;
    up.mockRestore();
  });

  it('asks again once the screen has slid in, when the keyboard has not come', async () => {
    await show();
    mockFocus.mockClear();

    slidIn();

    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('does not ask again once the screen has slid in when the keyboard is up', async () => {
    await show();
    mockFocus.mockClear();
    up.mockReturnValue(true);

    slidIn();

    expect(mockFocus).not.toHaveBeenCalled();
    expect(mockBlur).not.toHaveBeenCalled();
  });

  it('does not ask when the screen has slid away', async () => {
    await show();
    mockFocus.mockClear();

    slidOut();

    expect(mockFocus).not.toHaveBeenCalled();
  });

  it('does not ask once the screen has slid in while the lock covers the app', async () => {
    await show(true);

    slidIn();

    expect(mockFocus).not.toHaveBeenCalled();
  });

  it('does not ask once the screen has slid in when quick notes are switched off', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
    await show();
    mockFocus.mockClear();

    slidIn();

    expect(mockFocus).not.toHaveBeenCalled();
  });

  it('stops listening for the slide when the screen goes', async () => {
    const shown = await show();
    shown.unmount();

    expect(mockHeard.transitionEnd ?? []).toHaveLength(0);
  });

  it('lets go of the focus first when the box holds it with no keyboard, then asks', async () => {
    mockParams = { nonce: 1 };
    const shown = await show();
    mockFocus.mockClear();
    mockBlur.mockClear();
    mockIsFocused.mockReturnValue(true);

    mockParams = { nonce: 2 };
    shown.rerender(tree(false));
    await act(async () => {});

    expect(mockBlur).toHaveBeenCalledTimes(1);
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(mockBlur.mock.invocationCallOrder[0]).toBeLessThan(mockFocus.mock.invocationCallOrder[0]);
  });

  it('keeps the focus when the box holds it and the keyboard is up', async () => {
    mockParams = { nonce: 1 };
    const shown = await show();
    mockBlur.mockClear();
    mockIsFocused.mockReturnValue(true);
    up.mockReturnValue(true);

    mockParams = { nonce: 2 };
    shown.rerender(tree(false));
    await act(async () => {});

    expect(mockBlur).not.toHaveBeenCalled();
  });

  // Seen on the same emulator: after a lock that came down over the open screen with the keyboard up,
  // the box was asked as the lock lifted, counted as focused, and no keyboard came. Asked again 0.4 of a
  // second later, it came.
  describe('asking again when the keyboard has not come', () => {
    let rose: (() => void)[];
    let add: jest.SpyInstance;
    beforeEach(() => {
      jest.useFakeTimers();
      rose = [];
      add = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, fn) => {
        if (name === 'keyboardDidShow') rose.push(fn as () => void);
        return { remove: () => { rose = rose.filter((one) => one !== fn); } } as never;
      });
    });
    afterEach(() => {
      add.mockRestore();
      jest.useRealTimers();
    });
    const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

    it('asks again a moment later, and once more after that, then stops', async () => {
      await show();
      expect(mockFocus).toHaveBeenCalledTimes(1);

      wait(399);
      expect(mockFocus).toHaveBeenCalledTimes(1);
      wait(1);
      expect(mockFocus).toHaveBeenCalledTimes(2);
      wait(600);
      expect(mockFocus).toHaveBeenCalledTimes(3);
      wait(10_000);
      expect(mockFocus).toHaveBeenCalledTimes(3);
    });

    it('lets go of the focus first each time it asks again, since the box counts as focused by then', async () => {
      await show();
      mockIsFocused.mockReturnValue(true);
      mockBlur.mockClear();

      wait(400);

      expect(mockBlur).toHaveBeenCalledTimes(1);
      expect(mockBlur.mock.invocationCallOrder[0]).toBeLessThan(mockFocus.mock.invocationCallOrder[1]);
    });

    it('does not ask again once the keyboard has come, even if the person then puts it away', async () => {
      await show();
      mockFocus.mockClear();
      act(() => rose.forEach((risen) => risen()));

      wait(10_000);

      expect(mockFocus).not.toHaveBeenCalled();
    });

    it('does not ask again when the keyboard was already up', async () => {
      up.mockReturnValue(true);
      await show();
      mockFocus.mockClear();
      up.mockReturnValue(false);

      wait(10_000);

      expect(mockFocus).not.toHaveBeenCalled();
    });

    it('does not ask again once the lock has come down', async () => {
      const shown = await show();
      mockFocus.mockClear();
      shown.rerender(tree(true));
      await act(async () => {});

      wait(10_000);

      expect(mockFocus).not.toHaveBeenCalled();
    });

    it('does not ask again once the screen has gone', async () => {
      const shown = await show();
      mockFocus.mockClear();
      shown.unmount();

      wait(10_000);

      expect(mockFocus).not.toHaveBeenCalled();
    });

    it('starts over when the lock lifts', async () => {
      const shown = await show(true);
      wait(10_000);
      expect(mockFocus).not.toHaveBeenCalled();

      shown.rerender(tree(false));
      await act(async () => {});
      expect(mockFocus).toHaveBeenCalledTimes(1);
      wait(400);
      expect(mockFocus).toHaveBeenCalledTimes(2);
    });

    it('never asks again on an iPhone', async () => {
      Platform.OS = 'ios';
      await show();
      mockFocus.mockClear();

      wait(10_000);

      expect(mockFocus).not.toHaveBeenCalled();
    });
  });

  it('leaves an iPhone as it was: no letting go first, and no asking again after the slide', async () => {
    Platform.OS = 'ios';
    mockParams = { nonce: 1 };
    const shown = await show();
    mockFocus.mockClear();
    mockBlur.mockClear();
    mockIsFocused.mockReturnValue(true);

    slidIn();
    expect(mockFocus).not.toHaveBeenCalled();

    mockParams = { nonce: 2 };
    shown.rerender(tree(false));
    await act(async () => {});
    expect(mockBlur).not.toHaveBeenCalled();
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });
});

// Seen on an iPhone simulator: the link arrived while a sheet was open. A sheet is drawn above every
// screen, so the typing screen opened underneath it, the keyboard rose over the sheet, and anything
// typed went into a box nobody could see.
describe('under a sheet', () => {
  const underSheet = (sheet: boolean, opened = true) => (
    <View>
      {opened ? tree(false) : null}
      <AppModal visible={sheet}><Text>a sheet</Text></AppModal>
    </View>
  );
  // The sheet is there first, as it was on the phone, and the screen opens after it.
  async function showUnderSheet(sheet: boolean) {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const shown = render(underSheet(sheet, false));
    shown.rerender(underSheet(sheet));
    await act(async () => {});
    return shown;
  }

  it('does not take the keyboard while a sheet is over the app, and does once the sheet is gone', async () => {
    const shown = await showUnderSheet(true);
    expect(mockFocus).not.toHaveBeenCalled();
    shown.rerender(underSheet(false));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('cannot be typed in while a sheet is over the app, and can once the sheet is gone', async () => {
    const shown = await showUnderSheet(true);
    expect(box()).toHaveProp('editable', false);
    shown.rerender(underSheet(false));
    await act(async () => {});
    expect(box()).toHaveProp('editable', true);
  });

  it('gives the keyboard straight back if the box takes it while a sheet is over the app', async () => {
    await showUnderSheet(true);
    mockBlur.mockClear();

    act(() => box().props.onFocus());

    expect(mockBlur).toHaveBeenCalledTimes(1);
  });

  it('puts the keyboard away when a sheet opens over the screen, and takes it back after', async () => {
    const shown = await showUnderSheet(false);
    expect(mockBlur).not.toHaveBeenCalled();
    shown.rerender(underSheet(true));
    await act(async () => {});
    expect(mockBlur).toHaveBeenCalledTimes(1);
    mockFocus.mockClear();
    shown.rerender(underSheet(false));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });
});

describe('the switch', () => {
  it('closes itself when quick notes are off', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
    await show();
    await waitFor(() => expect(mockNav.goBack).toHaveBeenCalledTimes(1));
    expect(screen.queryByPlaceholderText('250 chai')).toBeNull();
    expect(notesApi.list).not.toHaveBeenCalled();
  });

  it('stays open when the plan could not be read, so the line is at least kept', async () => {
    jest.mocked(entitlementsApi.mine).mockRejectedValue(new Error('offline'));
    await show();
    expect(box()).toBeOnTheScreen();
    expect(mockNav.goBack).not.toHaveBeenCalled();
    type('250 chai');
    await act(async () => {});
    expect(await loadDraft()).toEqual({ text: '250 chai', paidWith: 'BANK' });
  });
});

// A line waits its turn behind the one before it, and a request may take half a minute to give up. The
// screen can be gone by then, and so can the session it was typed in: a request reads whichever session
// the phone has at the moment it is sent.
describe('a line still waiting after the screen has gone', () => {
  it('is not sent once the kept lines have been cleared, as the end of a session clears them', async () => {
    const first = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(first.promise);
    const shown = await show();
    await saveLine('250 chai');
    await saveLine('40 samosa');
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    shown.unmount();
    await clearDraft();
    await act(async () => { first.fail(new Error('Network Error')); });
    await act(async () => {});
    expect(notesApi.create).toHaveBeenCalledTimes(1);
  });

  it('is still sent when the screen was only closed', async () => {
    const first = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(first.promise);
    const shown = await show();
    await saveLine('250 chai');
    await saveLine('40 samosa');
    shown.unmount();
    await act(async () => { first.settle(note()); });
    await waitFor(() => expect(notesApi.create).toHaveBeenCalledTimes(2));
    expect(sent(1)).toMatchObject({ amount: 40, words: 'samosa' });
    await waitFor(async () => expect(await loadUnsent()).toEqual([]));
  });

  it('says nothing aloud about a save that is answered after the screen has gone', async () => {
    const first = waiting<QuickNote>();
    jest.mocked(notesApi.create).mockReturnValueOnce(first.promise);
    const shown = await show();
    await saveLine('250 chai');
    shown.unmount();
    said.mockClear();
    await act(async () => { first.settle(note()); });
    await act(async () => {});
    expect(said).not.toHaveBeenCalled();
    expect(await loadUnsent()).toEqual([]);
  });
});

describe('the day shown above the box', () => {
  const kept = (over: Partial<UnsentNote> = {}): UnsentNote => (
    { key: 'k1', line: '250 chai', paidWith: 'CASH', noteDate: DAY_BEFORE, ...over }
  );
  const days = (millis: number) => new Date(millis);

  it('is the day a kept line was typed while that line is back in the box as it was, and today once it is changed', async () => {
    const now = new Date();
    const yesterday = todayForNote(days(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()));
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await saveUnsent([kept({ noteDate: yesterday })]);
    await show();
    await waitFor(() => expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen());
    press('Edit, ₹250 chai');
    expect(screen.getByText('Yesterday')).toBeOnTheScreen();
    expect(screen.queryByText('Today')).not.toBeOnTheScreen();
    type('250 chai and toast');
    expect(screen.getByText('Today')).toBeOnTheScreen();
    expect(screen.queryByText('Yesterday')).not.toBeOnTheScreen();
  });

  it('is today for a kept line whose own day the server no longer takes, and that is the day it is saved under', async () => {
    const now = new Date();
    const old = todayForNote(days(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 366).getTime()));
    jest.mocked(notesApi.create).mockRejectedValueOnce(refused(400, 'Choose a date within the last year.'));
    await saveUnsent([kept({ noteDate: old })]);
    await show();
    await waitFor(() => expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen());
    press('Edit, ₹250 chai');
    expect(screen.getByText('Today')).toBeOnTheScreen();
    jest.mocked(notesApi.create).mockResolvedValueOnce(note({ paidWith: 'CASH' }));
    fireEvent.press(saveButton());
    await act(async () => {});
    expect(sent(1)).toMatchObject({ noteDate: todayForNote(), idempotencyKey: 'k1' });
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
  });

  it('is still the day it was typed after the screen was closed and opened again', async () => {
    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('offline'));
    await saveUnsent([kept()]);
    const first = await show();
    await waitFor(() => expect(screen.getByText('Not saved ₹250 chai')).toBeOnTheScreen());
    press('Edit, ₹250 chai');
    await act(async () => {});
    first.unmount();
    await show();
    await waitFor(() => expect(box()).toHaveProp('value', '250 chai'));
    expect(screen.getByText('Yesterday')).toBeOnTheScreen();
  });

  it('is today for a line typed now', async () => {
    await show();
    type('250 chai');
    expect(screen.getByText('Today')).toBeOnTheScreen();
  });
});

describe('words longer than a note keeps', () => {
  const long = `250 ${'a'.repeat(141)}`;

  it('are not cut at the save: the line stays in the box and the screen says why', async () => {
    await show();
    type(long);
    expect(screen.getByText('Use 140 characters or fewer.')).toBeOnTheScreen();
    expect(saveButton()).toBeDisabled();
    fireEvent(box(), 'submitEditing');
    await act(async () => {});
    expect(notesApi.create).not.toHaveBeenCalled();
    expect(box()).toHaveProp('value', long);
  });

  it('save as they are at exactly 140', async () => {
    await show();
    await saveLine(`250 ${'a'.repeat(140)}`);
    expect(screen.queryByText('Use 140 characters or fewer.')).not.toBeOnTheScreen();
    expect(sent()).toMatchObject({ amount: 250, words: 'a'.repeat(140) });
  });
});
