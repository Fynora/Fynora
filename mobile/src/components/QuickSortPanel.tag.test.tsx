import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QuickSortPanel } from './QuickSortPanel';
import { peopleApi, transactionsApi } from '../api/endpoints';
import { fmtCurrency } from '../lib/format';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { safeStorage } from '../lib/safeStorage';
import type { QuickSortBatch, QuickSortQuestion } from '../types';

// "Who is X to you?" under a Quick sort person question (people relationships spec §6).

jest.mock('../api/endpoints', () => ({
  transactionsApi: {
    quickSort: jest.fn(),
    quickSortAnswer: jest.fn(),
    quickSortTag: jest.fn(),
    quickSortMore: jest.fn(),
    quickSortKeepRest: jest.fn(),
    // Saving a skip, and bringing the skipped questions back: resolved unless a test says otherwise.
    quickSortSkip: jest.fn(() => Promise.resolve({ askAgainAt: null })),
    quickSortAskSkippedAgain: jest.fn(() => Promise.resolve({ cleared: 1 })),
  },
  peopleApi: { undoRelationship: jest.fn() },
  categoriesApi: { list: jest.fn().mockResolvedValue([]) },
}));
jest.mock('../lib/safeStorage', () => ({
  safeStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../lib/haptics');
jest.mock('./CategoryPickerModal', () => ({ CategoryPickerModal: () => null }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

const tx = transactionsApi as jest.Mocked<typeof transactionsApi>;
const people = peopleApi as jest.Mocked<typeof peopleApi>;
const storage = safeStorage as jest.Mocked<typeof safeStorage>;

function question(over: Partial<QuickSortQuestion> = {}): QuickSortQuestion {
  return {
    id: 'vpa:samplecook@okaxis|EXPENSE', anchorTransactionId: 'txn-1', kind: 'PERSON_PAID', payee: 'Sample Cook',
    payments: 3, total: 1500, latestDate: '2026-09-12', largeOneOff: false, currentCategory: 'Personal Transfer',
    answers: ['Personal Transfer', 'Rent'], samples: [], canTag: true, ...over,
  };
}

function batch(questions: QuickSortQuestion[]): QuickSortBatch {
  return { questions, waitingTotal: 10000, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] } };
}

const COOK_FILED = {
  filed: 3, amount: 1500, categoryName: 'Household help', undoId: 'undo-1',
  personKey: 'vpa:samplecook@okaxis', answered: true,
};

function renderPanel(variant: 'full' | 'dashboard') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={queryClient}>
      <QuickSortPanel variant={variant} accountEmail="a@example.com" onLoaded={jest.fn()} onOpenFull={jest.fn()} />
    </QueryClientProvider>
  );
}

const NEXT = question({ id: 'vpa:next|EXPENSE', anchorTransactionId: 'txn-2', payee: 'NEXT PAYEE', canTag: false });

describe.each(['full', 'dashboard'] as const)('QuickSortPanel tag line (%s)', (variant) => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.getItem.mockResolvedValue(null);
    tx.quickSortTag.mockResolvedValue(COOK_FILED);
    people.undoRelationship.mockResolvedValue({ restored: 3 });
  });

  it('asks who the person is when the server says they can be tagged', async () => {
    tx.quickSort.mockResolvedValue(batch([question()]));
    renderPanel(variant);
    expect(await screen.findByText('Who is Sample Cook to you?')).toBeOnTheScreen();
  });

  it('is not offered when the server says no', async () => {
    tx.quickSort.mockResolvedValue(batch([question({ canTag: false })]));
    renderPanel(variant);
    await screen.findByText('Sample Cook');
    expect(screen.queryByText('Who is Sample Cook to you?')).not.toBeOnTheScreen();
  });

  it('after "Who is this?", shows only once Person is picked', async () => {
    tx.quickSort.mockResolvedValue(batch([question({
      askWho: true, answersByWho: { PERSON: ['Personal Transfer'], BUSINESS: ['Groceries'] },
    })]));
    renderPanel(variant);
    await screen.findByText('Who is this?');
    expect(screen.queryByText('Who is Sample Cook to you?')).not.toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));
    expect(screen.queryByText('Who is Sample Cook to you?')).not.toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));
    fireEvent.press(screen.getByRole('button', { name: 'Cook' }));
    await waitFor(() => expect(tx.quickSortTag).toHaveBeenCalledWith(
      'txn-1', 'COOK', variant === 'dashboard' ? 'DASHBOARD' : undefined, 'PERSON'));
  });

  it('a service tag saves, says what it filed, and moves to the next question', async () => {
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    await screen.findByText('NEXT PAYEE');
    expect(tx.quickSortTag).toHaveBeenCalledWith('txn-1', 'COOK', variant === 'dashboard' ? 'DASHBOARD' : undefined);
    expect(screen.getByTestId('quick-sort-payoff')).toHaveTextContent(
      `✓ Sample Cook saved as your Cook. 3 payments filed as Household help (${fmtCurrency(1500)}).`);
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('Family saves Relative and keeps the question open, without the line', async () => {
    tx.quickSortTag.mockResolvedValue({ filed: 0, amount: 0, categoryName: null, undoId: null, personKey: 'vpa:samplecook@okaxis', answered: false });
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Family' }));
    expect(await screen.findByText('✓ Sample Cook saved as your Relative.')).toBeOnTheScreen();
    expect(tx.quickSortTag).toHaveBeenCalledWith('txn-1', 'RELATIVE', variant === 'dashboard' ? 'DASHBOARD' : undefined);
    expect(screen.getByText('Sample Cook')).toBeOnTheScreen();
    expect(screen.queryByText('Who is Sample Cook to you?')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeOnTheScreen();
  });

  it('Undo puts the tag and its payments back', async () => {
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(people.undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:samplecook@okaxis', undoId: 'undo-1', relationship: 'COOK', previousRelationship: null,
    }));
    expect(await screen.findByText('Undone.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeOnTheScreen();
  });

  it('says so when Undo found nothing to put back', async () => {
    people.undoRelationship.mockResolvedValue({ restored: 0 });
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("This can't be undone: who they are has changed since.")).toBeOnTheScreen();
  });

  it('a failed tag says so and stays on the question', async () => {
    tx.quickSortTag.mockRejectedValue(new Error('boom'));
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    expect(await screen.findByText("We couldn't save that answer. Please try again.")).toBeOnTheScreen();
    expect(screen.getByText('Who is Sample Cook to you?')).toBeOnTheScreen();
  });

  it('Undo puts back the tag the person had before, as the server reported it', async () => {
    tx.quickSortTag.mockResolvedValue({ ...COOK_FILED, previousRelationship: 'MAID' });
    tx.quickSort.mockResolvedValue(batch([question(), NEXT]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(people.undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:samplecook@okaxis', undoId: 'undo-1', relationship: 'COOK', previousRelationship: 'MAID',
    }));
  });

  it('answering the next question drops the Undo', async () => {
    tx.quickSortAnswer.mockResolvedValue({ filed: 1 });
    tx.quickSort.mockResolvedValue(batch([question(), NEXT, question({ id: 'q3', anchorTransactionId: 'txn-3', payee: 'THIRD', canTag: false })]));
    renderPanel(variant);
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    await screen.findByRole('button', { name: 'Undo' });
    fireEvent.press(screen.getByRole('button', { name: 'Rent' }));
    await screen.findByText('THIRD');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeOnTheScreen();
  });
});

