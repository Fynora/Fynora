import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNote, type QuickNoteSave } from '../../api/endpoints';
import { todayForNote } from '../../lib/quickNote';
import { loadDraft, loadUnsent, saveDraft, keepUnsent, type UnsentNote } from '../../lib/quickNoteDraft';
import { usePreventScreenCapture } from '../../lib/screenCapture';
import { AppCoveredProvider } from '../AppModal';
import { QuickNoteBox } from './QuickNoteBox';
import { NOTES_QUERY_KEY } from './useQuickNotes';

/**
 * The typing box as it is drawn in front of the app lock, for a person who turned on "Write notes without
 * unlocking" (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md). It writes a note and shows
 * nothing that was saved before.
 */
jest.mock('../../api/endpoints', () => ({
  notesApi: { list: jest.fn(), create: jest.fn(), update: jest.fn(), remove: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
jest.mock('../../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
const mockFocus = jest.fn();
jest.mock('../TextInput', () => {
  const React = jest.requireActual('react');
  const { TextInput: Native } = jest.requireActual('react-native');
  return {
    TextInput: ({ ref, ...props }: { ref?: unknown }) => {
      React.useImperativeHandle(ref, () => ({ focus: mockFocus, blur: jest.fn(), isFocused: () => false }));
      return React.createElement(Native, props);
    },
  };
});

const UNLOCK_FIRST = 'Not saved. Unlock Fynora and try again.';

/** Puts these lines on the phone as kept, one after another. */
async function saveUnsent(lines: UnsentNote[]) {
  for (const line of lines) await keepUnsent(line);
}

const note = (over: Partial<QuickNote> = {}): QuickNote => ({
  id: 'n1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote(), createdAt: '2027-01-02T06:00:00Z',
  removed: false, ...over,
});
const kept = (key: string, line: string): UnsentNote => ({ key, line, paidWith: 'BANK', noteDate: todayForNote() });
const refused = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { message } } });

let client: QueryClient;
let stored: Map<string, string>;
let said: jest.SpyInstance;
const onClose = jest.fn();
const tree = (opening?: number) => (
  <QueryClientProvider client={client}><QuickNoteBox locked opening={opening} onClose={onClose} /></QueryClientProvider>
);
async function show(prepare?: (client: QueryClient) => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  prepare?.(client);
  const shown = render(tree());
  await act(async () => {});
  return shown;
}
const box = () => screen.getByPlaceholderText('250 chai');
const type = (line: string) => fireEvent.changeText(box(), line);
const saveButton = () => screen.getByRole('button', { name: 'Save note' });
const sent = (call = 0) => jest.mocked(notesApi.create).mock.calls[call][0] as QuickNoteSave;
async function saveLine(line: string) {
  type(line);
  fireEvent.press(saveButton());
  await act(async () => {});
}

afterEach(() => client.clear());
beforeEach(() => {
  jest.clearAllMocks();
  stored = new Map();
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (key) => stored.get(key) ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (key, value) => { stored.set(key, value); });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (key) => { stored.delete(key); });
  said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  jest.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
  jest.mocked(notesApi.list).mockResolvedValue({ notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
  jest.mocked(notesApi.create).mockResolvedValue(note());
  jest.mocked(notesApi.remove).mockResolvedValue(undefined);
});

describe('what it shows', () => {
  it('says the app is locked, offers one box and Done, and is kept out of screenshots', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Quick note' })).toBeOnTheScreen();
    expect(screen.getByText('Fynora is locked')).toBeOnTheScreen();
    expect(box()).toHaveProp('accessibilityLabel', 'Amount first, then a few words');
    expect(screen.getByText('A note, not a payment. Your totals do not change.')).toBeOnTheScreen();
    expect(screen.getByText('You can only write a note here. Done shows the lock.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Done' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(usePreventScreenCapture).toHaveBeenCalled();
  });

  it('asks the server for nothing as it opens', async () => {
    await show();
    expect(notesApi.list).not.toHaveBeenCalled();
    expect(entitlementsApi.mine).not.toHaveBeenCalled();
  });

  it('does not ask for the notes even when the app underneath knows quick notes are on', async () => {
    await show((ready) => {
      ready.setQueryData(['entitlements'], { planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
    });
    expect(notesApi.list).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add tea' })).toBeNull();
  });

  it('shows no word from an earlier note, even when the app underneath has the notes ready', async () => {
    await show((ready) => {
      ready.setQueryData(['entitlements'], { planCode: 'FREE', planName: 'Free', features: { QUICK_NOTES: true } });
      ready.setQueryData(NOTES_QUERY_KEY, { notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
    });
    expect(screen.queryByRole('button', { name: 'Add tea' })).toBeNull();
    expect(screen.queryByText('tea')).toBeNull();
  });

  it('leads nowhere: no way to the notes, and none to the page about opening it faster', async () => {
    const was = Platform.OS;
    Platform.OS = 'ios';
    try {
      await show((ready) => {
        ready.setQueryData(NOTES_QUERY_KEY, { notes: [note({ id: 'old', words: 'tea' })], total: 250, count: 1 });
      });
      await saveLine('250 chai');
      expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'See all' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Open this faster' })).toBeNull();
    } finally {
      Platform.OS = was;
    }
  });

  it('takes the keyboard as it opens, and again when it is opened while already open', async () => {
    const shown = await show();
    expect(mockFocus).toHaveBeenCalledTimes(1);
    shown.rerender(tree(2));
    await act(async () => {});
    expect(mockFocus).toHaveBeenCalledTimes(2);
  });
});

describe('a line typed earlier', () => {
  it('is not offered, and is still there for the typing screen afterwards', async () => {
    await saveDraft('900 rent', 'CASH');
    await show();
    expect(box()).toHaveProp('value', '');
    expect(screen.getByRole('radio', { name: 'Bank or card' })).toBeChecked();

    type('40 milk');
    await act(async () => {});
    expect(await loadDraft()).toEqual({ text: '900 rent', paidWith: 'CASH' });
  });
});

describe('saving', () => {
  it('saves the line once, and shows it with an Undo that removes it', async () => {
    await show();
    await saveLine('250 chai');
    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ amount: 250, words: 'chai', paidWith: 'BANK', noteDate: todayForNote() });
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('button', { name: 'Undo ₹250 chai' }));
    await act(async () => {});
    expect(notesApi.remove).toHaveBeenCalledWith('n1');
    expect(screen.queryByText('Saved ₹250 chai')).toBeNull();
  });

  it('keeps a line that could not be sent, and offers to try again', async () => {
    jest.mocked(notesApi.create).mockRejectedValue(new Error('Network Error'));
    await show();
    await saveLine('250 chai');
    expect(screen.getByText('Not saved. Your note is still here. Try again.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again, ₹250 chai' })).toBeOnTheScreen();
    expect(await loadUnsent()).toEqual([expect.objectContaining({ line: '250 chai' })]);
  });

  it('closes when the server says quick notes are switched off', async () => {
    jest.mocked(notesApi.create).mockRejectedValue(refused(404, 'Not found'));
    await show();
    await saveLine('250 chai');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once when the app already knows quick notes are off', async () => {
    await show((ready) => ready.setQueryData(['entitlements'], { planCode: 'FREE', planName: 'Free', features: {} }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText('250 chai')).toBeNull();
  });

  it('closes on Done', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('lines still waiting from before', () => {
  it('are sent without a word about them on the screen or aloud', async () => {
    await saveUnsent([kept('k-old', '80 auto')]);
    jest.mocked(notesApi.create).mockResolvedValue(note({ id: 'n-old', amount: 80, words: 'auto' }));
    await show();

    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ idempotencyKey: 'k-old', amount: 80, words: 'auto' });
    expect(screen.queryByText(/auto/)).toBeNull();
    expect(said).not.toHaveBeenCalled();
    expect(await loadUnsent()).toEqual([]);
  });

  it('stay kept, and stay unseen, when they cannot be sent', async () => {
    await saveUnsent([kept('k-old', '80 auto')]);
    jest.mocked(notesApi.create).mockRejectedValue(new Error('Network Error'));
    await show();

    expect(screen.queryByText(/auto/)).toBeNull();
    expect(screen.queryByText(/Not saved/)).toBeNull();
    expect(said).not.toHaveBeenCalled();
    expect(await loadUnsent()).toEqual([expect.objectContaining({ key: 'k-old', line: '80 auto' })]);
  });

  it('leave no room for a new one when three are waiting: the line stays, and the box says to unlock', async () => {
    await saveUnsent([kept('k1', '80 auto'), kept('k2', '40 milk'), kept('k3', '900 rent')]);
    jest.mocked(notesApi.create).mockRejectedValue(new Error('Network Error'));
    await show();
    jest.mocked(notesApi.create).mockClear();

    await saveLine('250 chai');
    expect(notesApi.create).not.toHaveBeenCalled();
    expect(screen.getByText(UNLOCK_FIRST)).toBeOnTheScreen();
    expect(box()).toHaveProp('value', '250 chai');
    expect(screen.queryByText(/auto|milk|rent/)).toBeNull();
  });
});

/**
 * The typing screen is often still open inside the app when the lock comes down over it (it is where a
 * person who uses Back Tap left the app), and the box is then drawn in front of the lock while that
 * screen is still there underneath. The two keep the same lines on the phone.
 */
describe('with the typing screen still open underneath', () => {
  const both = (front: boolean, underLock = front) => (
    <QueryClientProvider client={client}>
      <AppCoveredProvider value={underLock}><QuickNoteBox onClose={jest.fn()} /></AppCoveredProvider>
      {front ? <QuickNoteBox locked onClose={onClose} /> : null}
    </QueryClientProvider>
  );
  const boxes = () => screen.getAllByPlaceholderText('250 chai');
  const saveButtons = () => screen.getAllByRole('button', { name: 'Save note' });
  const lines = async () => (await loadUnsent()).map((line) => line.line);

  it('a line the box could not send is not wiped when the typing screen saves one of its own', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The screen underneath is never told it is covered here: what is tested is what is kept on the phone.
    const shown = render(both(false, false));
    await act(async () => {});
    shown.rerender(both(true, false));
    await act(async () => {});

    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('Network Error'));
    fireEvent.changeText(boxes()[1], '250 chai');
    fireEvent.press(saveButtons()[1]);
    await act(async () => {});
    expect(await lines()).toEqual(['250 chai']);

    shown.rerender(both(false, false));
    await act(async () => {});
    // Held, so what is kept can be read while this one is still on its way.
    let answer: (made: QuickNote) => void = () => {};
    jest.mocked(notesApi.create).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    fireEvent.changeText(boxes()[0], '90 tea');
    fireEvent.press(saveButtons()[0]);
    await act(async () => {});
    expect(await lines()).toEqual(['250 chai', '90 tea']);

    await act(async () => answer(note({ id: 'n2', amount: 90, words: 'tea' })));
    expect(await lines()).toEqual(['250 chai']);
  });

  it('a line the box could not send is shown, and sent again, by the typing screen once the lock lifts', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const shown = render(both(false));
    await act(async () => {});
    shown.rerender(both(true));
    await act(async () => {});

    jest.mocked(notesApi.create).mockRejectedValueOnce(new Error('Network Error'));
    fireEvent.changeText(boxes()[1], '250 chai');
    fireEvent.press(saveButtons()[1]);
    await act(async () => {});
    jest.mocked(notesApi.create).mockClear();

    shown.rerender(both(false));
    await act(async () => {});

    expect(notesApi.create).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ amount: 250, words: 'chai' });
    expect(screen.getByText('Saved ₹250 chai')).toBeOnTheScreen();
    expect(await lines()).toEqual([]);
  });
});
