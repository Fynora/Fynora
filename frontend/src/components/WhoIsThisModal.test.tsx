import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WhoIsThisModal } from './WhoIsThisModal';
import { transactionsApi } from '../api/endpoints';
import type { WhoQuestion } from '../types';

vi.mock('../api/endpoints', () => ({
  transactionsApi: { quickSortWho: vi.fn(), setCounterparty: vi.fn() },
}));

function who(n: number): WhoQuestion {
  return {
    anchorTransactionId: `txn-${n}`, payee: `SAMPLE PAYEE ${n}`, payments: 3, total: 900, latestDate: '2026-11-20',
    samples: [{ id: `txn-${n}`, date: '2026-11-20', description: 'UPI/SAMPLE/REF', amount: 300, type: 'EXPENSE' }],
  };
}

function renderModal(onClose = vi.fn(), client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WhoIsThisModal month="2026-11" open onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return client;
}

describe('WhoIsThisModal', () => {
  beforeEach(() => {
    vi.mocked(transactionsApi.quickSortWho).mockReset().mockResolvedValue({ questions: [who(1), who(2)], total: 2 });
    vi.mocked(transactionsApi.setCounterparty).mockReset().mockResolvedValue({ changed: 3, remembered: true });
  });

  it('asks for the month the card showed', async () => {
    renderModal();
    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeInTheDocument();
    expect(transactionsApi.quickSortWho).toHaveBeenCalledWith('2026-11', 0);
  });

  it('saves an answer and moves to the next payee', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));
    await waitFor(() => expect(transactionsApi.setCounterparty).toHaveBeenCalledWith('txn-1', 'BUSINESS'));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
  });

  it('Not sure moves on without saving anything', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(transactionsApi.setCounterparty).not.toHaveBeenCalled();
  });

  it('says when every payee is done', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    await screen.findByText('SAMPLE PAYEE 2');
    await userEvent.click(screen.getByRole('button', { name: 'Bank' }));
    expect(await screen.findByText("That's everyone for this month.")).toBeInTheDocument();
  });

  it('refreshes the report when it closes', async () => {
    const onClose = vi.fn();
    const client = renderModal(onClose);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['report'] });
    // A business answer can put back what a service tag filed: budgets move too.
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['budgets'] });
  });

  it("shows the payee's pattern without calling its payments waiting", async () => {
    vi.mocked(transactionsApi.quickSortWho).mockResolvedValue({ questions: [{ ...who(1), allPayments: 3, firstDate: '2026-11-08', typicalLow: 900, typicalHigh: 1200, recent: who(1).samples }], total: 1 });
    renderModal();
    expect(await screen.findByText(/3 payments since/)).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
  });
});
