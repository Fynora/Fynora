import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { statementImportsApi } from '../../api/endpoints';
import { ThemeProvider } from '../../context/ThemeContext';
import { aGroup, aStatement, aTransaction } from '../../test/statementData';
import type { AccountStatementGroup, StatementSummary, Transaction } from '../../types';
import { GapDetails } from './GapDetails';
import { StatementDetails } from './StatementDetails';

vi.mock('../../api/endpoints', () => ({
  statementImportsApi: { transactions: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
}));

const base = aStatement('s', '2026-11-01', '2026-11-30', {
  displayTitle: 'SBI Savings ••1234', displaySubtitle: 'Nov 2026 statement', fileName: 'nov.pdf', openingBalance: 1000, closingBalance: 750.25,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => aTransaction(`t${i + 1}`, `2026-11-${String(i + 1).padStart(2, '0')}`, 10));
const spies = { onOriginal: vi.fn(), onSummary: vi.fn(), onImportAgain: vi.fn(), onDelete: vi.fn(), onChoose: vi.fn(), onPlans: vi.fn() };
type Over = Partial<Parameters<typeof StatementDetails>[0]>;

function open(s: StatementSummary, others: StatementSummary[] = [], group: Partial<AccountStatementGroup> = {}, over: Over = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (x: StatementSummary) => {
    const all = [x, ...others.filter((o) => o.id !== x.id), ...(x.id === s.id ? [] : [s])];
    const g = aGroup('a', 'SBI Savings', all, group);
    const dates = new Map(all.filter((d) => d.statementPeriodStart).map((d) => [d.id, { start: d.statementPeriodStart!, end: d.statementPeriodEnd!, approximate: false }]));
    return (
      <QueryClientProvider client={client}>
        <ThemeProvider><StatementDetails chosen={{ kind: 'statement', statement: x, group: g }} all={all} dates={dates} summaryIncluded wholeFileAllowed={null} summaryBusy={false} error={null} previous={null} next={null} {...spies} {...over} /></ThemeProvider>
      </QueryClientProvider>
    );
  };
  const view = render(ui(s));
  return { switchTo: (x: StatementSummary) => view.rerender(ui(x)) };
}
const holds = (by: Record<string, Transaction[]>) => vi.mocked(statementImportsApi.transactions).mockImplementation((id) => Promise.resolve(by[id] ?? []));

beforeEach(() => { Object.values(spies).forEach((f) => f.mockReset()); vi.mocked(statementImportsApi.transactions).mockReset(); holds({}); });

it('is in the order the design gives', async () => {
  holds({ s: many(1) });
  open(base);
  await screen.findByText('1 transaction from this statement');
  const text = document.body.textContent!;
  const order = ['Nov 2026 statement', 'SBI Savings, 1 to 30 November 2026', 'Opening balance₹1,000.00', 'Closing balance₹750.25', 'Download originalPDF', 'Fynora summaryPDF', '1 transaction from this', 'Uploaded as nov.pdf', 'Import this file again', 'Delete statement'];
  expect(order.map((x) => text.indexOf(x))).toEqual(order.map((x) => text.indexOf(x)).sort((a, b) => a - b));
  order.forEach((x) => expect(text).toContain(x));
});

describe('transactions', () => {
  it('shows the five newest, then all, and the sums without duplicates', async () => {
    const user = userEvent.setup();
    holds({ s: [...many(6), aTransaction('in', '2026-11-20', 500, 'INCOME'), aTransaction('dup', '2026-11-21', 99, 'EXPENSE', { reconciliationStatus: 'DUPLICATE' })] });
    open({ ...base, transactionsSkipped: 3, duplicateCount: 1 });
    expect(await screen.findByText('8 transactions from this statement')).toBeInTheDocument();
    expect(screen.getByText('₹60.00')).toHaveClass('text-danger');
    expect(screen.getByText('₹500.00')).toHaveClass('text-success');
    expect(screen.getByText('+₹500.00')).toHaveClass('text-success');
    expect(screen.getAllByText('-₹10.00')[0]).toHaveClass('text-danger');
    expect(screen.getByText(/Duplicate, not counted/)).toBeInTheDocument();
    expect(screen.getByText('3 transactions left out when you imported it.')).toBeInTheDocument();
    expect(screen.getByText('1 looks like a transaction you already have.')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Shop dup');
    await user.click(screen.getByRole('button', { name: 'Show all 8' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  it('says so when they cannot be loaded, and keeps the rest', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.transactions).mockRejectedValueOnce(new Error('offline'));
    open(base);
    expect(await screen.findByText("We couldn't load these transactions.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download original/ })).toBeEnabled();
    holds({ s: many(2) });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('2 transactions from this statement')).toBeInTheDocument();
  });

  it('shows only the second statement\'s when the first is still loading', async () => {
    let first = (_: Transaction[]) => {};
    vi.mocked(statementImportsApi.transactions).mockImplementation((id) => (id === 's' ? new Promise((r) => { first = r; }) : Promise.resolve([aTransaction('b', '2026-10-01', 7)])));
    const other = aStatement('b', '2026-10-01', '2026-10-31');
    const { switchTo } = open(base);
    switchTo(other);
    expect(await screen.findByText('1 transaction from this statement')).toBeInTheDocument();
    first(many(3));
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByText('Shop b')).toBeInTheDocument();
  });

  it('says there are none now', async () => {
    open(base);
    expect(await screen.findByText('No transactions from this statement now')).toBeInTheDocument();
    expect(screen.queryByText(/out,/)).not.toBeInTheDocument();
  });
});

describe('balances', () => {
  it('has a due amount and date for a card, and no lines when nothing was printed', async () => {
    const { switchTo } = open({ ...base, totalAmountDue: 1200, paymentDueDate: '2026-12-18' }, [], { accountType: 'CREDIT_CARD' });
    expect(screen.getByText('Total due').parentElement).toHaveTextContent('₹1,200.00');
    expect(screen.getByText('Due date').parentElement).toHaveTextContent('18');
    expect(screen.queryByText('Opening balance')).not.toBeInTheDocument();
    switchTo(aStatement('n', '2026-10-01', '2026-10-31'));
    expect(screen.queryByText(/balance|Total due/i)).not.toBeInTheDocument();
    await screen.findByText('No transactions from this statement now');
  });
});

describe('notes', () => {
  const old = aStatement('old', '2026-11-01', '2026-11-30', { supersededBy: 's' });

  it('links a replaced statement and its replacement', async () => {
    const user = userEvent.setup();
    const { switchTo } = open(base, [old]);
    expect(screen.getByText('This replaced an earlier copy.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'See the earlier copy' }));
    expect(spies.onChoose).toHaveBeenLastCalledWith('old');
    switchTo(old);
    expect(screen.getByText(/A newer statement took its place, so these transactions aren't counted\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open the newer one' }));
    expect(spies.onChoose).toHaveBeenLastCalledWith('s');
    expect(screen.getByRole('button', { name: 'Import this file again' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import this file again' })).toHaveAccessibleDescription('A newer statement replaced this one. Import that one again instead.');
  });

  it('counts the same file twice from both, and waits for both', async () => {
    const user = userEvent.setup();
    const second = aStatement('two', '2026-11-01', '2026-11-30', { sameFileAs: 's', importedAt: '2026-12-05T00:00:00Z' });
    let late = (_: Transaction[]) => {};
    vi.mocked(statementImportsApi.transactions).mockImplementation((id) => (id === 'two' ? new Promise((r) => { late = r; }) : Promise.resolve(many(3))));
    open(base, [second]);
    await screen.findByText('3 transactions from this statement');
    expect(screen.queryByText(/You imported this file twice/)).not.toBeInTheDocument();
    late(many(1));
    expect(await screen.findByText('You imported this file twice.')).toBeInTheDocument();
    expect(screen.getByText(/The first holds 3 transactions now, the second 1\. Deleting one removes only its own\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open the second' }));
    expect(spies.onChoose).toHaveBeenCalledWith('two');
  });

  it('names three copies in order', async () => {
    holds({ s: many(3), b: many(2), c: [] });
    open(aStatement('b', '2026-11-01', '2026-11-30', { sameFileAs: 's', importedAt: '2026-12-02T10:00:00Z' }), [base, aStatement('c', '2026-11-01', '2026-11-30', { sameFileAs: 's', importedAt: '2026-12-06T00:00:00Z' })]);
    expect(await screen.findByText('You imported this file 3 times.')).toBeInTheDocument();
    expect(screen.getByText(/They hold 3, 2 and 0 transactions now\./)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Open the/ }).map((b) => b.textContent)).toEqual(['Open the first', 'Open the third']);
  });

  it('says where the dates came from when the file prints none', () => {
    const csv = aStatement('csv', null, null, { fileName: 'x.csv' });
    open(csv, [], {}, { dates: new Map([['csv', { start: '2026-11-02', end: '2026-11-27', approximate: true }]]) });
    expect(screen.getByText('SBI Savings, about 2 to 27 November 2026')).toBeInTheDocument();
    expect(screen.getByText('This file prints no dates. They come from its first and last transaction.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download original/ })).toHaveTextContent('CSV');
  });
});

describe('only the latest month', () => {
  const cut: StatementSummary = { ...base, latestMonthOnly: true };
  const FIRST = 'Only November was added from this file.';
  const note = () => screen.queryByText(/was added from this file/);

  it('says Plus can add the rest, and leads to the plans, when the plan has the limit', async () => {
    open(cut, [], {}, { wholeFileAllowed: false });
    expect(note()).toHaveTextContent(`${FIRST} Plus can add the rest.`);
    await userEvent.setup().click(screen.getByRole('button', { name: 'See Plus' }));
    expect(spies.onPlans).toHaveBeenCalledOnce();
  });

  it('says to import it again when the plan has no limit', () => {
    open(cut, [], {}, { wholeFileAllowed: true });
    expect(note()).toHaveTextContent(`${FIRST} Import it again to add the rest.`);
    expect(screen.queryByRole('button', { name: 'See Plus' })).not.toBeInTheDocument();
  });

  it('only says what was added while the plan is not known', () => {
    open(cut);
    expect(note()?.textContent).toBe(FIRST);
    expect(screen.queryByRole('button', { name: 'See Plus' })).not.toBeInTheDocument();
  });

  it.each([
    ['its account was deleted', { deleted: true }, {}],
    ['its account uses Bank Sync', { primarySource: 'ACCOUNT_AGGREGATOR' as const }, {}],
    ['it was replaced', {}, { supersededBy: 'x' }],
  ])('offers nothing when it cannot be imported again: %s', (_why, group, over) => {
    open({ ...cut, ...over }, [], group, { wholeFileAllowed: false });
    expect(note()?.textContent).toBe(FIRST);
    expect(screen.queryByRole('button', { name: 'See Plus' })).not.toBeInTheDocument();
  });

  it('is gone once the whole file is here, and stays when the second copy was cut too', () => {
    const again = { sameFileAs: 's', importedAt: '2026-12-02T10:00:00Z' };
    open(cut, [aStatement('two', '2026-09-01', '2026-11-30', again)], {}, { wholeFileAllowed: true });
    expect(note()).not.toBeInTheDocument();
    cleanup();
    open(cut, [aStatement('two', '2026-11-01', '2026-11-30', { ...again, latestMonthOnly: true })], {}, { wholeFileAllowed: true });
    expect(note()).toBeInTheDocument();
  });

  it('is not shown without the mark, or when the month is not known', () => {
    open(base, [], {}, { wholeFileAllowed: false });
    expect(note()).not.toBeInTheDocument();
    cleanup();
    open({ ...cut, statementPeriodStart: null }, [], {}, { wholeFileAllowed: false });
    expect(note()).not.toBeInTheDocument();
  });
});

describe('buttons', () => {
  it('marks the summary as Plus only when the plan is known not to have it', () => {
    open(base, [], {}, { summaryIncluded: false });
    expect(screen.getByRole('button', { name: /Fynora summary/ })).toHaveTextContent('Plus');
  });
  it('does not while the plan is unknown', () => {
    open(base, [], {}, { summaryIncluded: null });
    expect(screen.getByRole('button', { name: /Fynora summary/ })).not.toHaveTextContent('Plus');
  });
  it('is busy while the summary is made, and shows an error beside them', () => {
    open(base, [], {}, { summaryBusy: true, error: 'Too large.' });
    expect(screen.getByRole('button', { name: /Making the summary…/ })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Too large.');
  });
  it('each do their own thing', async () => {
    const user = userEvent.setup();
    open(base);
    await user.click(screen.getByRole('button', { name: /Download original/ }));
    await user.click(screen.getByRole('button', { name: /Fynora summary/ }));
    await user.click(screen.getByRole('button', { name: 'Import this file again' }));
    await user.click(screen.getByRole('button', { name: 'Delete statement' }));
    for (const f of [spies.onOriginal, spies.onSummary, spies.onImportAgain, spies.onDelete]) expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('a gap', () => {
  const gap = { accountId: 'a', start: '2026-09-01', end: '2026-09-30', before: 900.1, after: 600 };
  const draw = (over: Partial<typeof gap> | { before: null }, group: Partial<AccountStatementGroup> = {}) => {
    const onImport = vi.fn();
    render(<GapDetails chosen={{ kind: 'gap', gap: { ...gap, ...over }, group: aGroup('a', 'SBI Savings', [], group) }} previous={null} next={null} onImport={onImport} />);
    return onImport;
  };

  it('says what it means, with the balances either side and no sign', async () => {
    const onImport = draw({});
    expect(screen.getByRole('heading', { name: 'No statement here' })).toBeInTheDocument();
    expect(screen.getByText('SBI Savings, 1 to 30 September 2026')).toBeInTheDocument();
    expect(screen.getByText('Nothing you imported covers these days, so transactions from those days may not be in your totals.')).toBeInTheDocument();
    expect(screen.getByText('Difference').parentElement).toHaveTextContent(/^Difference₹300\.10$/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Import a statement for these days' }));
    expect(onImport).toHaveBeenCalled();
  });
  it('has no balances when one is unknown', () => { draw({ before: null }); expect(screen.queryByText(/Balance|Difference/)).not.toBeInTheDocument(); });
  it('has none for a credit card', () => { draw({}, { accountType: 'CREDIT_CARD' }); expect(screen.queryByText(/Balance|Difference/)).not.toBeInTheDocument(); });
});

it('has no close button beside the list', () => {
  open(base);
  expect(within(document.body).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
});
