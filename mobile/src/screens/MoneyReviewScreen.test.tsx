import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MoneyReviewScreen } from './MoneyReviewScreen';
import { inflowApi, transactionsApi } from '../api/endpoints';
import type { InflowKind, UnresolvedSender } from '../types';
import { expectHaptics } from '../test/haptics';

jest.mock('../api/endpoints', () => ({
  inflowApi: { unresolved: jest.fn(), kinds: jest.fn(), setChoice: jest.fn(), clearChoice: jest.fn(), createKind: jest.fn() },
  transactionsApi: { linkRefund: jest.fn(), unlinkRefund: jest.fn() },
}));

jest.mock('../lib/invalidateFinancialData', () => ({
  invalidateFinancialData: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const inflow = inflowApi as jest.Mocked<typeof inflowApi>;

const asha: UnresolvedSender = {
  sampleTransactionId: 't1', label: 'ASHA VERMA', senderKnown: true, count: 2, senderPaymentCount: 5, total: 7000,
  latestDate: '2026-08-20', accountName: 'Savings One',
  rows: [
    { id: 't1', date: '2026-08-20', amount: 2000, description: 'UPI-ASHA VERMA', accountName: 'Savings One' },
    { id: 't0', date: '2026-08-03', amount: 5000, description: 'UPI-ASHA VERMA', accountName: 'Savings One' },
  ],
};
const family: InflowKind = { id: 'k2', name: 'Family support', countsAsIncome: true, builtIn: 'FAMILY_SUPPORT' };

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const route = { key: 'MoneyReview-1', name: 'MoneyReview' as const, params: { start: '2026-08-01', end: '2026-08-31' } };
  return render(
    <QueryClientProvider client={queryClient}>
      <MoneyReviewScreen route={route} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  inflow.kinds.mockResolvedValue([family]);
});

describe('MoneyReviewScreen', () => {
  it('lists senders for the period it was opened with', async () => {
    inflow.unresolved.mockResolvedValue([asha]);
    renderScreen();
    expect(await screen.findByText('ASHA VERMA')).toBeOnTheScreen();
    expect(inflow.unresolved).toHaveBeenCalledWith('2026-08-01', '2026-08-31');
  });

  it('removes a sender once every payment from them is set, and offers undo', async () => {
    inflow.unresolved.mockResolvedValueOnce([asha]).mockResolvedValue([]);
    inflow.setChoice.mockResolvedValue({} as never);
    inflow.clearChoice.mockResolvedValue({} as never);
    renderScreen();
    fireEvent.press(await screen.findByText('ASHA VERMA'));
    fireEvent.press(await screen.findByText('Family support'));
    fireEvent.press(screen.getByText('Every payment from ASHA VERMA (5)'));
    await waitFor(() => expect(inflow.setChoice).toHaveBeenCalledWith('t1', 'k2', 'SENDER'));
    expect(await screen.findByText("No payments waiting for review")).toBeOnTheScreen();
    // The kind pick ticked; the save gives one success.
    expectHaptics({ selection: 1, success: 1 });
    fireEvent.press(screen.getByText('Undo'));
    await waitFor(() => expect(inflow.clearChoice).toHaveBeenCalledWith('t1', 'SENDER'));
    await waitFor(() => expectHaptics({ selection: 1, success: 2 }));
  });

  it('gives one error when the choice cannot be saved', async () => {
    inflow.unresolved.mockResolvedValue([asha]);
    inflow.setChoice.mockRejectedValueOnce(new Error('down'));
    renderScreen();
    fireEvent.press(await screen.findByText('ASHA VERMA'));
    fireEvent.press(await screen.findByText('Family support'));
    fireEvent.press(screen.getByText('Every payment from ASHA VERMA (5)'));
    expect(await screen.findByText("We couldn't save this choice. Please try again.")).toBeOnTheScreen();
    expectHaptics({ selection: 1, error: 1 });
    expect(screen.getByText('Every payment from ASHA VERMA (5)')).toBeOnTheScreen(); // still open, to try again
  });

  describe('a likely refund', () => {
    const [first, second] = asha.rows;
    const trainApp: UnresolvedSender = { ...asha, label: 'TRAIN APP', rows: [
      { ...first, amount: 280, date: '2026-10-31', refundSuggestion: { purchaseTransactionId: 'p1', label: 'Train App', date: '2026-10-27', amount: 421, costAfter: 141 } }, second,
    ] };
    const QUESTION = 'Is this a refund for your ₹421 payment on 27 Oct?';
    beforeEach(() => {
      jest.mocked(transactionsApi.linkRefund).mockResolvedValue({} as never);
      jest.mocked(transactionsApi.unlinkRefund).mockResolvedValue({} as never);
    });

    it('asks its own question and leaves the sender the other payment', async () => {
      inflow.unresolved.mockResolvedValue([trainApp]);
      inflow.setChoice.mockResolvedValue({} as never);
      renderScreen();
      expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
      fireEvent.press(screen.getByText('TRAIN APP'));
      fireEvent.press(await screen.findByText('Family support'));
      fireEvent.press(screen.getByText('Just this one'));
      await waitFor(() => expect(inflow.setChoice).toHaveBeenCalledWith('t0', 'k2', 'ROW'));
      expect(screen.getByText(QUESTION)).toBeOnTheScreen();
    });

    it('keeps the answer after the list drops it, and brings the question back on Undo', async () => {
      const only = { ...trainApp, count: 1, rows: [trainApp.rows[0]] };
      inflow.unresolved.mockResolvedValueOnce([only]).mockResolvedValueOnce([]).mockResolvedValue([only]);
      renderScreen();
      fireEvent.press(await screen.findByRole('button', { name: 'Yes, refund' }));
      expect(await screen.findByText('Done. This now cost you ₹141.')).toBeOnTheScreen();
      await waitFor(() => expect(inflow.unresolved).toHaveBeenCalledTimes(2));
      expect(screen.getByText('Done. This now cost you ₹141.')).toBeOnTheScreen();
      expect(screen.queryByText('No payments waiting for review')).not.toBeOnTheScreen();
      fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    });

    it('keeps "Not sure" with its Undo while the payment stays in the list', async () => {
      const only = { ...trainApp, count: 1, rows: [trainApp.rows[0]] };
      const marked = { ...only, rows: [{ ...only.rows[0], refundSuggestion: null }] };
      inflow.unresolved.mockResolvedValueOnce([only]).mockResolvedValue([marked]);
      renderScreen();
      fireEvent.press(await screen.findByRole('button', { name: 'No' }));
      fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
      expect(await screen.findByText('TRAIN APP')).toBeOnTheScreen(); // the list has loaded again
      expect(screen.getByText('It stays in this list.')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
    });

    it('drops an undone question once the full picker answers it, though the reload after Undo failed', async () => {
      const only = { ...trainApp, count: 1, rows: [trainApp.rows[0]] };
      inflow.unresolved.mockResolvedValueOnce([only]).mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
      inflow.setChoice.mockResolvedValue({} as never);
      renderScreen();
      fireEvent.press(await screen.findByRole('button', { name: 'Yes, refund' }));
      fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
      expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
      await waitFor(() => expect(inflow.unresolved).toHaveBeenCalledTimes(3));
      fireEvent.press(screen.getByRole('button', { name: 'No' }));
      fireEvent.press(screen.getByRole('button', { name: 'More choices' }));
      fireEvent.press(await screen.findByText('Family support'));
      fireEvent.press(screen.getByText('Just this one'));
      expect(await screen.findByText('No payments waiting for review')).toBeOnTheScreen();
      expect(screen.queryByText(QUESTION)).not.toBeOnTheScreen();
    });

    it('More choices opens the full picker for that payment alone', async () => {
      inflow.unresolved.mockResolvedValue([trainApp]);
      inflow.setChoice.mockResolvedValue({} as never);
      renderScreen();
      fireEvent.press(await screen.findByRole('button', { name: 'No' }));
      fireEvent.press(screen.getByRole('button', { name: 'More choices' }));
      fireEvent.press(await screen.findByText('Family support'));
      fireEvent.press(screen.getByText('Just this one'));
      await waitFor(() => expect(inflow.setChoice).toHaveBeenCalledWith('t1', 'k2', 'ROW'));
    });
  });

  it('sets one payment on its own', async () => {
    inflow.unresolved.mockResolvedValue([asha]);
    inflow.setChoice.mockResolvedValue({} as never);
    renderScreen();
    fireEvent.press(await screen.findByText('ASHA VERMA'));
    fireEvent.press(await screen.findByText('Family support'));
    fireEvent.press(screen.getByText('Just this one'));
    fireEvent.press(screen.getByText('2026-08-03'));
    await waitFor(() => expect(inflow.setChoice).toHaveBeenCalledWith('t0', 'k2', 'ROW'));
  });
});
