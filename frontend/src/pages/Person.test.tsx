import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PersonDetail } from '../api/endpoints';
import Person from './Person';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({
  peopleApi: { person: vi.fn(), setFamily: vi.fn(), removeSplitRule: vi.fn(), deleteEntry: vi.fn(), settle: vi.fn(), renamePerson: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const person = vi.mocked(peopleApi.person);
const setFamily = vi.mocked(peopleApi.setFamily);
const removeSplitRule = vi.mocked(peopleApi.removeSplitRule);
const deleteEntry = vi.mocked(peopleApi.deleteEntry);
const settle = vi.mocked(peopleApi.settle);
const renamePerson = vi.mocked(peopleApi.renamePerson);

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

function show(path = '/app/people/vpa%3Afriend.k',
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  render(
    <QueryClientProvider client={client}>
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
  renamePerson.mockReset().mockResolvedValue({ personKey: 'vpa:friend.k', label: 'Kiran' });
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


describe('Person: rename (people spec Part 8)', () => {
  it('Rename opens a Name field with the current label, and Save stores what was typed', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Name');
    expect(field).toHaveValue('Friend K');
    expect(field).toHaveAttribute('maxLength', '60');
    await userEvent.clear(field);
    await userEvent.type(field, 'Kiran');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(renamePerson).toHaveBeenCalledWith('vpa:friend.k', 'Kiran'));
    expect(refreshed).toHaveBeenCalled();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });

  it('Enter saves and Escape cancels without saving', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), '{Escape}');
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(renamePerson).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), ' S{Enter}');
    await waitFor(() => expect(renamePerson).toHaveBeenCalledWith('vpa:friend.k', 'Friend K S'));
  });

  // Transactions' "See all" heading, gone back to after this, would otherwise show the old name first.
  it('a saved name is already known to a list of that person\'s payments, and to no one else\'s', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['people', 'of-payment', 'txn-1'], { personKey: 'vpa:friend.k', label: 'Friend K' });
    client.setQueryData(['people', 'of-payment', 'txn-2'], { personKey: 'vpa:other', label: 'Other' });
    show(undefined, client);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Kiran');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));

    await waitFor(() => expect(client.getQueryData(['people', 'of-payment', 'txn-1']))
      .toEqual({ personKey: 'vpa:friend.k', label: 'Kiran' }));
    expect(client.getQueryData(['people', 'of-payment', 'txn-2'])).toEqual({ personKey: 'vpa:other', label: 'Other' });
  });

  it('while renamed, it shows the bank\'s name and offers to go back to it', async () => {
    person.mockResolvedValue(detail({ label: 'Kiran', bankLabel: 'FRIEND K SAMPLE' }));
    show();
    expect(await screen.findByRole('heading', { name: 'Kiran' })).toBeInTheDocument();
    expect(screen.getByText('Bank name: FRIEND K SAMPLE')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: "Use the bank's name" }));
    await waitFor(() => expect(renamePerson).toHaveBeenCalledWith('vpa:friend.k', null));
  });

  it('with no name given, there is no bank-name line and no way back to offer', async () => {
    show();
    await screen.findByRole('heading', { name: 'Friend K' });
    expect(screen.queryByText(/Bank name:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Use the bank's name" })).not.toBeInTheDocument();
  });

  it('a refused name shows the server\'s sentence and keeps the field open', async () => {
    renamePerson.mockRejectedValue({ response: { data: { errorCode: 'TXN_020', message: 'Use up to 60 characters, all of them ones you can see.' } } });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), ' bad');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Use up to 60 characters, all of them ones you can see.')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });

  it('a name being typed for one person never carries to the next', async () => {
    person.mockImplementation(async (key: string) => detail({ personKey: key, label: key === 'vpa:two' ? 'Second P' : 'First P' }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <MemoryRouter initialEntries={['/app/people/vpa%3Aone']}>
          <Link to="/app/people/vpa%3Atwo">next person</Link>
          <Routes><Route path="/app/people/:personKey" element={<Person />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), ' edited');
    await userEvent.click(screen.getByRole('link', { name: 'next person' }));
    expect(await screen.findByRole('heading', { name: 'Second P' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });

  it('puts the focus back on Rename when the field closes', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), '{Escape}');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename' })).toHaveFocus());
  });

  it('saving without a change sends nothing and says nothing', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.type(screen.getByLabelText('Name'), '  {Enter}');
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    expect(renamePerson).not.toHaveBeenCalled();
    expect(screen.queryByText('Name saved.')).not.toBeInTheDocument();
  });

  it('says it went back when the server kept the bank\'s name', async () => {
    renamePerson.mockResolvedValue({ personKey: 'vpa:friend.k', label: 'Friend K' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), '\u200B{Enter}');
    expect(await screen.findByText("Back to the bank's name.")).toBeInTheDocument();
  });

  it('never lets the browser correct or fill in a name', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Name');
    expect(field).toHaveAttribute('autocomplete', 'off');
    expect(field).toHaveAttribute('autocorrect', 'off');
    expect(field).toHaveAttribute('spellcheck', 'false');
  });
});

describe('Person: show all payments (people spec Part 9)', () => {
  it('opens Transactions on everything with this person, the name kept out of the address', async () => {
    person.mockResolvedValue(detail({ paymentTxnId: 'txn-9' }));
    function Landed() {
      const l = useLocation();
      return <p>{`landed ${l.pathname}${l.search} ${JSON.stringify(l.state)}`}</p>;
    }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <MemoryRouter initialEntries={['/app/people/vpa%3Afriend.k']}>
          <Routes>
            <Route path="/app/people/:personKey" element={<Person />} />
            <Route path="/app/transactions" element={<Landed />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole('link', { name: 'Show all payments' }));

    expect(await screen.findByText('landed /app/transactions?person=txn-9 {"payee":"Friend K","incoming":false,"both":true}')).toBeInTheDocument();
  });

  it('is not offered with no payment to show, or by an older server, which would list everyone', async () => {
    person.mockResolvedValue(detail({ paymentTxnId: null }));
    show();
    expect(await screen.findByRole('heading', { name: 'Friend K' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Show all payments' })).not.toBeInTheDocument();
  });

  it('is not offered when the server does not send the payment', async () => {
    show();
    expect(await screen.findByRole('heading', { name: 'Friend K' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Show all payments' })).not.toBeInTheDocument();
  });
});
