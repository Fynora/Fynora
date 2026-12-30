import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen as view, within } from '@testing-library/react-native';
import { aCard, anAccount, aSummary, notKnown, TODAY } from '../../test/accountData';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import type { Account, DashboardSummary } from '../../types';
import { NetWorthCard } from './NetWorthCard';

const onChoose = jest.fn();
const onRetry = jest.fn();
beforeEach(() => { onChoose.mockReset(); onRetry.mockReset(); });

async function show(accounts: Account[], summary: DashboardSummary | undefined, over: Partial<ComponentProps<typeof NetWorthCard>> = {}) {
  render(<NetWorthCard accounts={accounts} summary={summary} holdings={0} failed={false} today={TODAY} onChoose={onChoose} onRetry={onRetry} {...over} />);
  // The glass reads a phone setting after it is drawn.
  await act(async () => {});
  return view.getByTestId('flow-hero');
}
/** A lane is read out as one thing: its name, its amount, and how many it leaves out. */
const lane = (spoken: string) => view.getByLabelText(spoken);
const bars = (testID: string) => view.queryAllByTestId(testID, { includeHiddenElements: true });
const widths = (testID: string) => bars(testID).map((b) => parseFloat([b.props.style].flat(Infinity).reverse().find((s) => s?.width)!.width));
const [salary, savings] = [anAccount('a1', 'Salary', { balance: 6000 }), anAccount('a2', 'House savings', { balance: 3000 })];
const card = aCard('c1', 'Sample card', { balance: 1000 });

