import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { accountsApi } from '../../api/endpoints';
import { aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import type { Account, StatementSummary } from '../../types';
import { AccountDetails } from './AccountDetails';

vi.mock('../../api/endpoints', () => ({ accountsApi: { coverage: vi.fn() } }));

const onEnterBalance = vi.fn(), onEdit = vi.fn(), onRetryStatements = vi.fn(), onDelete = vi.fn(), onClose = vi.fn();
function show(account: Account, over: { statements?: StatementSummary[] | null; statementsFailed?: boolean; onClose?: () => void } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}><MemoryRouter>
      <AccountDetails account={account} asked={false} today={TODAY} statements={[]} statementsFailed={false} onRetryStatements={onRetryStatements} onEnterBalance={onEnterBalance} onEdit={onEdit} onDelete={onDelete} {...over} />
    </MemoryRouter></QueryClientProvider>,
  );
}
const month = (m: string, closingBalance: number) => aStatement(m, `${m}-01`, `${m}-28`, { closingBalance });
const months = [month('2026-09', 10), month('2026-10', 20), month('2026-11', 30)];

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the balance and where it comes from', () => {
  it.each([
    [{}, 'From your statement of 30 Nov 2026'],
    [{ paymentsAfterBalance: 2 }, 'Your statement of 30 Nov 2026, plus 2 transactions after it'],
    [{ balanceSource: 'TYPED', balanceAsOf: '2026-12-12' }, 'You entered this on 12 Dec 2026'],
    [{ balanceSource: 'ADDED_UP', balanceAsOf: null }, 'Worked out from your statements'],
  ] as [Partial<Account>, string][])('%o', (over, words) => {
    show(anAccount('a1', 'Salary', over));
    expect(screen.getByText('₹5,000.00')).toBeInTheDocument();
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('asks for a balance that is not known, and says what leaving it does', () => {
    show(anAccount('a1', 'Old', notKnown));
    expect(screen.getByText('Balance not known')).toBeInTheDocument();
    expect(screen.queryByText(/₹/)).toBeNull();
    expect(screen.getByText("Import a statement, or enter it yourself. Until then it's left out of your net worth.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Enter the balance' }));
    expect(onEnterBalance).toHaveBeenCalledOnce();
  });

  it('does not ask for another statement when the ones there do not show it', () => {
    const { unmount } = show(aCard('c1', 'Travel', { ...notKnown, statementsCount: 1 }));
    expect(screen.getByText("Your statement doesn't show what you owe. Until you enter it, it's left out of your net worth.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter the amount' })).toBeInTheDocument();
    unmount();
    show(anAccount('a1', 'Old', { ...notKnown, statementsCount: 3 }));
    expect(screen.getByText(/^Your statements don't show the balance\./)).toBeInTheDocument();
  });

  it('says what a card owes, and how much of its limit that is', () => {
    const { unmount } = show(aCard('c1', 'Card', { balance: 15000, creditLimit: 150000 }));
    expect(screen.getByText('₹15,000.00')).toHaveTextContent('₹15,000.00 owed');
    expect(screen.getByText('10% of the ₹1,50,000 limit')).toBeInTheDocument();
    unmount();
    show(aCard('c1', 'Card', { balance: -50, creditLimit: 150000 }));
    expect(screen.getByText('₹50.00 in credit')).toBeInTheDocument();
    expect(screen.queryByText(/% of the/)).toBeNull();
  });

  it('says when it is old', () => {
    show(anAccount('a1', 'Joint', { balanceAsOf: '2026-08-31' }));
    expect(screen.getByRole('note')).toHaveTextContent('This balance is from 31 August 2026. It may have changed since. Import newer statements to bring it up to date.');
  });
});

describe('the chart', () => {
  it('is drawn from the statements', () => {
    show(anAccount('a1', 'Salary', { statementsCount: 3 }), { statements: months });
    expect(screen.getByRole('button', { name: 'November, ₹30.00' })).toBeInTheDocument();
    expect(accountsApi.coverage).not.toHaveBeenCalled();
  });

  it('gives way to a line and another try when the statements do not load', () => {
    show(anAccount('a1', 'Salary', { statementsCount: 3 }), { statements: null, statementsFailed: true });
    expect(screen.getByText("We couldn't load your statements, so there's no chart.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryStatements).toHaveBeenCalledOnce();
  });

  it('says nothing about statements an account does not have', () => {
    show(anAccount('a1', 'Purse', { accountType: 'WALLET' }), { statements: null, statementsFailed: true });
    expect(screen.queryByText(/couldn't load/)).toBeNull();
  });

  const undated = [...months, aStatement('u', null, null, { closingBalance: 5 })];
  it('places a statement that printed no dates, and draws nothing until it can', async () => {
    vi.mocked(accountsApi.coverage).mockResolvedValue(aCoverage(aGroup('a1', 'Salary', undated), [], { u: ['2026-12-02', '2026-12-20'] }));
    show(anAccount('a1', 'Salary', { statementsCount: 4 }), { statements: undated });
    expect(screen.queryByRole('button', { name: /November/ })).toBeNull();
    expect(await screen.findByRole('button', { name: 'December, ₹5.00' })).toBeInTheDocument();
  });

  it('never calls that month missing when its dates do not load', async () => {
    vi.mocked(accountsApi.coverage).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(aCoverage(aGroup('a1', 'Salary', undated), [], { u: ['2026-12-02', '2026-12-20'] }));
    show(anAccount('a1', 'Salary', { statementsCount: 4 }), { statements: undated });
    expect(await screen.findByText("We couldn't load your statements, so there's no chart.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'December, ₹5.00' })).toBeInTheDocument();
    expect(onRetryStatements).not.toHaveBeenCalled();
  });
});

describe('where it leads', () => {
  it('to the import, its transactions and its statements', () => {
    show(anAccount('a1', 'Salary', { transactionsCount: 1204, statementsCount: 3 }));
    expect(screen.getByRole('link', { name: 'Import a statement' })).toHaveAttribute('href', '/app/import');
    expect(screen.getByRole('link', { name: 'Transactions 1,204' })).toHaveAttribute('href', '/app/transactions?account=a1');
    expect(screen.getByRole('link', { name: 'Statements 3' })).toHaveAttribute('href', '/app/statements?account=a1');
  });
  it('not to a list with nothing in it', () => {
    show(anAccount('a1', 'Purse'));
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
  it('not to the import when Bank Sync keeps the account up to date', () => {
    const { unmount } = show(anAccount('a1', 'Synced', { primarySource: 'ACCOUNT_AGGREGATOR', balanceAsOf: '2026-08-31' }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('note')).not.toHaveTextContent('Import');
    unmount();
    show(anAccount('a1', 'Synced', { primarySource: 'ACCOUNT_AGGREGATOR', aaSyncStale: true }));
    expect(screen.getByRole('link', { name: 'Import a statement' })).toBeInTheDocument();
  });
});

it('can be deleted', () => {
  show(anAccount('a1', 'Old', notKnown));
  fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
  expect(onDelete).toHaveBeenCalledOnce();
});

describe('correcting the balance', () => {
  it.each([[anAccount('a1', 'Salary'), 'Correct the balance'], [aCard('c1', 'Card'), 'Correct the amount owed']])('is offered when there is one (%#)', (account, name) => {
    show(account);
    fireEvent.click(screen.getByRole('button', { name }));
    expect(onEnterBalance).toHaveBeenCalledOnce();
  });
  it('is not offered beside "Enter the balance"', () => {
    show(anAccount('a1', 'Old', notKnown));
    expect(screen.queryByRole('button', { name: /^Correct/ })).toBeNull();
  });
});

describe('the details', () => {
  it('offers to add a limit a card does not have', () => {
    show(aCard('c1', 'Card'));
    fireEvent.click(screen.getByRole('button', { name: 'Add the credit limit' }));
    expect(onEdit).toHaveBeenCalledOnce();
  });
  const card = aCard('c1', 'Card', {
    accountHolderName: 'Sample Person', accountNumberMasked: 'XX9034', creditLimit: 150000, dueDate: '2027-01-04', ifscCode: 'SBIN0XXXXXX', branchName: 'Sample Road',
  });
  const facts = () => Object.fromEntries([...document.querySelectorAll('dl > div')].map((d) => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.firstChild!.textContent]));

  it('lists what is known', async () => {
    const { container } = show(card);
    expect(facts()).toEqual({
      'Account holder': 'Sample Person', 'Number ends in': '9034', Type: 'Credit card', 'Credit limit': '₹1,50,000', 'Pay by': '4 Jan 2027', IFSC: 'SBIN0XXXXXX', Branch: 'Sample Road',
    });
    expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
  });
  it('leaves out what is not, and calls a past date past', () => {
    const { unmount } = show(anAccount('a1', 'Salary'));
    expect(facts()).toEqual({ Type: 'Bank account' });
    unmount();
    show({ ...card, dueDate: '2026-12-04' });
    expect(facts()).toMatchObject({ 'Payment was due': '4 Dec 2026' });
  });
  it('copies the IFSC and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    show(card);
    fireEvent.click(screen.getByRole('button', { name: 'Copy IFSC' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('SBIN0XXXXXX');
  });
  it('opens the edit window, and closes only where there is something to close', () => {
    const { unmount } = show(card);
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    unmount();
    show(card, { onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
