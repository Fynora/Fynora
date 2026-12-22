import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WhoIsThisModal } from './WhoIsThisModal';
import { transactionsApi } from '../api/endpoints';
import type { WhoQuestion } from '../types';

vi.mock('../api/endpoints', () => ({
  transactionsApi: {
    quickSortWho: vi.fn(), setCounterparty: vi.fn(), quickSortWhoSkip: vi.fn(), quickSortWhoAskSkippedAgain: vi.fn(),
  },
}));

function who(n: number): WhoQuestion {
  return {
    anchorTransactionId: `txn-${n}`, payee: `SAMPLE PAYEE ${n}`, payments: 3, total: 900, latestDate: '2026-11-20',
    samples: [{ id: `txn-${n}`, date: '2026-11-20', description: 'UPI/SAMPLE/REF', amount: 300, type: 'EXPENSE' }],
    id: `who:vpa:sample${n}`,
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
    vi.mocked(transactionsApi.quickSortWho).mockReset().mockResolvedValue({ questions: [who(1), who(2)], total: 2, skipped: 0 });
    vi.mocked(transactionsApi.setCounterparty).mockReset().mockResolvedValue({ changed: 3, remembered: true });
    vi.mocked(transactionsApi.quickSortWhoSkip).mockReset().mockResolvedValue({ askAgainAt: '2027-01-20T00:00:00Z' });
    vi.mocked(transactionsApi.quickSortWhoAskSkippedAgain).mockReset().mockResolvedValue({ cleared: 1 });
  });

  it('asks for the month the card showed', async () => {
    renderModal();
    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeInTheDocument();
    // No skip parameter: that is how the server tells this build from one before saved skips.
    expect(transactionsApi.quickSortWho).toHaveBeenCalledWith('2026-11');
  });

  it('saves an answer and moves to the next payee', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));
    await waitFor(() => expect(transactionsApi.setCounterparty).toHaveBeenCalledWith('txn-1', 'BUSINESS'));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
  });

  it('Not sure saves a skip, says nothing about who the payee is, and moves on', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(transactionsApi.quickSortWhoSkip).toHaveBeenCalledWith('who:vpa:sample1');
    expect(transactionsApi.setCounterparty).not.toHaveBeenCalled();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  it('opened again, leaves out the payee skipped before and offers to ask it again', async () => {
    // The server's answer after a refresh: the skipped payee left out and counted.
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 })
      .mockResolvedValueOnce({ questions: [who(1)], total: 1, skipped: 0 });
    renderModal();
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(screen.queryByText('SAMPLE PAYEE 1')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));

    expect(await screen.findByText("That's everyone for this month.")).toBeInTheDocument();
    expect(screen.getByText("You skipped 1 payee. It's still not known.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ask the skipped ones again' }));

    expect(transactionsApi.quickSortWhoAskSkippedAgain).toHaveBeenCalled();
    expect(await screen.findByText('SAMPLE PAYEE 1')).toBeInTheDocument();
  });

  it('counts the skips of this visit on the last screen, and none when nothing was skipped', async () => {
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    await screen.findByText('SAMPLE PAYEE 2');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText("You skipped 2 payees. They're still not known.")).toBeInTheDocument();
  });

  it('fetches the next page once this one is done, leaving out every payee dealt with here', async () => {
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(1), who(2)], total: 3, skipped: 0 })
      // A skip still saving when the page is fetched again: the server sends it once more.
      .mockResolvedValueOnce({ questions: [who(1), who(3)], total: 2, skipped: 0 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    await screen.findByText('SAMPLE PAYEE 2');
    await userEvent.click(screen.getByRole('button', { name: 'Person' }));

    expect(await screen.findByText('SAMPLE PAYEE 3')).toBeInTheDocument();
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(transactionsApi.quickSortWho).toHaveBeenCalledTimes(2);
  });

  it('stops when a fetched page brings nothing new, rather than fetching without end', async () => {
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockResolvedValue({ questions: [who(1)], total: 2, skipped: 0 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(transactionsApi.quickSortWho).toHaveBeenCalledTimes(2);
  });

  it("a skip that fails to save still moves on", async () => {
    vi.mocked(transactionsApi.quickSortWhoSkip).mockRejectedValue(new Error('offline'));
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(screen.queryByText(/couldn't/)).not.toBeInTheDocument();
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
    vi.mocked(transactionsApi.quickSortWho).mockResolvedValue({ questions: [{ ...who(1), allPayments: 3, firstDate: '2026-11-08', typicalLow: 900, typicalHigh: 1200, recent: who(1).samples }], total: 1, skipped: 0 });
    renderModal();
    expect(await screen.findByText(/3 payments since/)).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
  });

  it('asks every payee when the server is from before saved skips and sends no ids', async () => {
    // The web app can go live minutes before the server does.
    const old = (n: number) => { const q = who(n); delete q.id; return q; };
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValue({ questions: [old(1), old(2), old(3)], total: 3 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Shop' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    expect(await screen.findByText('SAMPLE PAYEE 3')).toBeInTheDocument();
    expect(transactionsApi.quickSortWhoSkip).not.toHaveBeenCalled();
  });

  it("never says that's everyone while payees not asked yet remain, and Try again saves the skips again", async () => {
    vi.mocked(transactionsApi.quickSortWhoSkip).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(screen.queryByText("That's everyone for this month.")).not.toBeInTheDocument();
    expect(transactionsApi.quickSortWhoSkip).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  it('a next page that fails to load can be tried again without starting over', async () => {
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 0 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(screen.getByText('2 of 2')).toBeInTheDocument();
  });

  it('one Try again is enough after both a skip and the next page failed', async () => {
    vi.mocked(transactionsApi.quickSortWhoSkip).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(transactionsApi.quickSortWho)
      .mockResolvedValueOnce({ questions: [who(1)], total: 2, skipped: 0 })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ questions: [who(2)], total: 1, skipped: 1 });
    renderModal();
    await screen.findByText('SAMPLE PAYEE 1');
    await userEvent.click(screen.getByRole('button', { name: 'Not sure' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SAMPLE PAYEE 2')).toBeInTheDocument();
    expect(vi.mocked(transactionsApi.quickSortWhoSkip).mock.calls.map((c) => c[0])).toEqual([who(1).id, who(1).id]);
  });
});
