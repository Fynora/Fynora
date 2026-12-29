import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CategoryOption, CategoryTotal } from '../../api/endpoints';
import type { LedgerView } from '../../lib/ledgerAddress';
import type { Account } from '../../types';
import { FilterBar } from './FilterBar';

const ALL: LedgerView = { period: { kind: 'all' }, sortOpen: false };
const categories = ['Food', 'Travel', 'Health'].map((name, i) => ({ id: `c${i}`, name, icon: 'tag', color: 'blue', isSystem: true })) as CategoryOption[];
const counts = [{ categoryId: 'c0', spending: 10, count: 3 }, { categoryId: 'c1', spending: 90, count: 12 }, { categoryId: null, spending: 1, count: 40 }] as CategoryTotal[];
const accounts = [{ id: 'a1', name: 'Sample Savings', bank: { shortName: 'B' } }, { id: 'a2', name: '', bank: { shortName: 'Other Bank' } }] as Account[];
const onFilter = vi.fn(); const onClear = vi.fn();

function show(view: Partial<LedgerView> = {}, more: { waiting?: number; payeeName?: string } = {}) {
  render(<FilterBar view={{ ...ALL, ...view }} categories={categories} counts={counts} accounts={accounts} waiting={more.waiting ?? 0} payeeName={more.payeeName} onFilter={onFilter} onClear={onClear} />);
  return userEvent.setup();
}
const press = (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) => user.click(screen.getByRole('button', { name }));
beforeEach(() => { onFilter.mockClear(); onClear.mockClear(); });

it('switches between everything, money out and money in', async () => {
  const user = show({ type: 'EXPENSE' });
  expect(screen.getByRole('button', { name: 'Money out' })).toHaveAttribute('aria-pressed', 'true');
  await press(user, 'Money in');
  expect(onFilter).toHaveBeenLastCalledWith({ type: 'INCOME' });
  await press(user, 'All');
  expect(onFilter).toHaveBeenLastCalledWith({ type: undefined });
});

