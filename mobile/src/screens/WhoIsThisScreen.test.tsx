import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhoIsThisScreen } from './WhoIsThisScreen';
import { transactionsApi } from '../api/endpoints';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import type { WhoQuestion } from '../types';

jest.mock('../api/endpoints', () => ({ transactionsApi: { quickSortWho: jest.fn(), setCounterparty: jest.fn() } }));
jest.mock('../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../lib/haptics');
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

const tx = transactionsApi as jest.Mocked<typeof transactionsApi>;

function who(n: number): WhoQuestion {
  return {
    anchorTransactionId: `txn-${n}`, payee: `SAMPLE PAYEE ${n}`, payments: 3, total: 900, latestDate: '2026-11-20',
    samples: [{ id: `txn-${n}`, date: '2026-11-20', description: 'UPI/SAMPLE/REF', amount: 300, type: 'EXPENSE' }],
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
    tx.quickSortWho.mockResolvedValue({ questions: [who(1), who(2)], total: 2 });
    tx.setCounterparty.mockResolvedValue({ changed: 3, remembered: true });
  });

  it('asks for the month the card showed', async () => {
    renderScreen();
    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeOnTheScreen();
    expect(tx.quickSortWho).toHaveBeenCalledWith('2026-11', 0);
  });

  it('saves an answer, refreshes, and moves to the next payee', async () => {
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));
    await waitFor(() => expect(tx.setCounterparty).toHaveBeenCalledWith('txn-1', 'BUSINESS'));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('Not sure moves on without saving anything', async () => {
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeOnTheScreen();
    expect(tx.setCounterparty).not.toHaveBeenCalled();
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
    tx.quickSortWho.mockResolvedValue({ questions: [who(1)], total: 1 });
    renderScreen();
    await screen.findByText('SAMPLE PAYEE 1');
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Done' }));
    expect(goBack).toHaveBeenCalled();
  });

  it("shows the payee's pattern without calling its payments waiting", async () => {
    tx.quickSortWho.mockResolvedValue({ questions: [{ ...who(1), allPayments: 3, firstDate: '2026-11-08', typicalLow: 900, typicalHigh: 1200, recent: who(1).samples }], total: 1 });
    renderScreen();
    expect(await screen.findByText(/3 payments since/)).toBeOnTheScreen();
    expect(screen.queryByText(/waiting/)).not.toBeOnTheScreen();
  });
});
