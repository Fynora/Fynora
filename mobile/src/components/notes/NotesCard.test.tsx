import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNote } from '../../api/endpoints';
import { light } from '../../theme/palette';
import { NotesCard } from './NotesCard';

/** The "Your notes" card on Home (docs/superpowers/specs/2026-12-31-quick-note-design.md). */
jest.mock('../../api/endpoints', () => ({
  notesApi: { list: jest.fn() },
  entitlementsApi: { mine: jest.fn() },
}));
// Whether the phone asks for less see-through is read a moment after a panel is drawn, which would land
// outside a test that has already finished. Not known is what a panel starts from.
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => null }));
const mockNav = { navigate: jest.fn() };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNav }));

const note = (id: string): QuickNote => (
  { id, amount: 150, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-31', createdAt: '2026-12-31T06:00:00Z', removed: false }
);
const plan = (on: boolean) => {
  const features: Record<string, boolean> = on ? { QUICK_NOTES: true } : {};
  return { planCode: 'FREE', planName: 'Free', features };
};
const three = { notes: [note('a'), note('b'), note('c')], total: 450, count: 3 };

let client: QueryClient;
/**
 * Lets everything already asked for answer and be drawn. The plan and then the notes are read one after
 * the other, and each answer reaches the screen through a timer, so one turn of the loop is not enough.
 */
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(50); });
async function show() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><NotesCard /></QueryClientProvider>);
  await settle();
}
const card = () => screen.getByRole('button', { name: /^Your notes/ });

afterEach(() => { client.clear(); jest.useRealTimers(); });
beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(true));
  jest.mocked(notesApi.list).mockResolvedValue(three);
});

it('shows the total and how many notes, and says they are outside the proven total', async () => {
  await show();
  expect(screen.getByText('Your notes')).toBeOnTheScreen();
  expect(screen.getByText('₹450')).toBeOnTheScreen();
  expect(screen.getByText('in 3 notes, outside your proven total')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Your notes, ₹450 in 3 notes, outside your proven total' })).toBeOnTheScreen();
});

it('says "1 note" for one, and keeps the paise', async () => {
  jest.mocked(notesApi.list).mockResolvedValue({ notes: [note('a')], total: 12.5, count: 1 });
  await show();
  expect(screen.getByRole('button', { name: 'Your notes, ₹12.50 in 1 note, outside your proven total' })).toBeOnTheScreen();
});

it('opens the notes list', async () => {
  await show();
  fireEvent.press(card());
  expect(mockNav.navigate).toHaveBeenCalledTimes(1);
  expect(mockNav.navigate).toHaveBeenCalledWith('More', { screen: 'Notes', initial: false });
});

it('has a button of its own that opens the typing screen', async () => {
  await show();
  fireEvent.press(screen.getByRole('button', { name: 'Write a note' }));
  expect(mockNav.navigate).toHaveBeenCalledTimes(1);
  expect(mockNav.navigate).toHaveBeenCalledWith('QuickNote', { nonce: expect.any(Number) });
});

it('is not drawn with no notes', async () => {
  jest.mocked(notesApi.list).mockResolvedValue({ notes: [], total: 0, count: 0 });
  await show();
  expect(notesApi.list).toHaveBeenCalledTimes(1);
  expect(client.getQueryState(['quick-notes'])?.status).toBe('success');
  expect(screen.toJSON()).toBeNull();
});

it('is not drawn while quick notes are off, and does not ask for the notes', async () => {
  jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
  await show();
  expect(client.getQueryState(['entitlements'])?.status).toBe('success');
  expect(screen.toJSON()).toBeNull();
  expect(notesApi.list).not.toHaveBeenCalled();
});

it('is not drawn while quick notes are off, even with notes kept from an earlier visit', async () => {
  jest.mocked(entitlementsApi.mine).mockResolvedValue(plan(false));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['quick-notes'], three);
  render(<QueryClientProvider client={client}><NotesCard /></QueryClientProvider>);
  await settle();
  expect(client.getQueryState(['entitlements'])?.status).toBe('success');
  expect(screen.toJSON()).toBeNull();
});

// A note is not proven by a statement, and is not an expense in any total.
it('has a dashed edge, and its total in plain ink', async () => {
  await show();
  // On a frame of its own inside the card: the phone's glass panel does not draw a dashed border.
  expect(screen.getByTestId('notes-card-edge')).toHaveStyle({ borderStyle: 'dashed', borderWidth: 1 });
  expect(screen.getByTestId('notes-card')).not.toHaveStyle({ borderStyle: 'dashed' });
  expect(screen.getByText('₹450')).toHaveStyle({ color: light.ink });
});

it('is not drawn while the notes are on their way, nor when they could not be read', async () => {
  jest.mocked(notesApi.list).mockReturnValue(new Promise(() => {}));
  await show();
  expect(notesApi.list).toHaveBeenCalledTimes(1);
  expect(screen.toJSON()).toBeNull();
  client.clear();
  jest.mocked(notesApi.list).mockRejectedValue(new Error('offline'));
  await show();
  expect(client.getQueryState(['quick-notes'])?.status).toBe('error');
  expect(screen.toJSON()).toBeNull();
});
