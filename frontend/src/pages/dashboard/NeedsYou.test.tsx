import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { statementRefreshApi, transactionsApi } from '../../api/endpoints';
import type { NeedsYouAction, NeedsYouKind } from '../../types';
import { NeedsYou, NeedsYouButton, useNeedsYou } from './NeedsYou';

vi.mock('../../api/endpoints', () => ({
  statementRefreshApi: { overview: vi.fn(), applyAll: vi.fn(), refreshOne: vi.fn(), run: vi.fn() },
  transactionsApi: { confirmNotDuplicate: vi.fn() },
}));

const action = (kind: NeedsYouKind, over: Partial<NeedsYouAction> = {}): NeedsYouAction =>
  ({ kind, count: 1, name: null, date: null, amount: null, targetId: null, ...over });
const SIX = [
  action('CARD_BILL', { count: 2, name: 'HDFC Card', date: '2026-12-18', amount: 12340 }),
  action('LOW_BALANCE', { name: 'Salary account', amount: 812 }),
  action('BUDGET_REACHED', { name: 'Dining', amount: 500 }),
  action('PAYMENTS_TO_SORT', { count: 5 }),
  action('DUPLICATES', { count: 3 }),
  action('STATEMENT', { name: 'SBI Savings', date: '2026-11-10' }),
];
// Lower case, as the server sends them.
const DUPLICATES = [
  { transactionId: 'd1', date: '2026-11-20', merchant: 'corner cafe', amount: 420 },
  { transactionId: 'd2', date: '2026-11-21', merchant: 'fresh basket', amount: 99 },
];
const overview = (updatable: number, locked = 0) => ({
  enabled: true, savePasswordAvailable: false,
  updatable: Array.from({ length: updatable }, (_, i) => ({ statementImportId: `u${i}`, fileName: `u${i}.pdf`, accountName: null, periodStart: null, periodEnd: null })),
  needsPassword: Array.from({ length: locked }, (_, i) => ({ statementImportId: `l${i}`, fileName: `locked${i}.pdf`, accountName: null, periodStart: null, periodEnd: null })),
}) as never;

function Page({ actions }: { actions: NeedsYouAction[] | undefined }) {
  const [list, setList] = useState(actions);
  const needs = useNeedsYou(list);
  return (
    <MemoryRouter>
      <p data-testid="count">{needs.count}</p>
      <NeedsYouButton count={needs.count} sectionId="needs-you" />
      <NeedsYou rows={needs.rows} count={needs.count} duplicates={DUPLICATES} duplicateCount={3} id="needs-you" />
      <button onClick={() => setList((l) => l?.slice(1))}>settle the first</button>
    </MemoryRouter>
  );
}
const show = (actions: NeedsYouAction[] | undefined) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  render(<QueryClientProvider client={client}><Page actions={actions} /></QueryClientProvider>);
  return invalidated;
};
const rows = () => within(screen.getByRole('list', { name: 'Needs you' })).getAllByRole('listitem').filter((li) => li.dataset.kind);

