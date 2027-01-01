import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { categoriesApi, peopleApi, transactionsApi } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { EditTransactionModal } from './EditTransactionModal';

// Moved from the old page's tests with the window. What the version adds is in TransactionPanel.test.tsx.
vi.mock('../../api/endpoints', () => ({
  transactionsApi: { search: vi.fn(), update: vi.fn(), similar: vi.fn() },
  categoriesApi: { list: vi.fn(), options: vi.fn(), create: vi.fn(), usage: vi.fn(), delete: vi.fn() },
  peopleApi: { personOf: vi.fn(), person: vi.fn(), setRelationship: vi.fn(), suggestions: vi.fn() },
}));

const shown = {
  id: 't1', accountId: 'a1', categoryId: 'c1', categoryName: 'Shopping', date: '2026-08-15', description: 'SAMPLE SHOP', merchant: 'Sample Shop', amount: 1299, type: 'EXPENSE',
  tags: [], notes: null, reconciliationStatus: 'OK', counterpartyType: 'UNKNOWN',
} as unknown as Transaction;
const onSaved = vi.fn();

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><EditTransactionModal transaction={shown} onClose={() => {}} onSaved={onSaved} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
type User = ReturnType<typeof show>;
const box = () => screen.getByRole('combobox', { name: 'Category' });
const save = (user: User) => user.click(screen.getByRole('button', { name: 'Save changes' }));
async function pickGroceries(user: User) {
  await user.click(box());
  await user.type(await screen.findByPlaceholderText('Search categories'), 'Groceries');
  await user.click(await screen.findByRole('option', { name: 'Groceries' }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(transactionsApi.update).mockResolvedValue(shown);
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 0, keptByUser: 0 });
  vi.mocked(categoriesApi.list).mockResolvedValue([
    { id: 'c1', name: 'Shopping', isSystem: false, icon: 'tag', color: 'gray' }, { id: 'c2', name: 'Groceries', isSystem: false, icon: 'tag', color: 'gray' }]);
  vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] });
  vi.mocked(peopleApi.personOf).mockRejectedValue(new Error('404'));
  vi.mocked(peopleApi.suggestions).mockResolvedValue({ items: [], expected: [] } as never);
});

it('does not save over a new category that is still being made', async () => {
  const user = show();
  await user.click(box());
  await user.click(await screen.findByRole('button', { name: 'New category' }));
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  expect(screen.getByText('Save or cancel the category first.')).toBeInTheDocument();
});

it('saves a category picked from the list', async () => {
  const user = show();
  expect(box()).toHaveTextContent('Shopping');
  await pickGroceries(user);
  expect(box()).toHaveTextContent('Groceries');
  await save(user);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(true, shown));
  expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ categoryName: 'Groceries' }));
});

it("asks whether to change the payee's other payments, and sends the answer", async () => {
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 3, keptByUser: 0 });
  const user = show();
  await pickGroceries(user);
  await save(user);
  await user.click(await screen.findByRole('button', { name: 'All 4' }));
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ categoryName: 'Groceries', applyTo: 'SIMILAR' })));
});

it('asks whether a tagged person still is what the tag says, and No takes it off and changes all', async () => {
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 3, keptByUser: 0 });
  vi.mocked(peopleApi.personOf).mockResolvedValue({ personKey: 'vpa:sample.cook', label: 'Sample Cook' });
  vi.mocked(peopleApi.person).mockResolvedValue({ personKey: 'vpa:sample.cook', label: 'Sample Cook', owedToUser: 0, since: null, family: false, timeline: [], rules: [], relationship: 'COOK' });
  vi.mocked(peopleApi.setRelationship).mockResolvedValue({ filed: 0, undoId: null });
  const user = show();
  await pickGroceries(user);
  await save(user);
  await user.click(await screen.findByRole('button', { name: 'No' }));
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ categoryName: 'Groceries', applyTo: 'SIMILAR' })));
  expect(peopleApi.setRelationship).toHaveBeenCalledWith('vpa:sample.cook', null);
});

it('does not save when the question is closed', async () => {
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 3, keptByUser: 0 });
  const user = show();
  await pickGroceries(user);
  await save(user);
  await screen.findByTestId('category-scope-dialog');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByTestId('category-scope-dialog')).not.toBeInTheDocument());
  expect(transactionsApi.update).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
});

it('asks nothing when the description changes too, and sends no scope', async () => {
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 3, keptByUser: 0 });
  const user = show();
  await pickGroceries(user);
  await user.type(screen.getByLabelText('Description'), ' edited');
  await save(user);
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalled());
  expect(transactionsApi.similar).not.toHaveBeenCalled();
  expect(vi.mocked(transactionsApi.update).mock.calls[0][1]).not.toHaveProperty('applyTo');
});

it('asks nothing when the category is unchanged', async () => {
  const user = show();
  await save(user);
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(false, shown));
  expect(transactionsApi.similar).not.toHaveBeenCalled();
});

it('makes a new category in place and chooses it', async () => {
  vi.mocked(categoriesApi.create).mockResolvedValue({ id: 'c3', name: 'Travel', isSystem: false, icon: 'tag', color: 'gray' });
  const user = show();
  await user.click(box());
  await user.type(await screen.findByPlaceholderText('Search categories'), 'Travel');
  await user.click(await screen.findByText('Create "Travel"'));
  expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText('Category name')).toHaveValue('Travel');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(box()).toHaveTextContent('Travel'));
  expect(categoriesApi.create).toHaveBeenCalledWith('Travel', 'plane', 'blue');
});

it('does not save without a date, which would keep the old one and say it was saved', async () => {
  const user = show();
  await user.clear(screen.getByLabelText('Date'));
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await user.type(screen.getByLabelText('Date'), '2026-08-16');
  await save(user);
  expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ date: '2026-08-16' }));
});

// Deleting the category moves its payments to another one, which is a newer version of this payment too.
it('is not taken for changed after its own category is deleted from here', async () => {
  vi.mocked(categoriesApi.usage).mockResolvedValue({ transactionCount: 0, budgetCount: 0, recurringRuleCount: 0, categoryRuleCount: 0 } as never);
  vi.mocked(transactionsApi.search).mockResolvedValue({ content: [{ ...shown, categoryName: 'Groceries', version: 5 }], page: 0, size: 100, totalElements: 1, totalPages: 1 });
  const user = show();
  await user.click(box());
  await user.click(await screen.findByRole('button', { name: 'Delete Shopping' }));
  await user.click(await screen.findByRole('button', { name: /^Delete/ }));
  await waitFor(() => expect(box()).toHaveTextContent('Groceries'));
  await save(user);
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ categoryName: 'Groceries', version: 5 })));
});