describe('categories', () => {
  it('lists those with payments, most first, with how many', async () => {
    const user = show();
    await press(user, 'Category');
    const box = screen.getByRole('dialog', { name: 'Category' });
    expect(within(box).getAllByRole('button').map((b) => b.textContent)).toEqual(['All categories', 'Travel12', 'Food3']);
    await user.click(within(box).getByRole('button', { name: 'Travel, 12 payments' }));
    expect(onFilter).toHaveBeenCalledExactlyOnceWith({ categoryId: 'c1' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the chosen one in the list at none', async () => {
    const user = show({ categoryId: 'c2' });
    await press(user, 'Category: Health');
    expect(screen.getByRole('button', { name: 'Health, no payments' })).toHaveAttribute('aria-pressed', 'true');
    await press(user, 'All categories');
    expect(onFilter).toHaveBeenCalledWith({ categoryId: undefined });
  });
});

it('filters by account, named as the person named it or by its bank', async () => {
  const user = show({ accountId: 'a1' });
  await press(user, 'Account: Sample Savings');
  await press(user, 'Other Bank');
  expect(onFilter).toHaveBeenLastCalledWith({ accountId: 'a2' });
  await press(user, 'Account: Sample Savings');
  await press(user, 'All accounts');
  expect(onFilter).toHaveBeenLastCalledWith({ accountId: undefined });
});

describe('the Filters box', () => {
  it('sets and clears each of its filters', async () => {
    const user = show({ status: 'REFUND', international: false });
    await press(user, 'Filters, 2 on');
    await press(user, 'Check category');
    expect(onFilter).toHaveBeenLastCalledWith({ needsReview: true });
    await press(user, 'Transfer');
    expect(onFilter).toHaveBeenLastCalledWith({ status: 'TRANSFER' });
    await press(user, 'Refund');
    expect(onFilter).toHaveBeenLastCalledWith({ status: undefined });
    await press(user, 'International');
    expect(onFilter).toHaveBeenLastCalledWith({ international: true });
    await press(user, 'Domestic');
    expect(onFilter).toHaveBeenLastCalledWith({ international: undefined });
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
  });

  it.each([
    ['100', '2,500.50', { amountMin: 100, amountMax: 2500.5 }],
    ['', '40', { amountMin: undefined, amountMax: 40 }],
    ['50', '50', { amountMin: 50, amountMax: 50 }],
    ['', '', { amountMin: undefined, amountMax: undefined }],
  ])('takes the amounts "%s" and "%s"', async (min, max, patch) => {
    const user = show({ amountMin: 7 });
    await press(user, 'Filters, 1 on');
    await user.clear(screen.getByLabelText('Lowest amount'));
    if (min) await user.type(screen.getByLabelText('Lowest amount'), min);
    if (max) await user.type(screen.getByLabelText('Highest amount'), max);
    await press(user, 'Show these amounts');
    expect(onFilter).toHaveBeenCalledExactlyOnceWith(patch);
  });

  it.each([
    ['500', '100', 'The lowest amount is above the highest.'],
    ['1.234', '', 'Type an amount like 450 or 450.50.'],
    ['abc', '', 'Type an amount like 450 or 450.50.'],
    ['-5', '', 'Type an amount like 450 or 450.50.'],
  ])('refuses "%s" to "%s"', async (min, max, words) => {
    const user = show();
    await press(user, 'Filters');
    await user.type(screen.getByLabelText('Lowest amount'), min);
    if (max) await user.type(screen.getByLabelText('Highest amount'), max);
    await press(user, 'Show these amounts');
    expect(screen.getByRole('alert')).toHaveTextContent(words);
    expect(onFilter).not.toHaveBeenCalled();
  });
});

describe('what is on', () => {
  it.each([
    [{ payeeOf: 't9' }, "One payee's payments", { payeeOf: undefined, personOf: undefined }],
    [{ accountId: 'a1' }, 'Sample Savings', { accountId: undefined }],
    [{ categoryId: 'c0' }, 'Food', { categoryId: undefined }],
    [{ type: 'EXPENSE' }, 'Money out', { type: undefined }],
    [{ status: 'TRANSFER' }, 'Transfer', { status: undefined }],
    [{ needsReview: true }, 'Check category', { needsReview: undefined }],
    [{ international: true }, 'International', { international: undefined }],
    [{ amountMin: 5, amountMax: 9 }, '₹5 to ₹9', { amountMin: undefined, amountMax: undefined }],
  ] as [Partial<LedgerView>, string, Partial<LedgerView>][])('%o has a chip that takes it off', async (view, name, patch) => {
    const user = show(view);
    await press(user, `Remove filter: ${name}`);
    expect(onFilter).toHaveBeenCalledExactlyOnceWith(patch);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('has a way to clear them all when there are several', async () => {
    const user = show({ type: 'EXPENSE', categoryId: 'c0' }, {});
    await press(user, 'Clear filters');
    expect(onClear).toHaveBeenCalledOnce();
  });

  it('gives focus to the chip beside the one taken off', async () => {
    const user = show({ type: 'EXPENSE', accountId: 'a1' });
    await press(user, 'Remove filter: Sample Savings');
    expect(screen.getByRole('button', { name: 'Remove filter: Money out' })).toHaveFocus();
  });

  it('shows no chips when nothing is on', () => {
    show();
    expect(screen.queryByRole('button', { name: /^Remove filter/ })).not.toBeInTheDocument();
  });
});

describe('Quick sort', () => {
  it('says how many are waiting, and opens and closes', async () => {
    const user = show({}, { waiting: 3 });
    await press(user, '3 payees to check, Quick sort');
    expect(onFilter).toHaveBeenLastCalledWith({ sortOpen: true });
  });
  it('counts one', () => {
    show({}, { waiting: 1 });
    expect(screen.getByRole('button', { name: '1 payee to check, Quick sort' })).toHaveAttribute('aria-expanded', 'false');
  });
  it('is not there with nothing to sort, or on one person or payee', () => {
    show();
    show({ personOf: 't1' }, { waiting: 3 });
    show({ payeeOf: 't1' }, { waiting: 3 });
    expect(screen.queryByRole('button', { name: /Quick sort/ })).not.toBeInTheDocument();
  });
  it('can still be closed once the last one is answered', async () => {
    const user = show({ sortOpen: true }, { waiting: 0 });
    await press(user, 'Quick sort');
    expect(onFilter).toHaveBeenLastCalledWith({ sortOpen: false });
  });
});
