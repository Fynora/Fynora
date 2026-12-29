import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { aCard, anAccount, aSummary, notKnown, TODAY } from '../../test/accountData';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import type { Account, DashboardSummary } from '../../types';
import { trackNavigation } from '../../lib/trackNavigation';
import { NetWorthPanel, ROOM_FOR_BARS } from './NetWorthPanel';

vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

let restore = () => {};
beforeEach(() => { restore = mockMatchMedia({ [ROOM_FOR_BARS]: true }); });
afterEach(() => restore());

const onChoose = vi.fn();
const onRetry = vi.fn();
function show(accounts: Account[], summary: DashboardSummary | undefined, over: Partial<Parameters<typeof NetWorthPanel>[0]> = {}) {
  onChoose.mockReset(); onRetry.mockReset(); vi.mocked(trackNavigation).mockReset();
  render(<MemoryRouter><NetWorthPanel accounts={accounts} summary={summary} holdings={0} failed={false} today={TODAY} chosenId={null} onChoose={onChoose} onRetry={onRetry} {...over} /></MemoryRouter>);
  return screen.getByRole('region', { name: 'Net worth' });
}
const lane = (name: string) => screen.getByRole('group', { name });
const [salary, savings] = [anAccount('a1', 'Salary', { balance: 6000 }), anAccount('a2', 'House savings', { balance: 3000 })];
const card = aCard('c1', 'Sample card', { balance: 1000 });

describe('the figures', () => {
  it("are the Dashboard's own, even when the balances listed add up to something else", () => {
    const panel = show([salary, savings, card], aSummary({ netWorth: 777, currentBalance: 500, totalAssets: 800, totalLiabilities: 23 }), { holdings: 3 });
    expect(within(panel).getByText('₹777')).toBeInTheDocument();
    expect(lane('In your accounts')).toHaveTextContent('₹500');
    expect(lane('Investments')).toHaveTextContent('₹300');
    expect(lane('Owed on cards')).toHaveTextContent('-₹23');
  });

  it('keep the sign of a net worth below zero', () => {
    expect(show([salary, card], aSummary({ netWorth: -4500, totalLiabilities: 10500 }))).toHaveTextContent('-₹4,500');
  });

  it('have no lane for what the person does not have', () => {
    show([salary], aSummary({ netWorth: 6000, currentBalance: 6000, totalAssets: 6000 }));
    expect(screen.queryByRole('group', { name: 'Investments' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Owed on cards' })).toBeNull();
  });

  it('that are not there yet leave a space, and no figure', () => {
    expect(show([salary], undefined)).not.toHaveTextContent('₹');
  });

  it('that cannot be loaded are not added up here instead', () => {
    const panel = show([salary, savings], undefined, { failed: true });
    expect(panel).toHaveTextContent("We couldn't load your net worth.");
    expect(panel).not.toHaveTextContent('₹');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('the bars', () => {
  it('open their account, and show which one is open', () => {
    show([salary, savings, card], aSummary({ currentBalance: 9000 }), { chosenId: 'a1' });
    expect(screen.getByRole('button', { name: 'Salary, ₹6,000' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'House savings, ₹3,000' }));
    expect(onChoose).toHaveBeenCalledWith('a2');
    expect(screen.getByRole('button', { name: 'Sample card, ₹1,000' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('share one scale', () => {
    show([salary, savings, card], aSummary({ currentBalance: 9000, totalAssets: 9000 }));
    expect(screen.getByRole('button', { name: /^Sample card/ }).style.width).toContain('11.11');
    expect(screen.getByRole('button', { name: /^Salary/ }).style.width).toContain('66.66');
  });

  it('leave out an overdrawn account, a card in credit, and what is not known; the figures keep their sign', () => {
    show([anAccount('a1', 'Overdrawn', { balance: -200 }), aCard('c1', 'In credit', { balance: -50 }), aCard('c2', 'Unknown', { ...notKnown, balance: 900 })],
      aSummary({ netWorth: -150, currentBalance: -200, totalAssets: -200, totalLiabilities: -50, cardsWithUnknownAmountOwed: 1 }));
    expect(screen.queryByRole('button', { name: /Overdrawn|In credit|Unknown,/ })).toBeNull();
    expect(lane('In your accounts')).toHaveTextContent('-₹200');
    expect(lane('Owed on cards')).toHaveTextContent('₹50 in credit');
  });

  it('link to Investments', () => {
    show([salary], aSummary({ currentBalance: 6000, totalAssets: 8000 }), { holdings: 1 });
    expect(screen.getByRole('link', { name: 'Open Investments, 1 holding' })).toHaveAttribute('href', '/app/investments');
    fireEvent.click(screen.getByRole('link', { name: 'Open Investments, 1 holding' }));
    expect(trackNavigation).toHaveBeenCalledExactlyOnceWith('investments', 'contextual');
  });

  it('are only a picture on a small screen', () => {
    restore();
    restore = mockMatchMedia({});
    show([salary, card], aSummary({ currentBalance: 6000, totalAssets: 7000 }), { holdings: 1 });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('what is not known', () => {
  const [oldSavings, newCard] = [anAccount('a9', 'Old savings', notKnown), aCard('c9', 'Travel card', notKnown)];

  it('is said beside the figure and in each lane, and opens the first of them', () => {
    show([salary, oldSavings, newCard], aSummary({ netWorth: 6000, currentBalance: 6000, accountsWithUnknownBalance: 1, cardsWithUnknownAmountOwed: 1 }));
    fireEvent.click(screen.getByRole('button', { name: 'Incomplete: 1 account and 1 card not known' }));
    expect(onChoose).toHaveBeenCalledWith('a9');
    expect(lane('In your accounts')).toHaveTextContent('1 not known');
    expect(lane('Owed on cards')).toHaveTextContent('Not known');
  });

  it('everywhere leaves no figure at all, not ₹0', () => {
    const panel = show([oldSavings, newCard], aSummary({ accountsWithUnknownBalance: 1, cardsWithUnknownAmountOwed: 1 }));
    expect(panel).not.toHaveTextContent('₹');
    expect(panel).toHaveTextContent('Not known');
    expect(panel).toHaveTextContent('Incomplete: 1 account and 1 card not known');
  });

  it('beside investments still leaves a figure, marked as incomplete', () => {
    const panel = show([oldSavings], aSummary({ netWorth: 2000, totalAssets: 2000, accountsWithUnknownBalance: 1 }), { holdings: 1 });
    expect(within(panel).getAllByText('₹2,000')).toHaveLength(2);
    expect(lane('In your accounts')).not.toHaveTextContent('₹');
  });
});

describe('the dates', () => {
  it('give the range, and open the oldest when it is old', () => {
    const panel = show([salary, anAccount('a3', 'Joint', { balanceAsOf: '2026-08-31' })], aSummary());
    expect(panel).toHaveTextContent('Adds balances recorded between 31 August and 30 November 2026. Joint is the oldest.');
    fireEvent.click(screen.getByRole('button', { name: 'Joint' }));
    expect(onChoose).toHaveBeenCalledWith('a3');
  });

  it('never call it a live figure', () => {
    expect(show([salary], aSummary())).toHaveTextContent("Adds balances recorded on 30 November 2026. It isn't a live figure.");
  });
});
