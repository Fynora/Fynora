import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { accountsApi, banksApi } from '../../api/endpoints';
import { aBank, aCard, anAccount } from '../../test/accountData';
import type { Account } from '../../types';
import { AddAccountDialog } from './AddAccountDialog';

vi.mock('../../api/endpoints', () => ({ accountsApi: { list: vi.fn(), create: vi.fn() }, banksApi: { list: vi.fn() } }));
const onAdded = vi.fn(), onImport = vi.fn(), onLimit = vi.fn();
const onClose = vi.fn();
function show(accounts: Account[] = [], byHand = true) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AddAccountDialog accounts={accounts} byHand={byHand} onImport={onImport} onAdded={onAdded} onLimit={onLimit} onClose={onClose} />
  </QueryClientProvider>);
}
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const add = () => press('Add account');
const sent = () => vi.mocked(accountsApi.create).mock.calls.map(([body]) => body);
async function fill(name = 'Salary') {
  await screen.findByRole('option', { name: 'Sample Bank' });
  set('Account name', name); set('Bank', 'SAMPLE');
}
const made = anAccount('new', 'Salary');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(accountsApi.create).mockResolvedValue(made);
  vi.mocked(accountsApi.list).mockResolvedValue([made]);
  vi.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank')]);
});

it('offers a statement first, then by hand in the same window', () => {
  show([], false);
  expect(screen.getByRole('dialog', { name: 'Add an account' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Import a statement/ })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: /^Import a statement/ }));
  expect(onImport).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: /^Add it by hand/ }));
  expect(screen.getByRole('dialog', { name: 'Add an account by hand' })).toBeInTheDocument();
  expect(screen.getByLabelText('Account name')).toHaveFocus();
});

it('chooses no bank beforehand, and asks for one and a name', async () => {
  const { container } = show();
  expect(screen.getByLabelText('Bank')).toHaveValue('');
  expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
  add();
  expect(screen.getByLabelText('Account name')).toHaveAccessibleDescription('Enter a name.');
  expect(screen.getByLabelText('Account name')).toHaveFocus();
  expect(screen.getByLabelText('Bank')).toHaveAccessibleDescription('Choose the bank, or "Other bank".');
  expect(accountsApi.create).not.toHaveBeenCalled();
});

it('sends no balance when it is left empty, and says what that means', async () => {
  show();
  expect(screen.getByText('If you leave it empty, it shows as not known, never as ₹0.')).toBeInTheDocument();
  await fill();
  add();
  await waitFor(() => expect(onAdded).toHaveBeenCalledExactlyOnceWith(made));
  expect(sent()).toEqual([{ name: 'Salary', accountType: 'SAVINGS', bankId: 'SAMPLE', idempotencyKey: expect.any(String) }]);
});

it.each([['0', 0], ['-500', -500], ['1,00,396.53', 100396.53]])('sends a balance of %s as one that was typed', async (typed, balance) => {
  show();
  await fill();
  set('Balance today', typed);
  add();
  await waitFor(() => expect(onAdded).toHaveBeenCalled());
  expect(sent()[0]).toMatchObject({ balance, balanceTyped: true });
});

it('keeps the window open for an amount it cannot read', async () => {
  show();
  await fill();
  set('Balance today', '12,50');
  add();
  expect(screen.getByLabelText('Balance today')).toHaveAccessibleDescription(/^Enter the amount in rupees, like 12345\.67, or leave it empty\./);
  expect(accountsApi.create).not.toHaveBeenCalled();
});

