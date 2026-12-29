import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import MoneyReview from './MoneyReview';
import { inflowApi, transactionsApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  inflowApi: { unresolved: vi.fn(), kinds: vi.fn(), setChoice: vi.fn(), clearChoice: vi.fn(), createKind: vi.fn() },
  transactionsApi: { linkRefund: vi.fn(), unlinkRefund: vi.fn() },
}));

/** These components refresh cached money figures after a change, so they need a QueryClient. */
function renderQ(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

const asha = {
  sampleTransactionId: 't1', label: 'ASHA VERMA', senderKnown: true, count: 2, senderPaymentCount: 5, total: 7000,
  latestDate: '2026-08-20', accountName: 'Savings One',
  rows: [
    { id: 't1', date: '2026-08-20', amount: 2000, description: 'UPI-ASHA VERMA', accountName: 'Savings One' },
    { id: 't0', date: '2026-08-03', amount: 5000, description: 'UPI-ASHA VERMA', accountName: 'Savings One' },
  ],
};
const family = { id: 'k2', name: 'Family support', countsAsIncome: true, builtIn: 'FAMILY_SUPPORT' as const };

function renderAt(url: string) {
  return renderQ(<MemoryRouter initialEntries={[url]}><MoneyReview /></MemoryRouter>);
}

describe('MoneyReview', () => {
  beforeEach(() => {
    vi.mocked(inflowApi.kinds).mockResolvedValue([family]);
    vi.mocked(inflowApi.unresolved).mockReset();
  });

  it('loads the period from the URL and lists senders', async () => {
    vi.mocked(inflowApi.unresolved).mockResolvedValue([asha]);
    renderAt('/app/money-review?start=2026-08-01&end=2026-08-31');
    expect(await screen.findByText('ASHA VERMA')).toBeInTheDocument();
    expect(inflowApi.unresolved).toHaveBeenCalledWith('2026-08-01', '2026-08-31');
  });

  it('removes a sender once every payment from them is set, and offers undo', async () => {
    vi.mocked(inflowApi.unresolved).mockResolvedValueOnce([asha]).mockResolvedValue([]);
    vi.mocked(inflowApi.setChoice).mockResolvedValue({} as never);
    vi.mocked(inflowApi.clearChoice).mockResolvedValue({} as never);
    renderAt('/app/money-review?start=2026-08-01&end=2026-08-31');
    await userEvent.click(await screen.findByText('ASHA VERMA'));
    await userEvent.click(await screen.findByRole('button', { name: /Family support/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Every payment from ASHA VERMA (5)' }));
    await waitFor(() => expect(inflowApi.setChoice).toHaveBeenCalledWith('t1', 'k2', 'SENDER'));
    expect(await screen.findByText("No payments waiting for review")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(inflowApi.clearChoice).toHaveBeenCalledWith('t1', 'SENDER'));
  });

  it('sets one payment on its own', async () => {
    vi.mocked(inflowApi.unresolved).mockResolvedValue([asha]);
    vi.mocked(inflowApi.setChoice).mockResolvedValue({} as never);
    renderAt('/app/money-review?start=2026-08-01&end=2026-08-31');
    await userEvent.click(await screen.findByText('ASHA VERMA'));
    await userEvent.click(await screen.findByRole('button', { name: /Family support/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Just this one' }));
    await userEvent.click(screen.getByRole('button', { name: /2026-08-03/ }));
    await waitFor(() => expect(inflowApi.setChoice).toHaveBeenCalledWith('t0', 'k2', 'ROW'));
  });

  describe('a payment that may be a refund', () => {
    const credit = {
      id: 'c1', date: '2026-10-31', amount: 280, description: 'UPI TRAIN APP', accountName: 'Savings One',
      refundSuggestion: { purchaseTransactionId: 'p1', label: 'Train App', date: '2026-10-27', amount: 421, costAfter: 141 },
    };
    const other = { id: 'c2', date: '2026-10-20', amount: 90, description: 'UPI TRAIN APP', accountName: 'Savings One', refundSuggestion: null };
    const trainApp = {
      sampleTransactionId: 'c1', label: 'Train App', senderKnown: true, count: 2, senderPaymentCount: 5, total: 370,
      latestDate: '2026-10-31', accountName: 'Savings One', rows: [credit, other],
    };
    const left = { ...trainApp, sampleTransactionId: 'c2', count: 1, total: 90, latestDate: '2026-10-20', rows: [other] };
    const url = '/app/money-review?start=2026-10-01&end=2026-10-31';

    beforeEach(() => {
      vi.mocked(transactionsApi.linkRefund).mockReset().mockResolvedValue({} as never);
      vi.mocked(transactionsApi.unlinkRefund).mockReset().mockResolvedValue({} as never);
    });

    it('asks about it, keeps the rest of the sender, and keeps the answer on screen with its Undo', async () => {
      vi.mocked(inflowApi.unresolved).mockResolvedValueOnce([trainApp]).mockResolvedValueOnce([left]).mockResolvedValue([trainApp]);
      renderAt(url);
      await userEvent.click(await screen.findByRole('button', { name: 'Yes, refund' }));
      expect(await screen.findByText('Done. This now cost you ₹141.')).toBeInTheDocument();
      await waitFor(() => expect(inflowApi.unresolved).toHaveBeenCalledTimes(2));
      expect(screen.getByText('Done. This now cost you ₹141.')).toBeInTheDocument();
      expect(screen.getByText('1 payment · latest 20 Oct 2026 · Savings One')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(inflowApi.unresolved).toHaveBeenCalledTimes(3));
      expect(await screen.findAllByRole('button', { name: 'Yes, refund' })).toHaveLength(1);
      expect(screen.queryByText(/This now cost you/)).not.toBeInTheDocument();
    });

    it('does not say the list is empty while the last answer can still be undone', async () => {
      vi.mocked(inflowApi.unresolved).mockResolvedValueOnce([{ ...trainApp, rows: [credit] }]).mockResolvedValue([]);
      renderAt(url);
      await userEvent.click(await screen.findByRole('button', { name: 'Yes, refund' }));
      await waitFor(() => expect(inflowApi.unresolved).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
      expect(screen.queryByText('No payments waiting for review')).not.toBeInTheDocument();
    });

    it('lets an undone question go once the list no longer has it', async () => {
      vi.mocked(inflowApi.unresolved).mockResolvedValueOnce([{ ...trainApp, rows: [credit] }]).mockResolvedValue([]);
      renderAt(url);
      await userEvent.click(await screen.findByRole('button', { name: 'Yes, refund' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      expect(await screen.findByText('No payments waiting for review')).toBeInTheDocument();
      expect(screen.queryByTestId('refund-question')).not.toBeInTheDocument();
    });

    it('Not sure lists the payment with its sender again', async () => {
      const asked = { ...trainApp, rows: [{ ...credit, refundSuggestion: null }, other] };
      vi.mocked(inflowApi.unresolved).mockResolvedValueOnce([trainApp]).mockResolvedValue([asked]);
      renderAt(url);
      await userEvent.click(await screen.findByRole('button', { name: 'No' }));
      await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
      expect(await screen.findByText('It stays in this list.')).toBeInTheDocument();
      expect(await screen.findByText('2 payments · latest 31 Oct 2026 · Savings One')).toBeInTheDocument();
    });

    it('More choices opens the full picker for that payment only, and closing it asks again', async () => {
      vi.mocked(inflowApi.unresolved).mockResolvedValue([trainApp]);
      vi.mocked(inflowApi.setChoice).mockReset().mockResolvedValue({} as never);
      renderAt(url);
      await userEvent.click(await screen.findByRole('button', { name: 'No' }));
      await userEvent.click(screen.getByRole('button', { name: 'More choices' }));
      const opened = screen.getByRole('button', { expanded: true });
      expect(opened).toHaveTextContent('1 payment · latest 31 Oct 2026');
      expect(opened).toHaveFocus();
      await userEvent.click(opened);
      expect(screen.getByRole('button', { name: 'Yes, refund' })).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'No' }));
      await userEvent.click(screen.getByRole('button', { name: 'More choices' }));
      await userEvent.click(screen.getByRole('button', { name: /Family support/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Just this one' }));
      await waitFor(() => expect(inflowApi.setChoice).toHaveBeenCalledWith('c1', 'k2', 'ROW'));
    });
  });
});
