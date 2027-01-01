import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { payeeJoinsApi, peopleApi, type PersonDetail } from '../api/endpoints';
import Person from './Person';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({
  peopleApi: {
    person: vi.fn(), setRelationship: vi.fn(), relationshipPreview: vi.fn(), undoRelationship: vi.fn(), removeSplitRule: vi.fn(), deleteEntry: vi.fn(), settle: vi.fn(), payCash: vi.fn(), renamePerson: vi.fn(),
    setEntryDueDate: vi.fn(), setPartDueDate: vi.fn(),
    preferences: vi.fn(), setOwnUpiId: vi.fn(),
  },
  // Payee joins (2026-12-01): not offered here; PayeeJoin.test.tsx covers it.
  payeeJoinsApi: { view: vi.fn().mockResolvedValue({ joinsOffered: false, canJoin: false, joined: [] }) },
}));
// The QR card draws on a canvas, which jsdom has not got; PaymentCard.test.tsx covers it.
vi.mock('../components/people/PaymentCard', () => ({ PaymentCard: () => <div data-testid="card" /> }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
const refreshed = vi.fn();
vi.mock('../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const person = vi.mocked(peopleApi.person);
const setRelationship = vi.mocked(peopleApi.setRelationship);
const relationshipPreview = vi.mocked(peopleApi.relationshipPreview);
const undoRelationship = vi.mocked(peopleApi.undoRelationship);
const removeSplitRule = vi.mocked(peopleApi.removeSplitRule);
const deleteEntry = vi.mocked(peopleApi.deleteEntry);
const settle = vi.mocked(peopleApi.settle);
const payCash = vi.mocked(peopleApi.payCash);
const renamePerson = vi.mocked(peopleApi.renamePerson);
const preferences = vi.mocked(peopleApi.preferences);
const setEntryDueDate = vi.mocked(peopleApi.setEntryDueDate);
const setPartDueDate = vi.mocked(peopleApi.setPartDueDate);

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
  setRelationship.mockReset().mockResolvedValue({ filed: 0, undoId: null });
  relationshipPreview.mockReset().mockResolvedValue({ categoryName: 'Household help', willFile: 7, keptAsSet: 2 });
  undoRelationship.mockReset().mockResolvedValue({ restored: 7 });
  removeSplitRule.mockReset().mockResolvedValue(undefined);
  deleteEntry.mockReset().mockResolvedValue(undefined);
  settle.mockReset().mockResolvedValue(undefined);
  payCash.mockReset().mockResolvedValue(undefined);
  renamePerson.mockReset().mockResolvedValue({ personKey: 'vpa:friend.k', label: 'Kiran' });
  refreshed.mockReset();
  preferences.mockReset().mockResolvedValue({ ownUpiId: null });
  setEntryDueDate.mockReset().mockResolvedValue({} as never);
  setPartDueDate.mockReset().mockResolvedValue({} as never);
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
        { date: '2026-09-05', kind: 'LENT', amount: 400, txnId: 'c', splitBillId: 'c' },
        { date: '2026-09-06', kind: 'LENT', amount: 700, txnId: 'd' },
      ],
    }));
    show();
    expect(await screen.findByText('Their share of a bill ₹9,000')).toBeInTheDocument();
    expect(screen.getByText('Their part of a split bill ₹400')).toBeInTheDocument();
    expect(screen.getByText('You lent ₹700')).toBeInTheDocument();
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

  it('says so when the page cannot be loaded', async () => {
    person.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't load this person. Refresh the page to try again.")).toBeInTheDocument();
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

  // ---- People Part 13: due dates ----

  function dueTimeline(): PersonDetail['timeline'] {
    return [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1', open: true, dueDate: '2099-12-05' },
      { date: '2026-09-10', kind: 'LENT', amount: 300, txnId: 't3', entryId: 'e3', open: true, dueDate: '2020-01-05' },
      { date: '2026-09-12', kind: 'LENT', amount: 600, txnId: 'b1', entryId: null, splitBillId: 'b1', partId: 'p1', open: true, dueDate: null },
      { date: '2026-08-01', kind: 'LENT', amount: 900, txnId: 't4', entryId: 'e4', open: false, dueDate: null },
    ];
  }

  it('shows when an open loan is due, and "was due" in the warning colour once the day has passed', async () => {
    person.mockResolvedValue(detail({ timeline: dueTimeline() }));
    show();
    expect(await screen.findByText('Due 5 Dec')).toBeInTheDocument();
    const late = screen.getByText('Was due 5 Jan');
    expect(late).toHaveClass('text-warning');
    expect(screen.getByText('Due 5 Dec')).not.toHaveClass('text-warning');
    // A closed loan says nothing about a due date and offers none.
    expect(screen.queryByRole('button', { name: 'Due date for you lent ₹900' })).not.toBeInTheDocument();
  });

  it('sets a loan\'s due date through its entry, and a split part\'s through the part', async () => {
    person.mockResolvedValue(detail({ timeline: dueTimeline() }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Due date for you lent ₹2,000' }));
    const dialog = screen.getByRole('dialog', { name: 'When will they pay you back?' });
    const field = within(dialog).getByLabelText('Due date');
    expect(field).toHaveValue('2099-12-05');
    await userEvent.clear(field);
    await userEvent.type(field, '2030-12-20');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setEntryDueDate).toHaveBeenCalledWith('e1', '2030-12-20'));

    await userEvent.click(screen.getByRole('button', { name: 'Due date for their part of a split bill ₹600' }));
    const partDialog = screen.getByRole('dialog', { name: 'When will they pay you back?' });
    await userEvent.type(within(partDialog).getByLabelText('Due date'), '2030-11-01');
    await userEvent.click(within(partDialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setPartDueDate).toHaveBeenCalledWith('p1', '2030-11-01'));
  });

  it('Remove clears a due date; a borrowed loan asks when the user will pay', async () => {
    person.mockResolvedValue(detail({ owedToUser: -800, timeline: [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1', open: true, dueDate: '2099-12-05' },
      { date: '2026-09-04', kind: 'BORROWED', amount: 800, txnId: 't2', entryId: 'e2', open: true, dueDate: null },
    ] }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Due date for you lent ₹2,000' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(setEntryDueDate).toHaveBeenCalledWith('e1', null));

    await userEvent.click(screen.getByRole('button', { name: 'Due date for you borrowed ₹800' }));
    const dialog = screen.getByRole('dialog', { name: 'When will you pay them back?' });
    // Nothing set yet: nothing to remove, and Save waits for a date.
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('friendBillTimelineText: their bill reads as your part of it, with no due date or Undo', async () => {
    person.mockResolvedValue(detail({
      owedToUser: -1000,
      timeline: [{ date: '2026-12-05', kind: 'BORROWED', amount: 1000, txnId: null, entryId: null, open: true, otherBillId: 'ob-1' }],
    }));
    show();
    expect(await screen.findByText('Your part of a bill they paid ₹1,000')).toBeInTheDocument();
    expect(screen.queryByText(/You borrowed/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Due date for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Undo / })).not.toBeInTheDocument();
  });

  it('an older server sends no open flag: no due date action', async () => {
    person.mockResolvedValue(detail({ timeline: [{ date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1' }] }));
    show();
    expect(await screen.findByText('You lent ₹2,000')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Due date for/ })).not.toBeInTheDocument();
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
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(screen.queryByText('Undone.')).toBeNull();
  });
});

describe('Person: settling up here, without waiting for Insights', () => {
  it('when they owe the user: paid in cash, or let it go', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(screen.getByRole('button', { name: 'All ₹500' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 500, 500));
    expect(await screen.findByRole('status')).toHaveTextContent('Settled in cash.');
    expect(refreshed).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Let it go' }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'LET_GO'));
  });

  it('when the user owes them: paid them in cash, and no let it go', async () => {
    person.mockResolvedValue(detail({ owedToUser: -800 }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid them in cash' }));
    await userEvent.type(screen.getByLabelText('How much did you give Friend K in cash?'), '300');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 300, -800));
    expect(screen.queryByRole('button', { name: 'Let it go' })).toBeNull();
  });

  it('cash for part of it: starts empty, takes an amount, and leaves the rest open', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    expect(screen.getByLabelText('How much did Friend K give you in cash?')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(payCash).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '150.50');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 150.5, 500));
    expect(await screen.findByText('₹150.50 saved as cash.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('cash for more than is owed, or nothing, is not sent', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '500.01');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Only ₹500 is owed.')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('How much did Friend K give you in cash?'));
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '0');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter an amount, like 500.')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeInTheDocument();
    expect(payCash).not.toHaveBeenCalled();
  });

  it('a balance that changed meanwhile: says so, reads it again and closes the form', async () => {
    payCash.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 409, data: { message: "What's owed has changed since you opened this. Check it before you save this.", errorCode: 'TXN_039' } } }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '500');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText("What's owed has changed since you opened this. Check it before you save this.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('no answer from the server: says it may be saved, reads it again and closes the form', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '500');
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    // Said beside the cash, not at the foot of the page where it can be off the screen.
    expect(screen.getByText("We couldn't tell if that was saved. Check what's owed before you try again.").compareDocumentPosition(screen.getByText('History')))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('offers nothing to settle when all is settled', async () => {
    person.mockResolvedValue(detail({ owedToUser: 0, timeline: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cash|let it go/i })).toBeNull();
  });

  it('says why when the server refuses', async () => {
    payCash.mockRejectedValueOnce(Object.assign(new Error('x'), { response: { status: 422, data: { message: 'Nothing is owed here.' } } }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(screen.getByRole('button', { name: 'All ₹500' }));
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

    expect(await screen.findByText('landed /app/transactions?person=txn-9 {"payee":"Friend K","incoming":false}')).toBeInTheDocument();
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

describe('Person: share a summary (people spec Part 10)', () => {
  const OPEN = [
    { date: '2026-11-02', left: 700, original: 1000, kind: 'LENT' as const, note: 'dinner' },
    { date: '2026-11-09', left: 500, original: 500, kind: 'LENT' as const, note: null },
  ];
  let share: ReturnType<typeof vi.fn>;
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    share = vi.fn().mockResolvedValue(undefined);
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });
  afterEach(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
  async function openAndShare() {
    await userEvent.click(await screen.findByRole('button', { name: 'Share summary' }));
    const preview = await screen.findByRole('dialog', { name: 'Share with Friend K' });
    await userEvent.click(within(preview).getByRole('button', { name: /^(Share|Copy)$/ }));
  }

  it('shows the exact text first, and shares nothing until Share is pressed', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Share summary' }));
    const preview = await screen.findByRole('dialog', { name: 'Share with Friend K' });
    expect(within(preview).getByText(/₹700 left of ₹1,000 dinner on 2 Nov/)).toBeInTheDocument();
    expect(within(preview).getByText('Your notes on these payments are in it. Check it before you send it.')).toBeInTheDocument();
    expect(share).not.toHaveBeenCalled();
    await userEvent.click(within(preview).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(share).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  it('says nothing about notes when none are in it', async () => {
    person.mockResolvedValue(detail({ owedToUser: 500, openItems: [{ date: '2026-11-09', left: 500, original: 500, kind: 'LENT', note: null }] }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Share summary' }));
    const preview = await screen.findByRole('dialog', { name: 'Share with Friend K' });
    expect(within(preview).queryByText(/Your notes/)).not.toBeInTheDocument();
  });

  it('closes the preview once shared', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await openAndShare();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('leaves the amount out of the pay link above ₹1,00,000, as one UPI payment can be no more', async () => {
    person.mockResolvedValue(detail({ owedToUser: 150000, openItems: [{ date: '2026-11-09', left: 150000, original: 150000, kind: 'LENT', note: null }] }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({
      text: expect.stringMatching(/\nPay here: upi:\/\/pay\?pa=user\.sample%40okbank&pn=Sample%20User&cu=INR$/),
    }));
  });

  it('shares what they owe, written to them, with the pay link to the saved UPI id', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({
      text: "Hi Friend, here's what's open between us: ₹700 left of ₹1,000 dinner on 2 Nov, ₹500 on 9 Nov. ₹1,200 in all.\n"
        + 'Pay here: upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=1200.00&cu=INR',
    }));
  });

  it('with no UPI id saved, shares it without a link and never asks for one', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].text).not.toContain('upi://');
    expect(screen.queryByLabelText('Your UPI ID')).not.toBeInTheDocument();
  });

  it('when the user owes them, says so and never adds a pay link', async () => {
    person.mockResolvedValue(detail({
      owedToUser: -800, openItems: [{ date: '2026-11-04', left: 800, original: 800, kind: 'BORROWED', note: null }],
    }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text: "Hi Friend, here's what I owe you: ₹800 borrowed on 4 Nov." }));
  });

  it('copies it where there is no share sheet, and says so', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await openAndShare();
    expect(await screen.findByText('Copied the summary. Send it to Friend K yourself.')).toBeInTheDocument();
    expect(writeText.mock.calls[0][0]).toContain("Hi Friend, here's what's open between us");
  });

  it('still shares, without a link, when the saved UPI id cannot be read', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    preferences.mockRejectedValue(new Error('offline'));
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].text).not.toContain('upi://');
  });

  it('is not offered when all is settled, or by an older server that sends nothing open', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 0, timeline: [], openItems: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share summary' })).not.toBeInTheDocument();
  });

  it('is not offered by an older server that leaves the open items out', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 500 }));
    show();
    expect(await screen.findByText('Owes you ₹500')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share summary' })).not.toBeInTheDocument();
  });

describe('Person page, payee joins', () => {
  it('offers "Same person as…" for their newest payment while the server offers joining', async () => {
    vi.mocked(payeeJoinsApi.view).mockResolvedValueOnce({ joinsOffered: true, canJoin: true, joined: [] });
    person.mockResolvedValueOnce(detail({ paymentTxnId: 't9' }));
    show();
    expect(await screen.findByRole('button', { name: 'Same person as…' })).toBeInTheDocument();
    expect(payeeJoinsApi.view).toHaveBeenCalledWith('t9');
  });
});
});

