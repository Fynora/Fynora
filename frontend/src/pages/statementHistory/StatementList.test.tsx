import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aGroup, aStatement } from '../../test/statementData';
import type { AccountStatementGroup } from '../../types';
import { StatementList } from './StatementList';

const months = (n: number) => Array.from({ length: n }, (_, i) => {
  const m = String(n - i).padStart(2, '0');
  return aStatement(`m${m}`, `2026-${m}-01`, `2026-${m}-28`, { displayTitle: 'SBI Savings ••1234', displaySubtitle: `Month ${m} statement` });
});
const sbi = aGroup('sbi', 'SBI Savings', months(10));
const card = aGroup('card', 'Gold Card', [aStatement('due', '2026-07-16', '2026-08-15', { totalAmountDue: 1200.5, closingBalance: 9, fileName: 'gold.pdf' })], { accountType: 'CREDIT_CARD' });
const props = { onChoose: vi.fn(), onDownload: vi.fn() };
type Over = Partial<Parameters<typeof StatementList>[0]>;
const ui = (groups: AccountStatementGroup[], over: Over = {}) => {
  const dates = new Map(groups.flatMap((g) => g.statements.filter((s) => s.statementPeriodStart)
    .map((s) => [s.id, { start: s.statementPeriodStart!, end: s.statementPeriodEnd!, approximate: false }] as const)));
  return <StatementList groups={groups} dates={dates} chosenId={null} downloadError={null} {...props} {...over} />;
};
const rowsIn = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('listitem');

beforeEach(() => { props.onChoose.mockReset(); props.onDownload.mockReset(); });
afterEach(() => vi.useRealTimers());

it('shows the four newest, then the rest', async () => {
  const user = userEvent.setup();
  render(ui([sbi]));
  expect(rowsIn('SBI Savings').map((r) => r.textContent?.slice(0, 8))).toEqual(['Month 10', 'Month 09', 'Month 08', 'Month 07']);
  await user.click(screen.getByRole('button', { name: 'Show 6 more from SBI Savings' }));
  expect(rowsIn('SBI Savings')).toHaveLength(10);
});

it('always shows the chosen one, past the fourth and outside the search', async () => {
  const user = userEvent.setup();
  const { rerender } = render(ui([sbi, card], { chosenId: 'm02' }));
  expect(rowsIn('SBI Savings')).toHaveLength(9);
  expect(screen.getByRole('button', { name: /Month 02/, current: true })).toBeInTheDocument();
  await user.type(screen.getByRole('searchbox'), 'gold');
  expect(screen.queryByRole('region', { name: 'SBI Savings' })).not.toBeInTheDocument();
  rerender(ui([sbi, card], { chosenId: 'm03' }));
  expect(screen.getByRole('button', { name: /Month 03/, current: true })).toBeInTheDocument();
  expect(screen.getByRole('searchbox')).toHaveValue('');
});

it('keeps the search when a found statement is opened', async () => {
  const user = userEvent.setup();
  const { rerender } = render(ui([sbi, card]));
  await user.type(screen.getByRole('searchbox'), 'gold');
  await user.click(screen.getByRole('button', { name: /^gold\.pdf/ }));
  expect(props.onChoose).toHaveBeenCalledWith('due');
  rerender(ui([sbi, card], { chosenId: 'due' }));
  expect(screen.getByRole('searchbox')).toHaveValue('gold');
});

it('shows a card\'s total due, a closing balance otherwise, and nothing when neither is known', () => {
  render(ui([card, aGroup('b', 'Bank', [aStatement('c', '2026-01-01', '2026-01-31', { closingBalance: -20 }), aStatement('n', null, null)])]));
  expect(rowsIn('Gold Card')[0]).toHaveTextContent('Total due₹1,200.50');
  expect(rowsIn('Bank')[1]).toHaveTextContent('Closing balance-₹20.00');
  expect(rowsIn('Bank')[0]).toHaveTextContent('No dates printed');
  expect(rowsIn('Bank')[0]).not.toHaveTextContent('₹');
});