describe('NeedsYou', () => {
  beforeEach(() => {
    vi.mocked(statementRefreshApi.overview).mockReset().mockResolvedValue({ enabled: false, updatable: [], needsPassword: [], savePasswordAvailable: false } as never);
    vi.mocked(transactionsApi.confirmNotDuplicate).mockReset().mockResolvedValue(undefined as never);
  });

  it('shows rows in the order the server sent, all of them', () => {
    show(SIX);
    expect(rows().map((r) => r.dataset.kind)).toEqual(SIX.map((a) => a.kind));
    expect(screen.getByTestId('count')).toHaveTextContent('6');
  });

  it('opens the one account or card a row is about, and the list for several', () => {
    show([action('CARD_BILL', { name: 'Sample card', date: '2026-12-18', targetId: 'c1' }), action('LOW_BALANCE', { name: 'Salary', targetId: 'a1' })]);
    expect(screen.getByRole('link', { name: 'Open card' })).toHaveAttribute('href', '/app/accounts?account=c1');
    expect(screen.getByRole('link', { name: 'Open account' })).toHaveAttribute('href', '/app/accounts?account=a1');
  });

  it('opens the list when it is about several, or the server did not say which', () => {
    show([action('CARD_BILL', { count: 2, name: 'Sample card', date: '2026-12-18', targetId: 'c1' }), action('LOW_BALANCE', { name: 'Salary' })]);
    expect(screen.getByRole('link', { name: 'Open cards' })).toHaveAttribute('href', '/app/accounts');
    expect(screen.getByRole('link', { name: 'Open account' })).toHaveAttribute('href', '/app/accounts');
  });

  it('closes a settled row over a moment, out of reach while it goes', async () => {
    show(SIX);
    await userEvent.click(screen.getByRole('button', { name: 'settle the first' }));
    const going = document.querySelector<HTMLElement>('[data-kind="CARD_BILL"]')!;
    expect(going).toHaveClass('is-leaving');
    expect(going).toHaveAttribute('inert');
    expect(screen.getByTestId('count')).toHaveTextContent('5');
    await waitFor(() => expect(document.querySelector('[data-kind="CARD_BILL"]')).toBeNull());
  });

  it('says each kind in one line, led by the named one', () => {
    show(SIX);
    expect(rows().map((r) => r.textContent)).toEqual([
      '2 card bills due, first on 18 DecHDFC Card, ₹12,340 owedOpen cards',
      'Salary account is running low₹812 leftOpen account',
      'Dining budget reached₹500 over its limitView budget',
      '5 payments need a categorySort them',
      '3 possible duplicatesLeft out of your totalsReview',
      'SBI Savings statements stop on 10 NovImport',
    ]);
  });

  it('says one, several, an unknown amount and a gap with no account in their own words', () => {
    show([
      action('CARD_BILL', { name: 'HDFC Card', date: '2026-12-18' }), action('LOW_BALANCE', { count: 2, name: 'Wallet', amount: -50 }),
      action('BUDGET_REACHED', { count: 2, name: 'Dining', amount: 0 }), action('PAYMENTS_TO_SORT'), action('DUPLICATES'), action('STATEMENT'),
    ]);
    expect(rows().map((r) => r.textContent)).toEqual([
      'HDFC Card bill due 18 DecOpen card',
      '2 accounts are running lowLowest: Wallet, -₹50Open accounts',
      '2 budgets reachedDiningView budgets',
      '1 payment needs a categorySort it',
      '1 possible duplicateLeft out of your totalsReview',
      'A statement is missingImport',
    ]);
  });

  it('opens Quick sort for payments to sort', () => {
    show([action('PAYMENTS_TO_SORT')]);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/app/transactions?sort=1');
  });

  it('skips a kind a newer server added', () => {
    show([action('ADDED_LATER' as NeedsYouKind), action('PAYMENTS_TO_SORT')]);
    expect(rows()).toHaveLength(1);
    expect(screen.getByTestId('count')).toHaveTextContent('1');
  });

  it('says when nothing is waiting', () => {
    show([]);
    expect(screen.getByText('Nothing needs you right now.')).toBeInTheDocument();
    expect(screen.getByTestId('count')).toHaveTextContent('0');
  });

  it('opens duplicates in place, with Not a duplicate', async () => {
    const invalidated = show([action('DUPLICATES', { count: 3 })]);
    const review = screen.getByRole('button', { name: 'Review' });
    expect(review).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(review);
    expect(screen.getByText('Corner Cafe')).toBeInTheDocument();
    expect(screen.getByText('20 Nov, ₹420')).toBeInTheDocument();
    expect(screen.getByText('and 1 more')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Not a duplicate: Corner Cafe, ₹420' }));
    expect(transactionsApi.confirmNotDuplicate).toHaveBeenCalledExactlyOnceWith('d1');
    await waitFor(() => expect(invalidated).toHaveBeenCalledWith({ queryKey: ['dashboard-summary'] }));
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['transactions'] });
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['report'] });
    expect(await screen.findByRole('button', { name: 'Counted: Corner Cafe, ₹420' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Not a duplicate: Fresh Basket, ₹99' })).toBeEnabled();
  });

  it('says so when that answer could not be saved', async () => {
    vi.mocked(transactionsApi.confirmNotDuplicate).mockRejectedValue(new Error('down'));
    show([action('DUPLICATES', { count: 2 })]);
    await userEvent.click(screen.getByRole('button', { name: 'Review' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not a duplicate: Fresh Basket, ₹99' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't update this transaction. Please try again.");
  });

  it('adds the old-statement refresh to the statement row, as one thing', async () => {
    vi.mocked(statementRefreshApi.overview).mockResolvedValue(overview(2, 1));
    show([action('STATEMENT', { name: 'SBI Savings', date: '2026-11-10' })]);
    expect(await screen.findByText('An updated reading is ready for 2 of your statements')).toBeInTheDocument();
    expect(screen.getByTestId('count')).toHaveTextContent('1');
    await userEvent.click(screen.getByRole('button', { name: 'Enter the password for locked0.pdf' }));
    expect(screen.getByRole('dialog', { name: 'Update this statement' })).toBeInTheDocument();
  });

  it('counts the refresh as a row of its own when no statement is missing', async () => {
    vi.mocked(statementRefreshApi.overview).mockResolvedValue(overview(1));
    show([]);
    expect(await screen.findByText('An updated reading is ready for one of your statements')).toBeInTheDocument();
    expect(screen.getByTestId('count')).toHaveTextContent('1');
    expect(screen.queryByText('Nothing needs you right now.')).toBeNull();
  });

  it('keeps showing what changed after the last refresh is done', async () => {
    vi.mocked(statementRefreshApi.overview).mockResolvedValueOnce(overview(1)).mockResolvedValue(overview(0));
    vi.mocked(statementRefreshApi.applyAll).mockResolvedValue({ remaining: 0, results: [{
      runId: 'r', statementImportId: 'u0', fileName: 'u0.pdf', accountName: null, periodStart: null, periodEnd: null, status: 'APPLIED', createdAt: null,
      rowsChanged: 1, rowsAdded: 0, rowsRemoved: 0, factsChanged: 0, balanceChange: null, reason: null, changed: [], added: [], removed: [], skippedAsDuplicate: [], facts: [],
    }] } as never);
    show([]);
    await userEvent.click(await screen.findByRole('button', { name: 'Update 1 statement' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('0'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('says "4 need you" at the top and moves focus to the list', async () => {
    show(SIX.slice(0, 4));
    await userEvent.click(screen.getByRole('button', { name: '4 need you' }));
    expect(document.getElementById('needs-you')).toHaveFocus();
  });

  it('says one, and none, in words', () => {
    render(<><NeedsYouButton count={1} sectionId="x" /><NeedsYouButton count={0} sectionId="x" /></>);
    expect(screen.getByRole('button', { name: '1 needs you' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All clear' })).toBeInTheDocument();
  });

  it('says nothing at all when the server did not send a list', () => {
    show(undefined);
    expect(screen.queryByRole('heading', { name: 'Needs you' })).toBeNull();
  });

  it('drops a row once it is settled', async () => {
    show(SIX);
    await userEvent.click(screen.getByText('settle the first'));
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows()[0].dataset.kind).toBe('LOW_BALANCE');
  });
});
