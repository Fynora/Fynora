import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { accountsApi, banksApi } from '../api/endpoints';
import { aBank, aCard, anAccount } from '../test/accountData';
import type { Account } from '../types';
import { EditAccountDialog } from './EditAccountDialog';

vi.mock('../api/endpoints', () => ({ accountsApi: { list: vi.fn(), update: vi.fn() }, banksApi: { list: vi.fn() } }));
const onSaved = vi.fn();
function show(account: Account, answeringWhichBank = false) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <EditAccountDialog account={account} answeringWhichBank={answeringWhichBank} onClose={() => {}} onSaved={onSaved} />
  </QueryClientProvider>);
}
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const sent = () => vi.mocked(accountsApi.update).mock.lastCall![1];
const warning = () => screen.queryByText('Check this against your statement.');
const same = { name: 'Salary', accountType: 'SAVINGS', version: 7 };

const salary = anAccount('a1', 'Salary', { accountNumberMasked: 'XX4821', ifscCode: 'SBIN0XXXXXX', accountHolderName: 'Sample Person', branchName: 'Sample Road', version: 7 });
const card = aCard('c1', 'Card', { creditLimit: 150000, dueDate: '2027-01-04', version: 3 });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(accountsApi.update).mockResolvedValue(salary);
  vi.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank'), aBank('OTHERBANK', 'Second Bank')]);
});

it('shows what is known, and saves only what changed, with the version that was open', async () => {
  const { container } = show(salary);
  expect(screen.getByRole('dialog', { name: 'Edit Salary' })).toBeInTheDocument();
  expect(screen.getByLabelText('Account name')).toHaveFocus();
  expect(screen.getByLabelText('Last 4 digits')).toHaveValue('4821');
  expect(screen.getByLabelText('IFSC')).toHaveValue('SBIN0XXXXXX');
  expect(screen.queryByLabelText('Credit limit')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
  set('Branch', 'New Road');
  save(); save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(accountsApi.update).toHaveBeenCalledExactlyOnceWith('a1', { ...same, branchName: 'New Road' });
});

describe('the warning about recognising statements', () => {
  it.each([['Bank', 'OTHER'], ['Last 4 digits', '1111'], ['IFSC', 'HDFC0XXXXXX'], ['Account holder', 'Someone']])('appears when the %s changes, and goes when it is put back', (label, value) => {
    show(salary);
    const was = screen.getByLabelText<HTMLInputElement>(label).value;
    expect(warning()).toBeNull();
    set(label, value);
    expect(warning()).toBeInTheDocument();
    set(label, was);
    expect(warning()).toBeNull();
  });
  it('does not appear for the name, the branch, or a card\'s limit and date', () => {
    const { unmount } = show(salary);
    set('Account name', 'Pay'); set('Branch', 'x');
    expect(warning()).toBeNull();
    unmount();
    show(card);
    set('Credit limit', '1'); set('Pay by', '2027-02-04');
    expect(warning()).toBeNull();
  });
});

it("empties a card's limit and date, and the other details", async () => {
  const { unmount } = show(card);
  expect(screen.queryByLabelText('IFSC')).toBeNull();
  set('Credit limit', ''); set('Pay by', '');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(sent()).toEqual({ name: 'Card', accountType: 'CREDIT_CARD', version: 3, clearCreditLimit: true, clearDueDate: true });
  unmount();
  show(salary);
  set('Last 4 digits', ''); set('IFSC', ''); set('Account holder', ' '); set('Branch', '');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
  expect(sent()).toEqual({ ...same, accountNumberMasked: '', ifscCode: '', accountHolderName: '', branchName: '' });
});

it('reads the limit and tidies the number and the IFSC', async () => {
  const { unmount } = show(card);
  set('Credit limit', '2,00,000'); set('Pay by', '2027-02-04');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(sent()).toMatchObject({ creditLimit: 200000, dueDate: '2027-02-04' });
  unmount();
  show(salary);
  set('Last 4 digits', '1000 0000 9034'); set('IFSC', ' hdfc0xxxxxx ');
  expect(screen.getByLabelText('Last 4 digits')).toHaveValue('9034');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
  expect(sent()).toMatchObject({ accountNumberMasked: '••••9034', ifscCode: 'HDFC0XXXXXX' });
});

it('treats a stored limit of 0 as none', () => {
  show({ ...card, creditLimit: 0 });
  expect(screen.getByLabelText('Credit limit')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
});

it.each([
  [card, 'Credit limit', '12,50', 'Enter the limit in rupees, like 150000.'],
  [salary, 'Last 4 digits', '12', 'Enter all 4 digits, or leave it empty.'],
  [salary, 'IFSC', 'ABC', 'An IFSC has 4 letters, a zero, then 6 letters or numbers.'],
  [salary, 'Account name', ' ', 'Enter a name.'],
])('does not save what it cannot read (%#)', (account, label, value, words) => {
  show(account);
  set(label, value);
  save();
  expect(screen.getByLabelText(label)).toHaveAccessibleDescription(words);
  expect(screen.getByLabelText(label)).toHaveFocus();
  expect(accountsApi.update).not.toHaveBeenCalled();
});

it('locks what Bank Sync set, says why, and still saves the name', async () => {
  show({ ...salary, primarySource: 'ACCOUNT_AGGREGATOR' });
  for (const label of ['Bank', 'Last 4 digits', 'IFSC']) {
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription("Set by Bank Sync, so it can’t be changed here.");
  }
  set('Account name', 'Pay');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(sent()).toEqual({ ...same, name: 'Pay' });
});

it('keeps what was typed when the account changed meanwhile, and does not undo the other change', async () => {
  vi.mocked(accountsApi.update).mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'ACC_004' } } });
  vi.mocked(accountsApi.list).mockResolvedValue([{ ...salary, name: 'Wages', branchName: 'Far Road', version: 9 }]);
  show(salary);
  set('Account name', 'Pay');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('This account changed while the window was open, so nothing was saved. Account name is now "Wages". Check the details and save again.');
  expect(screen.getByLabelText('Account name')).toHaveValue('Pay');
  expect(screen.getByLabelText('Branch')).toHaveValue('Far Road');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(sent()).toEqual({ ...same, name: 'Pay', version: 9 });
});

