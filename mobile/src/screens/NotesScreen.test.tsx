import type { ReactElement } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNote } from '../api/endpoints';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { light } from '../theme/palette';
import { NotesScreen } from './NotesScreen';

/** "Your notes": every quick note, by day (docs/superpowers/specs/2026-12-31-quick-note-design.md). */
jest.mock('../api/endpoints', () => ({
  notesApi: { list: jest.fn(), update: jest.fn(), remove: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
// Whether the phone asks for less see-through is read a moment after a panel is drawn, which would land
// outside a test that has already finished. Not known is what a panel starts from.
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: () => null }));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
const mockNav = { goBack: jest.fn(), navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNav }));

const NOW = new Date(2026, 11, 31, 10, 0);
const note = (over: Partial<QuickNote> = {}): QuickNote => ({
  id: 'n1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-31', createdAt: '2026-12-31T06:00:00Z',
  removed: false, ...over,
});
const plan = (on: boolean) => {
  const features: Record<string, boolean> = on ? { QUICK_NOTES: true } : {};
  return { planCode: 'FREE', planName: 'Free', features };
};
const three = {
  notes: [
    note(),
    note({ id: 'n2', amount: 80, words: 'auto', paidWith: 'CASH', noteDate: '2026-12-30', createdAt: '2026-12-30T06:00:00Z' }),
    note({ id: 'n3', amount: 1200.5, words: '', noteDate: '2026-12-28', createdAt: '2026-12-28T06:00:00Z' }),
  ],
  total: 1530.5, count: 3,
};

/**
 * Lets everything already asked for answer and be drawn. The plan and then the notes are read one after
 * the other, and each answer reaches the screen through a timer, so one turn of the loop is not enough.
 */
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(50); });

let client: QueryClient;
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><NotesScreen /></QueryClientProvider>);
  await settle();
}

afterEach(() => { client.clear(); jest.useRealTimers(); });
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(true));
  jest.mocked(notesApi.list).mockResolvedValue(three);
});