it('gives a row one label', () => {
  render(ui([aGroup('b', 'Bank', [
    aStatement('new', '2026-01-01', '2026-01-31', { duplicateCount: 2 }), aStatement('old', '2026-01-01', '2026-01-31', { supersededBy: 'new', duplicateCount: 3 }),
  ])]));
  expect(rowsIn('Bank')[0]).toHaveTextContent('2 possible duplicates');
  expect(rowsIn('Bank')[1]).toHaveTextContent('Replaced, not counted');
  expect(rowsIn('Bank')[1]).not.toHaveTextContent('duplicates');
});

it('says a statement holds only its latest month, without the colour of a warning', () => {
  render(ui([aGroup('b', 'Bank', [
    aStatement('cut', '2026-02-01', '2026-02-28', { latestMonthOnly: true, duplicateCount: 2 }), aStatement('two', '2026-01-01', '2026-01-31', { duplicateCount: 1 }),
  ])]));
  expect(within(rowsIn('Bank')[0]).getByText('Latest month only')).not.toHaveClass('text-warning');
  expect(within(rowsIn('Bank')[1]).getByText('1 possible duplicate')).toHaveClass('text-warning');
});

describe('accounts', () => {
  it('says how long a deleted one stays, and which use Bank Sync', () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T10:00:00Z') });
    const one = [aStatement('s', '2026-01-01', '2026-01-31')];
    render(ui([
      aGroup('a', 'Two left', one, { deleted: true, deletedAt: '2026-12-05T09:00:00Z' }), aGroup('b', 'Last day', one, { deleted: true, deletedAt: '2026-12-03T10:00:00Z' }),
      aGroup('c', 'Synced', one, { primarySource: 'ACCOUNT_AGGREGATOR' }),
    ]));
    expect(screen.getByText('Deleted. Leaves this page in 2 days')).toBeInTheDocument();
    expect(screen.getByText('Deleted. Leaves this page today')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Synced' })).getByText('Bank Sync active')).toBeInTheDocument();
  });

  it('can be chosen when there are two, not one', async () => {
    const user = userEvent.setup();
    const { rerender } = render(ui([sbi]));
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    rerender(ui([sbi, card]));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Account' }), 'card');
    expect(screen.queryByRole('region', { name: 'SBI Savings' })).not.toBeInTheDocument();
    rerender(ui([sbi]));
    expect(screen.getByRole('region', { name: 'SBI Savings' })).toBeInTheDocument();
  });

  it('speaks the last four digits as "ending"', () => {
    render(ui([sbi]));
    expect(screen.queryByText('SBI Savings ••1234')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('SBI Savings ending 1234')).toHaveClass('sr-only');
  });
});

it('offers to clear a search that finds nothing', async () => {
  const user = userEvent.setup();
  render(ui([sbi, card]));
  await user.type(screen.getByRole('searchbox'), 'nowhere');
  expect(screen.getByRole('heading', { name: 'Nothing matches "nowhere"' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear search' }));
  expect(rowsIn('SBI Savings')).toHaveLength(4);
});

it('downloads the original, and says in that row when it failed', async () => {
  const user = userEvent.setup();
  const { rerender } = render(ui([sbi, card]));
  await user.click(screen.getByRole('button', { name: 'Download the original of Gold Card, gold.pdf' }));
  expect(props.onDownload).toHaveBeenCalledWith(card.statements[0]);
  expect(props.onChoose).not.toHaveBeenCalled();
  rerender(ui([sbi, card], { downloadError: { statementId: 'due', message: 'No file.' } }));
  expect(within(rowsIn('Gold Card')[0]).getByRole('alert')).toHaveTextContent('No file.');
});

it('starts on one account, and ignores one it does not have', () => {
  const { unmount } = render(ui([sbi, card], { startAccount: 'card' }));
  expect(screen.getByRole('combobox', { name: 'Account' })).toHaveValue('card');
  expect(screen.queryByRole('region', { name: 'SBI Savings' })).not.toBeInTheDocument();
  unmount();
  render(ui([sbi, card], { startAccount: 'nope' }));
  expect(screen.getByRole('combobox', { name: 'Account' })).toHaveValue('');
  expect(screen.getByRole('region', { name: 'SBI Savings' })).toBeInTheDocument();
});
