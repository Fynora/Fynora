import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { rememberWhichBankAnswered } from '../../lib/whichBankPrompt';
import { aBank, aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import { aStatement } from '../../test/statementData';
import type { Account, StatementSummary } from '../../types';
import { AccountList } from './AccountList';

const onChoose = vi.fn();
const onChooseBank = vi.fn();
beforeEach(() => { onChoose.mockReset(); onChooseBank.mockReset(); });
afterEach(() => localStorage.clear());

const show = (accounts: Account[], statementsFor: (id: string) => StatementSummary[] | null = () => [], chosenId: string | null = null) =>
  render(<AccountList accounts={accounts} statementsFor={statementsFor} today={TODAY} chosenId={chosenId} onChoose={onChoose} onChooseBank={onChooseBank} />);
const row = (name: RegExp) => screen.getByRole('button', { name });

describe('the groups', () => {
  it('are bank accounts and wallets, then cards, with how many are in each', () => {
    show([anAccount('a1', 'Salary'), anAccount('w1', 'Purse', { accountType: 'WALLET' }), aCard('c1', 'Sample card')]);
    expect(within(screen.getByRole('region', { name: 'Bank accounts and wallets' })).getAllByRole('listitem')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'Credit cards' })).getAllByRole('listitem')).toHaveLength(1);
  });
  it('without an account are not shown', () => {
    show([aCard('c1', 'Sample card')]);
    expect(screen.queryByRole('region', { name: 'Bank accounts and wallets' })).toBeNull();
  });
});

describe('a row', () => {
  it('has the name, bank, last four digits, balance and its date, and opens the account', () => {
    show([anAccount('a1', 'Salary', { balance: 84216.4, accountNumberMasked: 'XXXXXX4821' })], undefined, 'a1');
    const it_ = row(/^Salary/);
    expect(it_).toHaveTextContent('Sample Bank ••4821');
    expect(it_).toHaveTextContent('₹84,216.40');
    expect(it_).toHaveTextContent('On 30 Nov');
    expect(it_).toHaveAttribute('aria-current', 'true');
    fireEvent.click(it_);
    expect(onChoose).toHaveBeenCalledWith('a1');
  });

  it('turns an old date amber, and only that', () => {
    show([anAccount('a1', 'Joint', { balanceAsOf: '2026-08-31' }), anAccount('a2', 'Salary')]);
    expect(screen.getByText('On 31 Aug')).toHaveClass('text-warning');
    expect(screen.getByText('On 30 Nov')).not.toHaveClass('text-warning');
  });

  it('shows no figure for one that is not known', () => {
    show([anAccount('a1', 'Old savings', { ...notKnown, balance: 730 }), aCard('c1', 'Travel card', { ...notKnown, creditLimit: 1000 })]);
    expect(row(/^Old savings/)).toHaveTextContent('Balance not known');
    expect(row(/^Travel card/)).toHaveTextContent('Amount owed not known');
    expect(document.body).not.toHaveTextContent(/₹|% of limit/);
  });

  it.each([
    [{ balance: 1500, creditLimit: 10000 }, '15% of limit'],
    [{ balance: 12000, creditLimit: 10000 }, '120% of limit'],
  ])('says how much of a card limit is used %#', (over, text) => {
    show([aCard('c1', 'Sample card', over)]);
    expect(row(/^Sample card/)).toHaveTextContent(text);
  });

  it.each([[{ balance: 1500 }], [{ balance: 1500, creditLimit: 0 }], [{ balance: -20, creditLimit: 100 }]])('has no limit bar without one to show %#', (over) => {
    show([aCard('c1', 'Sample card', over)]);
    expect(row(/^Sample card/)).not.toHaveTextContent('of limit');
  });
});

describe('the small month bars', () => {
  const months = (...ends: [string, number | null][]) => ends.map(([month, closingBalance], i) => aStatement(`s${i}`, `${month}-01`, `${month}-28`, { closingBalance }));
  const bars = () => screen.queryByTestId('month-bars');

  it('show the closing balances, with a gap for a month without one', () => {
    show([anAccount('a1', 'Salary')], () => months(['2026-08', 50], ['2026-09', 100], ['2026-11', 75]));
    expect([...bars()!.children].map((b) => (b as HTMLElement).style.height)).toEqual(['50%', '100%', '', '75%']);
    expect(bars()!.children[2]).toHaveClass('is-missing');
    expect(bars()).toHaveAttribute('aria-hidden', 'true');
  });
  it('need three known months', () => {
    show([anAccount('a1', 'Salary')], () => months(['2026-09', 100], ['2026-10', null], ['2026-11', 75]));
    expect(bars()).toBeNull();
  });
  it('are not drawn when no month was above zero, or the statements are not there', () => {
    const { unmount } = show([anAccount('a1', 'Salary')], () => months(['2026-09', 0], ['2026-10', -5], ['2026-11', 0]));
    expect(bars()).toBeNull();
    unmount();
    show([anAccount('a1', 'Salary')], () => null);
    expect(bars()).toBeNull();
  });
});

describe('"Which bank is this?"', () => {
  const imported = anAccount('a1', 'Travel savings', { bank: aBank('OTHER', null), statementsCount: 1 });

  it('can be answered', () => {
    show([imported]);
    expect(row(/^Travel savings/)).toHaveTextContent('Bank not known');
    fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: 'Choose bank for Travel savings' }));
    expect(onChooseBank).toHaveBeenCalledWith(imported);
  });

  it('can be dismissed, and stays dismissed', () => {
    const { unmount } = show([imported]);
    fireEvent.click(screen.getByRole('button', { name: "Don't ask again about Travel savings" }));
    expect(screen.queryByRole('note')).toBeNull();
    expect(row(/^Travel savings/)).toHaveTextContent('Other bank');
    unmount();
    show([imported]);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is not asked of a Bank Sync account, or of one with a bank', () => {
    show([{ ...imported, primarySource: 'ACCOUNT_AGGREGATOR' }, { ...imported, id: 'a2', name: 'Named', bank: aBank('SAMPLE', 'Sample Bank') }]);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is not asked once answered, or of an account added by hand', () => {
    rememberWhichBankAnswered('a1');
    show([imported, { ...imported, id: 'a2', name: 'By hand', statementsCount: 0 }]);
    expect(screen.queryByRole('note')).toBeNull();
  });
});
