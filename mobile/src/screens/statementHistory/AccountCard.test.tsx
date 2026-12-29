import { Dimensions } from 'react-native';
import { fireEvent, render, screen as view, within } from '@testing-library/react-native';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import { entries, entriesInYear, statementDates } from '../../lib/statementScreen';
import { timelineRow } from '../../lib/statementTimeline';
import type { AccountStatementGroup, StatementSummary } from '../../types';
import { AccountCard } from './AccountCard';

const dimensions = jest.spyOn(Dimensions, 'get');
const atTextScale = (fontScale: number) => dimensions.mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
beforeEach(() => { atTextScale(1); });

const month = (m: number, over: Partial<StatementSummary> = {}) => {
  const mm = String(m).padStart(2, '0');
  const last = new Date(Date.UTC(2026, m, 0)).getUTCDate();
  return aStatement(`m${mm}`, `2026-${mm}-01`, `2026-${mm}-${last}`, { displayTitle: 'SBI Savings ••4821', displaySubtitle: `M${mm} 2026 statement`, ...over });
};
function card(group: AccountStatementGroup, { gaps = [], searching, year = 2026 }: { gaps?: [string, string][]; searching?: boolean; year?: number | null } = {}) {
  const coverage = aCoverage(group, gaps);
  const row = timelineRow(group, group.deleted ? undefined : coverage);
  const dates = statementDates([group], new Map([[group.accountId, coverage]]));
  const all = entries(row, dates);
  const onOpen = jest.fn();
  const list = year === null ? [...all].reverse() : entriesInYear(all, dates, year);
  render(<AccountCard row={row} entries={searching ? list.filter((e) => e.kind === 'statement') : list} searching={searching} year={year} dates={dates} onOpen={onOpen} />);
  return onOpen;
}
const rows = () => view.queryAllByTestId(/^(statement-m|gap-row)/);

describe('a row', () => {
  it('has the name, the count, one label and the closing balance, and is one button', () => {
    const onOpen = card(aGroup('a', 'SBI Savings', [month(8, { transactionsImported: 21, duplicateCount: 2, closingBalance: 170719.24 })]));
    const row = view.getByRole('button', { name: 'M08 2026 statement, 21 transactions, 2 possible duplicates, closing balance ₹1,70,719.24' });
    for (const text of ['M08 2026 statement', '21 transactions', '2 possible duplicates', 'Closing balance', '₹1,70,719.24']) expect(within(row).getByText(text)).toBeOnTheScreen();
    fireEvent.press(row);
    expect(onOpen.mock.calls[0][0]).toMatchObject({ kind: 'statement', statement: { id: 'm08' } });
  });
  it('has the dates a name leaves out, and a card its total due', () => {
    card(aGroup('a', 'Card', [month(4, { statementPeriodStart: '2026-03-16', statementPeriodEnd: '2026-04-15', totalAmountDue: 500, closingBalance: 9 })]));
    expect(view.getByText('16 Mar to 15 Apr, 12 transactions')).toBeOnTheScreen();
    expect(view.getByText('Total due')).toBeOnTheScreen();
    expect(view.queryByText('Closing balance')).toBeNull();
  });
  it('has no amount when none was printed, and keeps a balance below zero', () => {
    card(aGroup('a', 'A', [month(4), month(5, { closingBalance: -20.5 })]));
    expect(view.getAllByTestId('statement-amount')).toHaveLength(1);
    expect(view.getByText('-₹20.50')).toBeOnTheScreen();
  });
  it('puts the amount under the name in the largest text', () => {
    atTextScale(1.6);
    card(aGroup('a', 'A', [month(4, { closingBalance: 5 })]));
    expect(view.getByTestId('statement-amount')).toHaveStyle({ flexWrap: 'wrap' });
  });
});

describe('the account', () => {
  const eleven = aGroup('a', 'SBI Savings', Array.from({ length: 11 }, (_, i) => month(i + (i > 2 ? 2 : 1))));
  it('shows four statements and the gap below them, then the rest', () => {
    const onOpen = card(eleven, { gaps: [['2026-04-01', '2026-04-30']] });
    expect(rows()).toHaveLength(5);
    fireEvent.press(view.getByRole('button', { name: 'No statement, 1 to 30 April' }));
    expect(onOpen.mock.calls[0][0]).toMatchObject({ kind: 'gap', gap: { start: '2026-04-01' } });
    fireEvent.press(view.getByRole('button', { name: 'Show 7 more from SBI Savings' }));
    expect(rows()).toHaveLength(12);
    expect(view.queryByText(/^Show/)).toBeNull();
  });
  it('shows every match of a search, with no strip', () => {
    card(eleven, { searching: true, gaps: [['2026-04-01', '2026-04-30']] });
    expect(rows()).toHaveLength(11);
    expect(view.queryByTestId('year-strip')).toBeNull();
  });
  it('shows every year with no strip when there is no year, and gives a gap its year', () => {
    card(eleven, { year: null, gaps: [['2026-04-01', '2026-04-30']] });
    expect(rows()).toHaveLength(12);
    expect(view.queryByTestId('year-strip')).toBeNull();
    expect(view.getByText('1 to 30 April 2026')).toBeOnTheScreen();
  });
  it('has its masked number, spoken without the dots', () => {
    card(eleven);
    expect(view.getByText('••4821')).toBeOnTheScreen();
    expect(view.getByLabelText('ending 4821')).toBeOnTheScreen();
  });
  it("has the server's whole title when the account is called something else", () => {
    card({ ...eleven, statements: eleven.statements.map((s) => ({ ...s, displayTitle: 'State Bank of India Savings ••4821' })) });
    expect(view.getByText('State Bank of India Savings ••4821')).toBeOnTheScreen();
  });
  it('says Bank Sync active', () => {
    card(aGroup('a', 'A', [month(1)], { primarySource: 'ACCOUNT_AGGREGATOR' }));
    expect(view.getByText('Bank Sync active')).toBeOnTheScreen();
  });
  it.each([[7.5, 'Deleted. Leaves this screen today'], [6.5, 'Deleted. Leaves this screen in 1 day'], [1.5, 'Deleted. Leaves this screen in 6 days']])(
    'deleted %d days ago says when it leaves', (days, text) => {
      card(aGroup('a', 'A', [month(1)], { deleted: true, deletedAt: new Date(Date.now() - days * 86_400_000).toISOString() }));
      expect(view.getByText(text)).toBeOnTheScreen();
      expect(view.queryByTestId('gap-row')).toBeNull();
    },
  );
});
