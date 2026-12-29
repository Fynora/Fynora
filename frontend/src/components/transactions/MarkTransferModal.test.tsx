import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { transactionsApi } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { MarkTransferModal } from './MarkTransferModal';

// Moved from the old page's tests with the window.
vi.mock('../../api/endpoints', () => ({ transactionsApi: { search: vi.fn(), markTransfer: vi.fn() } }));

const txn = (more: Partial<Transaction>) => ({
  id: 't1', accountId: 'a1', date: '2026-08-15', description: 'X', merchant: 'Self', amount: 1299, type: 'EXPENSE', reconciliationStatus: 'OK', ...more,
}) as Transaction;

it('offers only the other side: another account, the other direction, not already paired', async () => {
  const other = { accountId: 'a2', type: 'INCOME' } as const;
  const content = [
    txn({}), txn({ id: 't2', ...other, merchant: 'Already Paired', reconciliationStatus: 'TRANSFER', awaitingTransferPartner: false }),
    txn({ id: 't3', ...other, merchant: 'Awaiting Partner', reconciliationStatus: 'TRANSFER', awaitingTransferPartner: true }),
    txn({ id: 't4', type: 'INCOME', merchant: 'Same Account' }), txn({ id: 't5', accountId: 'a2', merchant: 'Same Direction' }), txn({ id: 't6', ...other, merchant: 'Other Side' }),
  ];
  vi.mocked(transactionsApi.search).mockResolvedValue({ content, page: 0, size: 10, totalElements: 6, totalPages: 1 });
  const marked = txn({ reconciliationStatus: 'TRANSFER' });
  vi.mocked(transactionsApi.markTransfer).mockResolvedValue(marked);
  const onMarked = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><MarkTransferModal transaction={txn({})} onClose={() => {}} onMarked={onMarked} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText(/search by description/i), 'a');
  expect(await screen.findByText('Other Side')).toBeInTheDocument();
  expect(screen.getByText('Awaiting Partner')).toBeInTheDocument();
  // Asked of the server, or ten payments the same way would leave no room for the right one.
  expect(transactionsApi.search).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'INCOME' }));
  for (const name of ['Already Paired', 'Same Account', 'Same Direction']) expect(screen.queryByText(name)).not.toBeInTheDocument();
  await user.click(screen.getByText('Other Side'));
  expect(transactionsApi.markTransfer).toHaveBeenCalledExactlyOnceWith('t1', 't6');
  expect(onMarked).toHaveBeenCalledExactlyOnceWith(marked);
});