describe('the figures', () => {
  it("are the Dashboard's own, even when the balances listed add up to something else", async () => {
    await show([salary, savings, card], aSummary({ netWorth: 777, currentBalance: 500, totalAssets: 800, totalLiabilities: 23 }), { holdings: 3 });
    expect(view.getByText('₹777')).toBeOnTheScreen();
    expect(lane('In your accounts, ₹500')).toHaveTextContent(/₹500/);
    expect(lane('Investments, ₹300')).toHaveTextContent(/₹300/);
    expect(lane('Owed on cards, -₹23')).toHaveTextContent(/-₹23/);
  });

  it('keep the sign of a net worth below zero', async () => {
    await show([salary, card], aSummary({ netWorth: -4500, totalLiabilities: 10500 }));
    expect(view.getByText('-₹4,500')).toBeOnTheScreen();
  });

  it('are not a minus zero when nothing is owed', async () => {
    await show([salary, card], aSummary({ netWorth: -0.2 }));
    // The total and both lanes.
    expect(view.getAllByText('₹0')).toHaveLength(3);
    expect(lane('Owed on cards, ₹0')).toBeOnTheScreen();
  });

  it('never break in the middle of an amount at big text', async () => {
    await show([salary, card], aSummary({ currentBalance: 12e7 }));
    expect(view.getByText('₹12,00,00,000').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: AMOUNT_MAX_SCALE });
  });

  it('have no lane for what the person does not have', async () => {
    await show([salary], aSummary({ netWorth: 6000, currentBalance: 6000, totalAssets: 6000 }));
    expect(view.queryByLabelText(/^Investments/)).toBeNull();
    expect(view.queryByLabelText(/^Owed on cards/)).toBeNull();
  });

  it('that are not there yet leave a space, and no figure', async () => {
    expect(await show([salary], undefined)).not.toHaveTextContent(/₹|couldn't/);
    expect(view.getByLabelText('Loading your net worth')).toBeOnTheScreen();
  });

  it('that cannot be loaded are not added up here instead', async () => {
    const panel = await show([salary, savings], undefined, { failed: true });
    expect(view.getByText("We couldn't load your net worth.")).toBeOnTheScreen();
    expect(panel).not.toHaveTextContent(/₹/);
    fireEvent.press(view.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('have the title as a heading, for a screen reader', async () => {
    await show([salary], aSummary());
    expect(view.getByRole('header', { name: 'Net worth' })).toBeOnTheScreen();
  });
});

describe('the bars', () => {
  it('share one scale', async () => {
    await show([salary, savings, card], aSummary({ currentBalance: 9000, totalAssets: 13500 }), { holdings: 1 });
    expect(widths('bar-money').map(Math.round)).toEqual([67, 33]);
    expect(widths('bar-invested').map(Math.round)).toEqual([50]);
    expect(widths('bar-owed').map(Math.round)).toEqual([11]);
  });

  it('fit the lane when investments are the largest', async () => {
    await show([salary, card], aSummary({ currentBalance: 6000, totalAssets: 18000 }), { holdings: 1 });
    expect(widths('bar-invested').map(Math.round)).toEqual([100]);
    expect(widths('bar-money').map(Math.round)).toEqual([50]);
  });

  it('leave out an overdrawn account, a card in credit, and what is not known; the figures keep their sign', async () => {
    await show([anAccount('a1', 'Overdrawn', { balance: -200 }), aCard('c1', 'In credit', { balance: -50 }), aCard('c2', 'Unknown', { ...notKnown, balance: 900 })],
      aSummary({ netWorth: -150, currentBalance: -200, totalAssets: -200, totalLiabilities: -50, cardsWithUnknownAmountOwed: 1 }));
    expect([...bars('bar-money'), ...bars('bar-owed')]).toHaveLength(0);
    expect(lane('In your accounts, -₹200')).toBeOnTheScreen();
    expect(lane('Owed on cards, ₹50 in credit, 1 not known')).toBeOnTheScreen();
  });

  it('are only a picture: hidden from a screen reader, and nothing to press', async () => {
    await show([salary, card], aSummary({ currentBalance: 6000, totalAssets: 7000 }), { holdings: 1 });
    expect(view.queryByTestId('bar-money')).toBeNull();
    expect(bars('bar-money')).toHaveLength(1);
    expect(view.queryByRole('button')).toBeNull();
  });

  it('have none for investments worth nothing', async () => {
    await show([salary], aSummary({ currentBalance: 6000, totalAssets: 6000 }), { holdings: 1 });
    expect(bars('bar-invested')).toHaveLength(0);
    expect(lane('Investments, ₹0')).toBeOnTheScreen();
  });
});

describe('what is not known', () => {
  const [oldSavings, newCard] = [anAccount('a9', 'Old savings', notKnown), aCard('c9', 'Travel card', notKnown)];

  it('is said beside the figure and in each lane, and opens the first of them', async () => {
    await show([salary, oldSavings, newCard], aSummary({ netWorth: 6000, currentBalance: 6000, accountsWithUnknownBalance: 1, cardsWithUnknownAmountOwed: 1 }));
    fireEvent.press(view.getByRole('button', { name: 'Incomplete: 1 account and 1 card not known' }));
    expect(onChoose).toHaveBeenCalledWith('a9');
    expect(lane('In your accounts, ₹6,000, 1 not known')).toBeOnTheScreen();
    expect(lane('Owed on cards, Not known')).toBeOnTheScreen();
  });

  it('everywhere leaves no figure at all, not ₹0', async () => {
    const panel = await show([oldSavings, newCard], aSummary({ accountsWithUnknownBalance: 1, cardsWithUnknownAmountOwed: 1 }));
    expect(panel).not.toHaveTextContent(/₹/);
    expect(view.getAllByText('Not known')).toHaveLength(3);
    expect(view.getByRole('button', { name: 'Incomplete: 1 account and 1 card not known' })).toBeOnTheScreen();
  });

  it('beside investments still leaves a figure, marked as incomplete', async () => {
    await show([oldSavings], aSummary({ netWorth: 2000, totalAssets: 2000, accountsWithUnknownBalance: 1 }), { holdings: 1 });
    expect(view.getAllByText('₹2,000')).toHaveLength(2);
    expect(lane('In your accounts, Not known')).toBeOnTheScreen();
  });

  it('is still said when the list does not have the account, with nothing to open', async () => {
    await show([salary], aSummary({ netWorth: 6000, accountsWithUnknownBalance: 1 }));
    expect(view.getByText('Incomplete: 1 account not known')).toBeOnTheScreen();
    expect(view.queryByRole('button')).toBeNull();
  });
});

describe('the dates', () => {
  it('give the range, and open the oldest when it is old', async () => {
    await show([salary, anAccount('a3', 'Joint', { balanceAsOf: '2026-08-31' })], aSummary());
    expect(view.getByText('Adds balances recorded between 31 August and 30 November 2026.')).toBeOnTheScreen();
    const oldest = view.getByRole('button', { name: 'Joint is the oldest.' });
    expect(within(oldest).getByText('Joint')).toHaveStyle({ textDecorationLine: 'underline' });
    fireEvent.press(oldest);
    expect(onChoose).toHaveBeenCalledWith('a3');
  });

  it('never call it a live figure', async () => {
    await show([salary], aSummary());
    expect(view.getByText("Adds balances recorded on 30 November 2026. It isn't a live figure.")).toBeOnTheScreen();
  });

  it('are left out when none is known', async () => {
    await show([salary].map((a) => ({ ...a, balanceAsOf: null })), aSummary());
    expect(view.queryByText(/recorded/)).toBeNull();
  });
});

it('has only buttons that are tall enough to press', async () => {
  await show([anAccount('a3', 'Joint', { balanceAsOf: '2026-08-31' }), anAccount('a9', 'Old savings', notKnown)], aSummary({ accountsWithUnknownBalance: 1 }));
  const buttons = view.getAllByRole('button');
  expect(buttons).toHaveLength(2);
  buttons.forEach((b) => expect(b).toHaveStyle({ minHeight: 44 }));
});