it('keeps what was typed when the type changes, and sends only what the type has', async () => {
  show();
  await fill();
  set('Balance today', '100'); set('Last 4 digits', '4821'); set('IFSC', 'SBIN0XXXXXX'); set('Branch', 'Sample Road'); set('Account holder', 'Sample Person');
  press('Card');
  expect(screen.getByRole('button', { name: 'Card' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Account name')).toHaveValue('Salary');
  expect(screen.getByLabelText('Amount you owe today')).toHaveValue('100');
  set('Credit limit', '1,50,000'); set('Pay by', '2027-01-04');
  add();
  await waitFor(() => expect(onAdded).toHaveBeenCalled());
  expect(sent()[0]).toEqual({
    name: 'Salary', accountType: 'CREDIT_CARD', bankId: 'SAMPLE', balance: 100, balanceTyped: true, accountNumberMasked: '••••4821',
    accountHolderName: 'Sample Person', creditLimit: 150000, dueDate: '2027-01-04', idempotencyKey: expect.any(String),
  });
});

it('needs no bank for a wallet', async () => {
  show();
  press('Wallet');
  set('Account name', 'Purse');
  expect(screen.getByLabelText('Company, if you want its logo')).toHaveValue('');
  add();
  await waitFor(() => expect(onAdded).toHaveBeenCalled());
  expect(sent()[0]).toEqual({ name: 'Purse', accountType: 'WALLET', idempotencyKey: expect.any(String) });
});

it('opens "More details" to show a mistake in there', async () => {
  show();
  await fill();
  set('IFSC', 'ABC');
  add();
  expect(screen.getByText('More details').closest('details')).toHaveAttribute('open');
  expect(screen.getByLabelText('IFSC')).toHaveFocus();
});

describe('an account that looks the same', () => {
  const there = anAccount('a1', 'Old salary', { accountNumberMasked: 'XX4821' });
  const again = () => screen.queryByRole('button', { name: 'Add a second one' });
  it('is asked about first, and can still be added', async () => {
    show([there]);
    await fill();
    set('Last 4 digits', '4821');
    add(); add();
    expect(screen.getByRole('alert')).toHaveTextContent('You already have Old salary, Sample Bank ••4821. Is this another account?');
    expect(accountsApi.create).not.toHaveBeenCalled();
    fireEvent.click(again()!);
    await waitFor(() => expect(onAdded).toHaveBeenCalledOnce());
  });
  it('is asked about again after a change, and only for the same bank, type and digits', async () => {
    show([there, aCard('c1', 'Card', { accountNumberMasked: 'XX9034' })]);
    await fill();
    set('Last 4 digits', '4821');
    add();
    set('Last 4 digits', '9034');
    expect(again()).toBeNull();
    add();
    await waitFor(() => expect(onAdded).toHaveBeenCalledOnce());
  });
});

it('sends one request for two quick presses, and the same key on every try', async () => {
  vi.mocked(accountsApi.create).mockRejectedValueOnce(new Error('offline'));
  const { unmount } = show();
  await fill();
  add(); add();
  expect(await screen.findByText("We couldn't add this account. Please try again.")).toBeInTheDocument();
  expect(accountsApi.create).toHaveBeenCalledOnce();
  add();
  await waitFor(() => expect(onAdded).toHaveBeenCalled());
  const [first, second] = sent().map((b) => b.idempotencyKey);
  expect(second).toBe(first);
  unmount();
  show();
  await fill();
  add();
  await waitFor(() => expect(accountsApi.create).toHaveBeenCalledTimes(3));
  expect(sent()[2].idempotencyKey).not.toBe(first);
});

it('says so when an earlier try had gone through, and reads the accounts again', async () => {
  vi.mocked(accountsApi.create).mockRejectedValue({ response: { status: 409, data: { errorCode: 'ACC_005' } } });
  show();
  await fill();
  add();
  expect(await screen.findByRole('alert')).toHaveTextContent('Your first try did add this account, with the details you had then. Close this window to see it. You can edit it there.');
  await waitFor(() => expect(accountsApi.list).toHaveBeenCalled());
});

it('says what the server said', async () => {
  vi.mocked(accountsApi.create).mockRejectedValue({ response: { data: { errorCode: 'VAL_001', message: 'The name is too long.' } } });
  show();
  await fill();
  add();
  expect(await within(screen.getByRole('dialog')).findByText('The name is too long.')).toBeInTheDocument();
  expect(onLimit).not.toHaveBeenCalled();
});

it("hands over when the plan's limit is why", async () => {
  vi.mocked(accountsApi.create).mockRejectedValue({ response: { data: { errorCode: 'ENTITLEMENT_002', message: 'x' } } });
  show();
  await fill();
  add();
  await waitFor(() => expect(onLimit).toHaveBeenCalledOnce());
});

it('says when it is closed after a try that got no answer, so the page can read the accounts again', async () => {
  vi.mocked(accountsApi.create).mockRejectedValue(new Error('offline'));
  const { unmount } = show();
  press('Cancel');
  expect(onClose).toHaveBeenLastCalledWith(false);
  unmount();
  show();
  await fill();
  add();
  await screen.findByRole('alert');
  press('Cancel');
  expect(onClose).toHaveBeenLastCalledWith(true);
});