describe('Person page, who they are to you', () => {
  const picker = () => screen.findByRole('combobox', { name: 'Who is Friend K to you?' });

  it('shows the tag they have, and what it does', async () => {
    person.mockResolvedValue(detail({ relationship: 'COOK' }));
    show();
    expect(await picker()).toHaveValue('COOK');
    expect(screen.getByText('Payments to Friend K file as Household help.')).toBeInTheDocument();
  });

  it('shows Relative for someone marked family before tags', async () => {
    person.mockResolvedValue(detail({ family: true }));
    show();
    expect(await picker()).toHaveValue('RELATIVE');
    expect(screen.getByText("Fynora doesn't ask whether money with family is a loan.")).toBeInTheDocument();
  });

  it('asks before a service tag files their payments, then saves it and offers Undo', async () => {
    setRelationship.mockResolvedValue({ filed: 7, undoId: 'u1' });
    show();
    await userEvent.selectOptions(await picker(), 'COOK');
    await waitFor(() => expect(relationshipPreview).toHaveBeenCalledWith('vpa:friend.k', 'COOK'));
    const confirm = await screen.findByRole('dialog', { name: 'File 7 payments to Friend K, and future ones, as Household help?' });
    expect(within(confirm).getByText('2 you set yourself stay as they are.')).toBeInTheDocument();
    expect(setRelationship).not.toHaveBeenCalled();

    await userEvent.click(within(confirm).getByRole('button', { name: 'File them' }));
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'COOK'));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    await waitFor(() => expect(refreshed).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:friend.k', undoId: 'u1', relationship: 'COOK', previousRelationship: null,
    }));
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
  });

  it('leaves out the line about payments set by hand when there are none', async () => {
    relationshipPreview.mockResolvedValue({ categoryName: 'Rent', willFile: 3, keptAsSet: 0 });
    show();
    await userEvent.selectOptions(await picker(), 'LANDLORD');
    const confirm = await screen.findByRole('dialog', { name: 'File 3 payments to Friend K, and future ones, as Rent?' });
    expect(within(confirm).queryByText(/you set yourself/)).not.toBeInTheDocument();
  });

  it('saves a service tag straight away when it has nothing to file', async () => {
    relationshipPreview.mockResolvedValue({ categoryName: 'Household help', willFile: 0, keptAsSet: 1 });
    show();
    await userEvent.selectOptions(await picker(), 'MAID');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'MAID'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('saves nothing when the confirm is cancelled, and shows the tag they had', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await userEvent.selectOptions(await picker(), 'COOK');
    const confirm = await screen.findByRole('dialog', { name: 'File 7 payments to Friend K, and future ones, as Household help?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(setRelationship).not.toHaveBeenCalled();
    expect(await picker()).toHaveValue('FRIEND');
  });

  it('saves a family tag without asking, and Undo puts back the tag they had', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await userEvent.selectOptions(await picker(), 'SPOUSE');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'SPOUSE'));
    expect(relationshipPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:friend.k', undoId: null, relationship: 'SPOUSE', previousRelationship: 'FRIEND',
    }));
  });

  it('clears the tag with None, and Undo saves the tag they had again', async () => {
    person.mockResolvedValue(detail({ relationship: 'COLLEAGUE' }));
    show();
    await userEvent.selectOptions(await picker(), '');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', null));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(setRelationship).toHaveBeenLastCalledWith('vpa:friend.k', 'COLLEAGUE'));
    expect(undoRelationship).not.toHaveBeenCalled();
  });

  it('says so when Undo finds the tag changed since, instead of claiming it undid it', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await userEvent.selectOptions(await picker(), 'SPOUSE');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'SPOUSE'));
    // Changed on another device since: the server's Undo does nothing.
    undoRelationship.mockResolvedValue({ restored: 0 });
    person.mockResolvedValue(detail({ relationship: 'COLLEAGUE' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("This can't be undone: who they are has changed since.")).toBeInTheDocument();
    expect(screen.queryByText('Undone.')).not.toBeInTheDocument();
  });

  it('keeps the Undo of a save when the next tag is cancelled', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await userEvent.selectOptions(await picker(), 'SPOUSE');
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await userEvent.selectOptions(await picker(), 'COOK');
    const confirm = await screen.findByRole('dialog', { name: 'File 7 payments to Friend K, and future ones, as Household help?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('says nothing more for a shared-money tag', async () => {
    person.mockResolvedValue(detail({ relationship: 'FLATMATE' }));
    show();
    expect(await picker()).toHaveValue('FLATMATE');
    expect(screen.queryByText(/file as|never asked about/)).not.toBeInTheDocument();
  });

  it('keeps the page and says so when saving fails', async () => {
    setRelationship.mockRejectedValue(new Error('offline'));
    show();
    await userEvent.selectOptions(await picker(), 'SPOUSE');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});

describe('Person: the way back', () => {
  function showFrom(state: unknown) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[{ pathname: '/app/people/vpa%3Afriend.k', state }]}>
          <Routes><Route path="/app/people/:personKey" element={<Person />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('goes back to People when opened from the People list', async () => {
    showFrom({ from: 'people' });
    const back = await screen.findByRole('link', { name: 'People' });
    expect(back).toHaveAttribute('href', '/app/people');
  });

  it('goes back to Insights otherwise', async () => {
    showFrom(null);
    expect(await screen.findByRole('link', { name: 'Insights' })).toHaveAttribute('href', '/app/insights');
  });
});

describe('Person: ask for what they owe with a QR', () => {
  it('offers Ask beside Share summary when they owe you, and opens it for them', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200 }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask Friend K' });
    expect(within(dialog).getByText('Owes you ₹1,200.00')).toBeInTheDocument();
  });

  it('offers no Ask when they owe you nothing', async () => {
    person.mockResolvedValue(detail({ owedToUser: -300 }));
    show();
    await screen.findByText('Friend K');
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument();
  });
});
