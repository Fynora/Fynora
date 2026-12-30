import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { accountsApi } from '../../api/endpoints';
import { anAccount, notKnown } from '../../test/accountData';
import type { Account } from '../../types';
import { DeleteAccountDialog } from './DeleteAccountDialog';

vi.mock('../../api/endpoints', () => ({ accountsApi: { remove: vi.fn() } }));
const onDeleted = vi.fn(), onClose = vi.fn();
const show = (account: Account, hasOthers = true) => render(<DeleteAccountDialog account={account} hasOthers={hasOthers} onDeleted={onDeleted} onClose={onClose} />);
const remove = () => fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
const salary = anAccount('a1', 'Salary', { balance: 100, transactionsCount: 3, statementsCount: 1 });

beforeEach(() => { vi.clearAllMocks(); vi.mocked(accountsApi.remove).mockResolvedValue({} as never); });

it('says what deleting does, and starts on the button that keeps it', async () => {
  const { container } = show(salary);
  expect(screen.getByRole('alertdialog', { name: 'Delete Salary from Fynora?' })).toHaveAccessibleDescription(/^Nothing changes at your bank\./);
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Its 3 transactions leave your totals, budgets and reports, for past months too.',
    'Its ₹100.00 is no longer counted in your net worth here.',
    'Its statement stays in Statement History for 7 days, to download.',
    'Any refunds or card payments matched with your other accounts lose that match.',
  ]);
  expect(screen.getByText("This can't be undone.")).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
  expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(accountsApi.remove).not.toHaveBeenCalled();
});

it('has no list for an account with nothing in it', () => {
  show(anAccount('a1', 'Old', notKnown));
  expect(screen.queryByRole('list')).toBeNull();
});

it('sends one request for two quick presses', async () => {
  show(salary);
  remove(); remove();
  await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  expect(accountsApi.remove).toHaveBeenCalledExactlyOnceWith('a1');
});

it('counts one that is already gone as deleted, as after a lost reply', async () => {
  vi.mocked(accountsApi.remove).mockRejectedValueOnce(new Error('offline')).mockRejectedValue({ response: { status: 404, data: { errorCode: 'NOT_FOUND' } } });
  show(salary);
  remove();
  expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't delete this account. Please try again.");
  expect(onDeleted).not.toHaveBeenCalled();
  remove();
  await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
});

it('does not take any other 404 for that', async () => {
  vi.mocked(accountsApi.remove).mockRejectedValue({ response: { status: 404, data: {} } });
  show(salary);
  remove();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(onDeleted).not.toHaveBeenCalled();
});