describe('answering "Which bank is this?"', () => {
  const unnamed = { ...salary, bank: aBank('OTHER', null) };
  it('asks for the name and the bank only', () => {
    show(unnamed, true);
    expect(screen.getByRole('dialog', { name: 'Which bank is this?' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });
  it('takes "Other bank" as an answer without a request', () => {
    show(unnamed, true);
    save();
    expect(onSaved).toHaveBeenCalledExactlyOnceWith(unnamed);
    expect(accountsApi.update).not.toHaveBeenCalled();
  });
});

it('closes when the same change was already made somewhere else', async () => {
  const now = { ...salary, name: 'Pay', version: 9 };
  vi.mocked(accountsApi.update).mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'ACC_004' } } });
  vi.mocked(accountsApi.list).mockResolvedValue([now]);
  show(salary);
  set('Account name', 'Pay');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(now));
  expect(accountsApi.update).toHaveBeenCalledOnce();
});

it('narrows the banks while searching, and keeps the chosen one listed', async () => {
  vi.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank'), aBank('OTHERBANK', 'Second Bank'), aBank('THIRD', 'Third Bank')]);
  show(salary);
  await screen.findByRole('option', { name: 'Third Bank' });
  set('Search banks', 'second');
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Sample Bank', 'Second Bank', 'Other bank']);
});

it('says why when the server refuses, and keeps the window open', async () => {
  vi.mocked(accountsApi.update).mockRejectedValue({ response: { status: 400, data: { message: 'Name is too long' } } });
  show(salary);
  set('Account name', 'Pay');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Name is too long');
  expect(screen.getByLabelText('Account name')).toHaveValue('Pay');
  expect(onSaved).not.toHaveBeenCalled();
});