describe('the list', () => {
  it('is titled "Your notes" and is kept out of screenshots', async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Your notes' })).toBeOnTheScreen();
    expect(usePreventScreenCapture).toHaveBeenCalled();
  });

  it('shows the total and "in 3 notes, outside your proven total"', async () => {
    await show();
    expect(screen.getByText('₹1,530.50')).toBeOnTheScreen();
    expect(screen.getByText('in 3 notes, outside your proven total')).toBeOnTheScreen();
  });

  it('groups notes under Today, Yesterday and a date', async () => {
    await show();
    expect(screen.getAllByRole('header').map((header) => header.props.children)).toEqual(['Your notes', 'Today', 'Yesterday', '28 Dec']);
  });

  it('labels a cash note "Cash" and a bank note "Bank or card", and never says "Waiting"', async () => {
    await show();
    expect(within(screen.getByRole('button', { name: '₹250, chai, Bank or card' })).getByText('Bank or card')).toBeOnTheScreen();
    expect(within(screen.getByRole('button', { name: '₹80, auto, Cash' })).getByText('Cash')).toBeOnTheScreen();
    expect(screen.queryByText(/waiting/i)).toBeNull();
  });

  it('shows a note with no words as "No words", and its paise', async () => {
    await show();
    const row = screen.getByRole('button', { name: '₹1,200.50, No words, Bank or card' });
    expect(within(row).getByText('₹1,200.50')).toBeOnTheScreen();
    expect(within(row).getByText('No words')).toBeOnTheScreen();
  });

  // Nothing in step 1 is proven by a statement, and a note is not an expense in any total.
  it('draws every note inside a dashed edge, with its amount in plain ink', async () => {
    await show();
    const edges = screen.getAllByTestId('note-edge');
    expect(edges).toHaveLength(3);
    edges.forEach((edge) => expect(edge).toHaveStyle({ borderStyle: 'dashed', borderWidth: 1 }));
    expect(screen.getByText('₹250')).toHaveStyle({ color: light.ink });
    expect(screen.getByText('₹80')).toHaveStyle({ color: light.ink });
  });

  // With the phone's text set large, a long amount took the row and left the words a sliver (seen on an
  // iPhone simulator). The amount keeps to its share and shrinks to fit it.
  it('keeps a long amount to its share of the row, on one line', async () => {
    await show();
    const amount = screen.getByText('₹250');
    expect(amount).toHaveStyle({ maxWidth: '55%' });
    expect(amount).toHaveProp('numberOfLines', 1);
    expect(amount).toHaveProp('adjustsFontSizeToFit', true);
  });

  it('reads the notes again when the list is pulled down', async () => {
    await show();
    expect(notesApi.list).toHaveBeenCalledTimes(1);
    const control = screen.getByTestId('notes-list').props.refreshControl as ReactElement<{ onRefresh: () => void }>;
    await act(async () => { control.props.onRefresh(); });
    await settle();
    expect(notesApi.list).toHaveBeenCalledTimes(2);
  });

  it('keeps the notes it has when reading them again fails', async () => {
    await show();
    jest.mocked(notesApi.list).mockRejectedValue(new Error('offline'));
    await act(async () => { await client.refetchQueries({ queryKey: ['quick-notes'] }); });
    await settle();
    expect(client.getQueryState(['quick-notes'])?.status).toBe('error');
    expect(screen.getByText('in 3 notes, outside your proven total')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '₹250, chai, Bank or card' })).toBeOnTheScreen();
    expect(screen.queryByText("Couldn't load your notes.")).toBeNull();
  });

  it('opens the note that was pressed', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: '₹1,200.50, No words, Bank or card' }));
    expect(screen.getByLabelText('Amount in rupees')).toHaveProp('value', '1200.5');
    expect(screen.getByLabelText('Words')).toHaveProp('value', '');
  });

  it('has a way to write a note', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Write a note' }));
    expect(mockNav.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('opens a note to change it, and closes that again', async () => {
    await show();
    expect(screen.queryByRole('header', { name: 'Change note' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: '₹80, auto, Cash' }));
    expect(screen.getByRole('header', { name: 'Change note' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Amount in rupees')).toHaveProp('value', '80');
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('header', { name: 'Change note' })).not.toBeOnTheScreen();
  });
});

describe('with nothing to list', () => {
  it('shows the empty state with a way to write a note, and no total', async () => {
    jest.mocked(notesApi.list).mockResolvedValue({ notes: [], total: 0, count: 0 });
    await show();
    expect(screen.getByText('No notes yet. Type one the moment you pay.')).toBeOnTheScreen();
    expect(screen.queryByText(/outside your proven total/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Write a note' }));
    expect(mockNav.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
  });

  it('shows rows in waiting while the notes are on their way', async () => {
    jest.mocked(notesApi.list).mockReturnValue(new Promise(() => {}));
    await show();
    expect(screen.getByTestId('notes-loading')).toBeOnTheScreen();
    expect(screen.queryByText('No notes yet. Type one the moment you pay.')).toBeNull();
    expect(screen.queryByText("Couldn't load your notes.")).toBeNull();
  });

  it('shows a retry when loading fails, and retry loads the notes', async () => {
    jest.mocked(notesApi.list).mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(screen.getByText("Couldn't load your notes.")).toBeOnTheScreen();
    expect(screen.queryByText('No notes yet. Type one the moment you pay.')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('in 3 notes, outside your proven total')).toBeOnTheScreen());
    expect(screen.queryByText("Couldn't load your notes.")).toBeNull();
  });

  it('shows the same retry when the plan could not be read, and retry reads it', async () => {
    jest.mocked(entitlementsApi.mine).mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(screen.getByText("Couldn't load your notes.")).toBeOnTheScreen();
    expect(mockNav.goBack).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('in 3 notes, outside your proven total')).toBeOnTheScreen());
  });
});

describe('when quick notes are off', () => {
  it('draws nothing but goes back, and does not ask for the notes', async () => {
    jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
    await show();
    expect(mockNav.goBack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Your notes')).toBeNull();
    expect(notesApi.list).not.toHaveBeenCalled();
  });
});
