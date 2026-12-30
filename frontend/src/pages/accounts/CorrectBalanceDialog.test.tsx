import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi } from '../../api/endpoints';
import { aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import type { Account } from '../../types';
import { CorrectBalanceDialog } from './CorrectBalanceDialog';

vi.mock('../../api/endpoints', () => ({ accountsApi: { list: vi.fn(), update: vi.fn() } }));
const onSaved = vi.fn();
function show(account: Account) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CorrectBalanceDialog account={account} today={TODAY} onClose={() => {}} onSaved={onSaved} />
  </QueryClientProvider>);
}
const field = () => screen.getByRole('textbox');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const refusal = (errorCode: string) => ({ response: { status: 409, data: { errorCode, message: 'x' } } });
const salary = anAccount('a1', 'Salary', { balance: 82416.4, version: 7 });

beforeEach(() => { vi.clearAllMocks(); vi.mocked(accountsApi.update).mockResolvedValue(salary); });

it('starts with the figure there is, and says what saving does', () => {
  show(salary);
  expect(screen.getByRole('dialog', { name: 'What is in Salary today?' })).toHaveTextContent('Copy it from your bank app. Fynora has ₹82,416.40 now.');
  expect(field()).toHaveValue('82,416.40');
  expect(field()).toHaveFocus();
  expect(screen.getByText("It will show as entered by you on 29 December 2026. Older statements won't change it. A newer one will.")).toBeInTheDocument();
});

it('starts empty when the balance is not known', () => {
  show(aCard('c1', 'Travel', notKnown));
  const dialog = screen.getByRole('dialog', { name: 'How much do you owe on Travel today?' });
  expect(dialog).toHaveTextContent('Copy it from your card app.');
  expect(dialog).not.toHaveTextContent('Fynora has');
  expect(field()).toHaveValue('');
});

it.each([['1,00,396.53', 100396.53], ['-500', -500], ['0', 0]])('saves %s with the version that was open', async (typed, balance) => {
  show(salary);
  type(typed);
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(accountsApi.update).toHaveBeenCalledExactlyOnceWith('a1', { name: 'Salary', accountType: 'SAVINGS', balance, version: 7 });
});

it.each(['12,50', 'abc', ''])('keeps the window open for "%s"', (typed) => {
  show(salary);
  type(typed);
  save();
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the amount in rupees, like 12345.67.');
  expect(field()).toHaveAttribute('aria-invalid', 'true');
  expect(accountsApi.update).not.toHaveBeenCalled();
});

it('sends one request for two quick presses', async () => {
  show(salary);
  save(); save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(accountsApi.update).toHaveBeenCalledOnce();
});

it.each(['ACC_004', 'CONFLICT'])('keeps what was typed when the account changed meanwhile, shows the present figure, and Save then works (%s)', async (code) => {
  vi.mocked(accountsApi.update).mockRejectedValueOnce(refusal(code));
  vi.mocked(accountsApi.list).mockResolvedValue([{ ...salary, balance: 900, version: 9 }]);
  show(salary);
  type('750');
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('This account changed while the window was open, so nothing was saved. Fynora has ₹900.00 now. Check your figure and save again.');
  expect(field()).toHaveValue('750');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(accountsApi.update).toHaveBeenLastCalledWith('a1', expect.objectContaining({ balance: 750, version: 9 }));
});

it('says when the account has gone, and when nothing could be read', async () => {
  vi.mocked(accountsApi.update).mockRejectedValue(refusal('ACC_004'));
  vi.mocked(accountsApi.list).mockResolvedValueOnce([]).mockRejectedValue(new Error('offline'));
  show(salary);
  save();
  expect(await screen.findByText('This account is no longer here, so nothing was saved.')).toBeInTheDocument();
  save();
  expect(await screen.findByText("This account changed while the window was open, so nothing was saved. We couldn't read it again. Please try again.")).toBeInTheDocument();
});

it('says why when the server refuses, and keeps the window open', async () => {
  vi.mocked(accountsApi.update).mockRejectedValueOnce({ response: { data: { message: 'Balance is too large' } } }).mockRejectedValue(new Error('offline'));
  show(salary);
  save();
  expect(await screen.findByText('Balance is too large')).toBeInTheDocument();
  save();
  expect(await screen.findByText("We couldn't save this. Please try again.")).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});

it('says what a minus means on a card', () => {
  show(aCard('c1', 'Travel', { balance: -500 }));
  expect(screen.getByRole('dialog')).toHaveTextContent('Fynora has ₹500.00 in credit now.');
  expect(screen.getByText('The minus means the card owes you ₹500.00.')).toBeInTheDocument();
  type('500');
  expect(screen.queryByText(/The minus means/)).toBeNull();
});

it('counts it as saved when a first try whose answer was lost did save it', async () => {
  vi.mocked(accountsApi.update).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(refusal('ACC_004'));
  const now = { ...salary, balance: 750, version: 8, balanceSource: 'TYPED' as const, balanceAsOf: TODAY };
  vi.mocked(accountsApi.list).mockResolvedValue([now]);
  show(salary);
  type('750');
  save();
  await screen.findByRole('alert');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(now));
});

it.each([
  ['from a statement', { balanceSource: 'STATEMENT' as const, balanceAsOf: TODAY }],
  ['typed on an earlier day', { balanceSource: 'TYPED' as const, balanceAsOf: '2026-12-01' }],
])('does not count the same figure %s as entered today', async (_, over) => {
  vi.mocked(accountsApi.update).mockRejectedValueOnce(refusal('ACC_004'));
  vi.mocked(accountsApi.list).mockResolvedValue([{ ...salary, balance: 750, version: 8, ...over }]);
  show(salary);
  type('750');
  save();
  await screen.findByRole('alert');
  expect(onSaved).not.toHaveBeenCalled();
});
