import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PersonDetail } from '../api/endpoints';
import Person from './Person';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({
  peopleApi: { person: vi.fn(), setFamily: vi.fn(), removeSplitRule: vi.fn(), deleteEntry: vi.fn(), settle: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const person = vi.mocked(peopleApi.person);
const setFamily = vi.mocked(peopleApi.setFamily);
const removeSplitRule = vi.mocked(peopleApi.removeSplitRule);
const deleteEntry = vi.mocked(peopleApi.deleteEntry);
const settle = vi.mocked(peopleApi.settle);

function detail(overrides: Partial<PersonDetail> = {}): PersonDetail {
  return {
    personKey: 'vpa:friend.k', label: 'Friend K', owedToUser: 500, since: '2026-09-03', family: false,
    timeline: [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1' },
      { date: '2026-09-20', kind: 'PAID_BACK', amount: 1500, txnId: 't2' },
    ],
    rules: [],
    ...overrides,
  };
}

function show(path = '/app/people/vpa%3Afriend.k') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/people/:personKey" element={<Person />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  person.mockReset().mockResolvedValue(detail());
  setFamily.mockReset().mockResolvedValue(undefined);
  removeSplitRule.mockReset().mockResolvedValue(undefined);
  deleteEntry.mockReset().mockResolvedValue(undefined);
  settle.mockReset().mockResolvedValue(undefined);
  refreshed.mockReset();
});

describe('Person', () => {
  it('reads the person from the address, and shows what they owe, since when, and the history', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Friend K' })).toBeInTheDocument();
    expect(person).toHaveBeenCalledWith('vpa:friend.k');
    expect(screen.getByText('Owes you ₹500')).toBeInTheDocument();
    expect(screen.getByText('Open since 3 Sep')).toBeInTheDocument();
    expect(screen.getByText('You lent ₹2,000')).toBeInTheDocument();
    expect(screen.getByText('Paid back ₹1,500')).toBeInTheDocument();
  });

  it('says when the user owes them', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: -800, timeline: [{ date: '2026-09-12', kind: 'BORROWED', amount: 800, txnId: 't3' }] }));
    show();
    expect(await screen.findByText('You owe ₹800')).toBeInTheDocument();
    expect(screen.getByText('You borrowed ₹800')).toBeInTheDocument();
  });

  it('says "All settled" with nothing open', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 0, since: null }));
    show();
    expect(await screen.findByText('All settled')).toBeInTheDocument();
    expect(screen.queryByText(/Open since/)).toBeNull();
  });

  it('names every kind of entry in the history', async () => {
    person.mockResolvedValueOnce(detail({
      owedToUser: 0,
      timeline: [
        { date: '2026-09-01', kind: 'SHARE', amount: 9000, txnId: 'a' },
        { date: '2026-09-02', kind: 'REPAID', amount: 300, txnId: 'b' },
        { date: '2026-09-03', kind: 'CASH_SETTLED', amount: 200, txnId: null },
        { date: '2026-09-04', kind: 'LET_GO', amount: 100, txnId: null },
      ],
    }));
    show();
    expect(await screen.findByText('Their share of a bill ₹9,000')).toBeInTheDocument();
    expect(screen.getByText('You paid back ₹300')).toBeInTheDocument();
    expect(screen.getByText('Settled in cash ₹200')).toBeInTheDocument();
    expect(screen.getByText('Let go ₹100')).toBeInTheDocument();
  });

  it('removes a rule, and every figure refreshes', async () => {
    person.mockResolvedValue(detail({
      rules: [{ id: 'r1', senderKey: 'vpa:friend.k', billCategoryId: 'c', billCategory: 'Rent', billPayeeKey: 'vpa:owner.b', billMerchant: 'Sample Owner' }],
    }));
    show();
    expect(await screen.findByText('Rent shares, every month')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove the Rent rule' }));
    await waitFor(() => expect(removeSplitRule).toHaveBeenCalledWith('r1'));
    await waitFor(() => expect(refreshed).toHaveBeenCalled());
  });

  it('marks them family, which stops loan questions about them', async () => {
    show();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Family' }));
    await waitFor(() => expect(setFamily).toHaveBeenCalledWith('vpa:friend.k', true));
    await waitFor(() => expect(refreshed).toHaveBeenCalled());
  });

  it('says so when the page cannot be loaded', async () => {
    person.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText("Couldn't load this person. Try again later.")).toBeInTheDocument();
  });
});

describe('Person: undoing a history line', () => {
  const withIds = detail({
    timeline: [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1' },
      { date: '2026-09-10', kind: 'SHARE', amount: 300, txnId: 'c1', entryId: null },
      { date: '2026-09-20', kind: 'CASH_SETTLED', amount: 2000, txnId: null, entryId: 'e2' },
      { date: '2026-09-21', kind: 'LET_GO', amount: 700, txnId: 't3', entryId: 'e3' },
    ],
  });

  it('every entry line has Undo, and a share line has none', async () => {
    person.mockResolvedValue(withIds);
    show();
    expect(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo settled in cash ₹2,000' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo let go ₹700' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /their share of a bill/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Undo / })).toHaveLength(3);
  });

  it('Undo calls deleteEntry, refreshes, and says Undone', async () => {
    person.mockResolvedValue(withIds);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('e1'));
    expect(await screen.findByRole('status')).toHaveTextContent('Undone.');
    expect(refreshed).toHaveBeenCalled();
  });

  it('no Undo without an entry id (an older server)', async () => {
    show();
    expect(await screen.findByText('You lent ₹2,000')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Undo / })).toBeNull();
  });

  it('a failed Undo shows the error and says nothing was undone', async () => {
    person.mockResolvedValue(withIds);
    deleteEntry.mockRejectedValueOnce(new Error('network'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save that. Try again.");
    expect(screen.queryByText('Undone.')).toBeNull();
  });
});

describe('Person: settling up here, without waiting for Insights', () => {
  it('when they owe the user: paid in cash, or let it go', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'CASH'));
    expect(await screen.findByRole('status')).toHaveTextContent('Settled in cash.');
    expect(refreshed).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Let it go' }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'LET_GO'));
  });

  it('when the user owes them: paid them in cash, and no let it go', async () => {
    person.mockResolvedValue(detail({ owedToUser: -800 }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid them in cash' }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'CASH'));
    expect(screen.queryByRole('button', { name: 'Let it go' })).toBeNull();
  });

  it('offers nothing to settle when all is settled', async () => {
    person.mockResolvedValue(detail({ owedToUser: 0, timeline: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cash|let it go/i })).toBeNull();
  });

  it('says why when the server refuses', async () => {
    settle.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 422, data: { message: 'Nothing is owed here.' } } }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is owed here.');
  });
});