describe('QuickSortPanel tag line, Undo of a tag that answered', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.getItem.mockResolvedValue(null);
    tx.quickSortTag.mockResolvedValue(COOK_FILED);
    people.undoRelationship.mockResolvedValue({ restored: 3 });
  });

  it('puts the money back as waiting: a skipped question, not sorted', async () => {
    tx.quickSort.mockResolvedValue(batch([question({ total: 5000 })]));
    renderPanel('full');
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    expect(await screen.findByText(/That's all for now/)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/You skipped 1 question/)).toBeOnTheScreen();
    expect(screen.getByText("You've sorted 0% of the money waiting for a category")).toBeOnTheScreen();
  });

  it('Dashboard: a tag on the last question keeps the card for its Undo, then says the payee is waiting', async () => {
    tx.quickSort.mockResolvedValue(batch([question({ total: 5000 })]));
    renderPanel('dashboard');
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/1 person or business still to sort/)).toBeOnTheScreen();
  });
});

describe('QuickSortPanel tag line, a batch loaded again', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    tx.quickSortTag.mockResolvedValue(COOK_FILED);
    people.undoRelationship.mockResolvedValue({ restored: 3 });
  });

  it('offers the line when the server does (after an Undo, say)', async () => {
    tx.quickSort
      .mockResolvedValueOnce(batch([question(), NEXT]))
      .mockResolvedValueOnce(batch([question()]));
    renderPanel('full');
    fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByText('Undone.');
    fireEvent.press(screen.getByRole('button', { name: 'Skip for now' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Ask the skipped ones again' }));
    expect(await screen.findByText('Who is Sample Cook to you?')).toBeOnTheScreen();
  });
});

it('still has something to show while the last tag can be undone', async () => {
  jest.clearAllMocks();
  storage.getItem.mockResolvedValue(null);
  tx.quickSort.mockResolvedValue(batch([question()]));
  tx.quickSortTag.mockResolvedValue(COOK_FILED);
  const onAvailable = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <QuickSortPanel variant="dashboard" accountEmail="a@example.com" plain onAvailable={onAvailable} />
    </QueryClientProvider>
  );
  fireEvent.press(await screen.findByRole('button', { name: 'Cook' }));
  expect(await screen.findByRole('button', { name: 'Undo' })).toBeOnTheScreen();
  expect(onAvailable.mock.calls).toEqual([[true]]);
});
