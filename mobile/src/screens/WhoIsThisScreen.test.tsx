import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhoIsThisScreen } from './WhoIsThisScreen';
import { transactionsApi } from '../api/endpoints';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import type { WhoQuestion } from '../types';

jest.mock('../api/endpoints', () => ({
  transactionsApi: {
    quickSortWho: jest.fn(), setCounterparty: jest.fn(), quickSortWhoSkip: jest.fn(), quickSortWhoAskSkippedAgain: jest.fn(),
  },
}));
jest.mock('../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../lib/haptics');
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

const tx = transactionsApi as jest.Mocked<typeof transactionsApi>;

function who(n: number): WhoQuestion {
  return {
    anchorTransactionId: `txn-${n}`, payee: `SAMPLE PAYEE ${n}`, payments: 3, total: 900, latestDate: '2026-11-20',
    samples: [{ id: `txn-${n}`, date: '2026-11-20', description: 'UPI/SAMPLE/REF', amount: 300, type: 'EXPENSE' }],
    id: `who:vpa:sample${n}`,
  };
}

const goBack = jest.fn();

function renderScreen() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <WhoIsThisScreen route={{ key: 'w', name: 'WhoIsThis', params: { month: '2026-11' } }} navigation={{ goBack }} />
    </QueryClientProvider>
  );
}

describe('WhoIsThisScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(invalidateFinancialData).mockReset();
    tx.quickSortWho.mockResolvedValue({ questions: [who(1), who(2)], total: 2, skipped: 0 });
    tx.setCounterparty.mockResolvedValue({ changed: 3, remembered: true });
    tx.quickSortWhoSkip.mockResolvedValue({ askAgainAt: '2027-01-20T00:00:00Z' });
    tx.quickSortWhoAskSkippedAgain.mockResolvedValue({ cleared: 1 });
  });

  it('asks for the month the card showed', async () => {
    renderScreen();
    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeOnTheScreen();
    // No skip parameter: that is how the server tells this build from one before saved skips.
    expect(tx.quickSortWho).toHaveBeenCalledWith('2026-11');
  });

  it('saves an answer, refreshes, and moves to the next payee', async () => {
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));
    await waitFor(() => expect(tx.setCounterparty).toHaveBeenCalledWith('txn-1', 'BUSINESS'));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('Not sure saves a skip, says nothing about who the payee is, and moves on', async () => {
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(tx.quickSortWhoSkip).toHaveBeenCalledWith('who:vpa:sample1');
    expect(tx.setCounterparty).not.toHaveBeenCalled();
    expect(screen.getByText('2 of 2')).toBeOnTheScreen();
  });

  it('opened again, leaves out the payee skipped before and offers to ask it again', async () => {
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 })
      .mockResolvedValueOnce({ questions: [who(1)], total: 1, skipped: 0 });
    renderScreen();
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(screen.queryByText('SAMPLE PAYEE 1')).not.toBeOnTheScreen();
    expect(screen.getByText('1 of 1')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));

    expect(await screen.findByText("That's everyone for this month.")).toBeOnTheScreen();
    expect(screen.getByText("You skipped 1 payee. It's still not known.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Ask the skipped ones again' }));

    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeOnTheScreen();
    expect(tx.quickSortWhoAskSkippedAgain).toHaveBeenCalled();
  });

  it('an answer that refetches the list never jumps past the next payee', async () => {
    // An answer's invalidateFinancialData refetches the list, which no longer has the answered payee.
    // The screen kept its place by position, so the refetched list moved the next payee under it and
    // the payee after was asked instead.
    jest.mocked(invalidateFinancialData).mockImplementation((client) => {
      void client.invalidateQueries({ queryKey: ['quick-sort-who'] });
    });
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(1), who(2), who(3)], total: 3, skipped: 0 })
      .mockResolvedValueOnce({ questions: [who(2), who(3)], total: 2, skipped: 0 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));

    await waitFor(() => expect(tx.quickSortWho).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(screen.getByText('2 of 3')).toBeOnTheScreen();
  });

  it('fetches the next page once this one is done, leaving out every payee dealt with here', async () => {
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(1), who(2)], total: 3, skipped: 0 })
      // A skip still saving when the page is fetched again: the server sends it once more.
      .mockResolvedValueOnce({ questions: [who(1), who(3)], total: 2, skipped: 0 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    expect(screen.getByText('1 of 3')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    await screen.findByText('SAMPLE PAYEE 2');
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));

    expect(await screen.findByText('SAMPLE PAYEE 3')).toBeOnTheScreen();
    expect(screen.getByText('3 of 3')).toBeOnTheScreen();
    expect(tx.quickSortWho).toHaveBeenCalledTimes(2);
  });

  it('stops when a fetched page brings nothing new, rather than fetching without end', async () => {
    tx.quickSortWho.mockResolvedValue({ questions: [who(1)], total: 2, skipped: 0 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    await new Promise((r) => setTimeout(r, 20));
    expect(tx.quickSortWho).toHaveBeenCalledTimes(2);
  });

  it('a skip that fails to save still moves on', async () => {
    tx.quickSortWhoSkip.mockRejectedValue(new Error('offline'));
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(screen.queryByText(/couldn't/)).not.toBeOnTheScreen();
  });

  it('says when every payee is done', async () => {
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));
    await screen.findByText('SAMPLE PAYEE 2');
    fireEvent.press(screen.getByRole('button', { name: 'Bank' }));
    expect(await screen.findByText("That's everyone for this month.")).toBeOnTheScreen();
  });

  it('offers Done at the end, which goes back to the report', async () => {
    tx.quickSortWho.mockResolvedValue({ questions: [who(1)], total: 1, skipped: 0 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Done' }));
    expect(goBack).toHaveBeenCalled();
  });

  it("shows the payee's pattern without calling its payments waiting", async () => {
    tx.quickSortWho.mockResolvedValue({ questions: [{ ...who(1), allPayments: 3, firstDate: '2026-11-08', typicalLow: 900, typicalHigh: 1200, recent: who(1).samples }], total: 1, skipped: 0 });
    renderScreen();
    expect(await screen.findByText(/3 payments since/)).toBeOnTheScreen();
    expect(screen.queryByText(/waiting/)).not.toBeOnTheScreen();
  });

  it('asks every payee when the server is from before saved skips and sends no ids', async () => {
    const old = (n: number) => { const q = who(n); delete q.id; return q; };
    tx.quickSortWho
      .mockResolvedValue({ questions: [old(1), old(2), old(3)], total: 3 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 3')).toBeOnTheScreen();
    expect(tx.quickSortWhoSkip).not.toHaveBeenCalled();
  });

  it("never says that's everyone while payees not asked yet remain, and Try again saves the skips again", async () => {
    tx.quickSortWhoSkip.mockRejectedValueOnce(new Error('offline'));
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));

    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.queryByText("That's everyone for this month.")).not.toBeOnTheScreen();
    expect(tx.quickSortWhoSkip).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(screen.getByText('2 of 2')).toBeOnTheScreen();
  });

  it('a next page that fails to load can be tried again without starting over', async () => {
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 0 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(screen.getByText('2 of 2')).toBeOnTheScreen();
  });

  it('one Try again is enough after both a skip and the next page failed', async () => {
    tx.quickSortWhoSkip.mockRejectedValueOnce(new Error('offline'));
    tx.quickSortWho
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(tx.quickSortWhoSkip.mock.calls.map((c: unknown[]) => c[0])).toEqual([who(1).id, who(1).id]);
  });
});
