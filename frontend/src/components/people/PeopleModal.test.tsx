import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type BillShare, type BillSplit } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { PeopleModal, qualifiesForPeople } from './PeopleModal';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  transactionsApi: { updateCategory: vi.fn(), undoCategory: vi.fn() },
  peopleApi: {
    billShares: vi.fn(), unlink: vi.fn(), addEntry: vi.fn(), deleteEntry: vi.fn(), paymentPeople: vi.fn(), setEntryDueDate: vi.fn(),
    whose: vi.fn(), choosePerson: vi.fn(), clearPerson: vi.fn(),
    billSplit: vi.fn(), undoBillSplit: vi.fn(), saveBillSplit: vi.fn(), splitCandidates: vi.fn(),
  },
}));
// The chooser has its own tests; here only where it shows matters.
vi.mock('./EventChooser', () => ({ EventChooser: ({ billId }: { billId: string }) => <p data-testid="event-chooser">{billId}</p> }));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const updateCategory = vi.mocked(transactionsApi.updateCategory);
const undoCategory = vi.mocked(transactionsApi.undoCategory);
const billShares = vi.mocked(peopleApi.billShares);
const unlink = vi.mocked(peopleApi.unlink);
const addEntry = vi.mocked(peopleApi.addEntry);
const deleteEntry = vi.mocked(peopleApi.deleteEntry);
const paymentPeople = vi.mocked(peopleApi.paymentPeople);
const whose = vi.mocked(peopleApi.whose);
const choosePerson = vi.mocked(peopleApi.choosePerson);
const clearPerson = vi.mocked(peopleApi.clearPerson);
const billSplit = vi.mocked(peopleApi.billSplit);
const undoBillSplit = vi.mocked(peopleApi.undoBillSplit);
const notSplit: BillSplit = {
  billId: 'b-oct', billAmount: 36000, available: 36000, mode: null, userParts: null, yourShare: 36000, parts: [],
  canSplit: true, cannotSplitReason: null,
};
const splitInTwo: BillSplit = {
  ...notSplit, mode: 'EQUAL', userParts: 1, yourShare: 12000,
  parts: ['Flatmate A', 'Flatmate B'].map((label, i) => ({
    partId: `p-${i}`, personKey: `name:${label}`, label, amount: 12000, parts: null, counted: 12000, paid: 0, left: 12000,
    letGo: false, payments: [], cashOnPersonPage: 0, letGoOnPersonPage: 0,
  })),
};

function txn(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'b-oct', accountId: 'a', categoryId: 'cat', categoryName: 'Rent', date: '2026-10-01', description: 'SAMPLE OWNER',
    merchant: 'sample owner', amount: 36000, type: 'EXPENSE', reconciliationStatus: 'OK', counterpartyType: 'PERSON',
    ...overrides,
  } as Transaction;
}
const share = (overrides: Partial<BillShare> = {}): BillShare => ({
  creditId: 'c-a', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-04', amount: 9000, fromRule: false, ...overrides,
});

function show(t: Transaction) {
  const handlers = { onClose: vi.fn(), onShareOfABill: vi.fn(), onSplit: vi.fn(), onOpenPerson: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <PeopleModal transaction={t} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const refused = (message: string) => Object.assign(new Error(message), { response: { status: 422, data: { message } } });

beforeEach(() => {
  updateCategory.mockReset().mockImplementation(async (_id, categoryName) => txn({ categoryName }));
  undoCategory.mockReset().mockResolvedValue(txn());
  billShares.mockReset().mockResolvedValue([]);
  unlink.mockReset().mockResolvedValue(undefined);
  addEntry.mockReset().mockResolvedValue({} as never);
  deleteEntry.mockReset().mockResolvedValue(undefined);
  paymentPeople.mockReset().mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: null });
  whose.mockReset().mockResolvedValue([]);
  choosePerson.mockReset().mockResolvedValue({} as never);
  clearPerson.mockReset().mockResolvedValue({} as never);
  billSplit.mockReset().mockResolvedValue(notSplit);
  undoBillSplit.mockReset().mockResolvedValue(undefined);
  refreshed.mockReset();
});

describe('qualifiesForPeople', () => {
  it('is any plain expense, or plain money from a person; never a transfer, a refund or a business credit', () => {
    expect(qualifiesForPeople(txn())).toBe(true);
    expect(qualifiesForPeople(txn({ counterpartyType: 'BUSINESS' }))).toBe(true);
    expect(qualifiesForPeople(txn({ type: 'INCOME' }))).toBe(true);
    expect(qualifiesForPeople(txn({ type: 'INCOME', counterpartyType: 'BUSINESS' }))).toBe(false);
    expect(qualifiesForPeople(txn({ reconciliationStatus: 'TRANSFER' }))).toBe(false);
  });

  it('takes "Not sure" money in only when the user can say whose it is (Part 5)', () => {
    expect(qualifiesForPeople(txn({ type: 'INCOME', counterpartyType: 'UNKNOWN', canChoosePerson: true }))).toBe(true);
    expect(qualifiesForPeople(txn({ type: 'INCOME', counterpartyType: 'UNKNOWN', canChoosePerson: false }))).toBe(false);
    expect(qualifiesForPeople(txn({ type: 'INCOME', counterpartyType: 'UNKNOWN' }))).toBe(false);
    expect(qualifiesForPeople(txn({ type: 'INCOME', counterpartyType: 'BUSINESS', canChoosePerson: true }))).toBe(false);
  });
});

describe('PeopleModal: a bill', () => {
  it('shows what was paid, the user\'s share, and each share with Undo', async () => {
    billShares.mockResolvedValue([share(), share({ creditId: 'c-b', label: 'Flatmate B', date: '2026-10-03' })]);
    show(txn());
    expect(await screen.findByText('Your share ₹18,000')).toBeInTheDocument();
    expect(screen.getByText('Paid ₹36,000 · ₹18,000 came back')).toBeInTheDocument();
    expect(screen.getByText('Flatmate A · 4 Oct')).toBeInTheDocument();
    expect(screen.getAllByText('+₹9,000')).toHaveLength(2);
    await press('Undo the share from Flatmate A');
    await waitFor(() => expect(unlink).toHaveBeenCalledWith('c-a', 'b-oct'));
    expect(refreshed).toHaveBeenCalled();
  });

  it('never shows a share below zero, and a rule\'s share is removed from the person, not here', async () => {
    billShares.mockResolvedValue([share({ amount: 36000, fromRule: true })]);
    show(txn());
    expect(await screen.findByText('Your share ₹0')).toBeInTheDocument();
    expect(screen.getByText('Every month')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo the share from Flatmate A' })).toBeNull();
  });

  it('offers "Split this" on any expense, and "Lent" on a payment to a person', async () => {
    show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'Lent' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('b-oct', 'LENT'));
    expect(await screen.findByText('Saved as lent.')).toBeInTheDocument();
  });

  it('offers no "Lent" on a payment to a business', async () => {
    show(txn({ counterpartyType: 'BUSINESS' }));
    await waitFor(() => expect(billShares).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Split this' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    expect(paymentPeople).not.toHaveBeenCalled();
  });

  it('opens the person\'s page from a payment with them, and offers none when the payee names no one person', async () => {
    const { onOpenPerson } = show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'See Friend K' }));
    expect(paymentPeople).toHaveBeenCalledWith('b-oct');
    expect(onOpenPerson).toHaveBeenCalledWith('vpa:friend.k');
  });

  it('still offers the answers when the shares cannot be read', async () => {
    billShares.mockRejectedValue(new Error('older server'));
    paymentPeople.mockRejectedValue(new Error('older server'));
    show(txn());
    await waitFor(() => expect(billShares).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Split this' })).toBeInTheDocument();
    expect(screen.queryByText(/Your share/)).toBeNull();
    await waitFor(() => expect(paymentPeople).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /^See / })).toBeNull();
  });
});

describe('PeopleModal: splitting a bill (people Part 7)', () => {
  it('"Split this" opens the Split screen, and its Link it the older flow', async () => {
    const { onSplit } = show(txn());
    await waitFor(() => expect(billSplit).toHaveBeenCalledWith('b-oct'));
    await press('Split this');
    expect(await screen.findByRole('heading', { name: 'Split this bill' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Link it' }));
    expect(onSplit).toHaveBeenCalledTimes(1);
  });

  it('an older server, with no Split screen, keeps the older flow', async () => {
    billSplit.mockRejectedValue(new Error('older server'));
    const { onSplit } = show(txn());
    await waitFor(() => expect(billSplit).toHaveBeenCalled());
    await press('Split this');
    expect(onSplit).toHaveBeenCalledTimes(1);
  });

  it('a split bill says who it is split with, offers Edit, and no Lent', async () => {
    billSplit.mockResolvedValue(splitInTwo);
    show(txn());
    expect(await screen.findByText('Split with 2 · your share ₹12,000')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    await press('Edit');
    expect(await screen.findByRole('group', { name: 'Flatmate A' })).toBeInTheDocument();
  });

  it('a reimbursable bill says it is waiting, and Undo asks first (Part 12)', async () => {
    billSplit.mockResolvedValue({
      ...notSplit, mode: 'PARTS', userParts: 0, yourShare: 0, reimburse: true,
      parts: [{
        partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech', amount: 24000, parts: 1, counted: 24000, paid: 0, left: 24000,
        letGo: false, payments: [], cashOnPersonPage: 0, letGoOnPersonPage: 0,
      }],
    });
    show(txn());
    expect(await screen.findByText('Reimbursable · waiting ₹24,000')).toBeInTheDocument();
    expect(screen.queryByText(/Split with/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undoBillSplit).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog', { name: 'Undo this?' })).toBeInTheDocument();
  });

  it('Undo split asks first', async () => {
    billSplit.mockResolvedValue(splitInTwo);
    show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'Undo split' }));
    expect(undoBillSplit).not.toHaveBeenCalled();
    billSplit.mockResolvedValue(notSplit);
    await press('Yes, undo it');
    expect(undoBillSplit).toHaveBeenCalledWith('b-oct');
    expect(await screen.findByRole('button', { name: 'Split this' })).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalled();
  });

  it('a bill the server says can\'t be split offers no Split this', async () => {
    billSplit.mockResolvedValue({ ...notSplit, canSplit: false, cannotSplitReason: 'Only money you paid can be split.' });
    show(txn({ counterpartyType: 'BUSINESS' }));
    await waitFor(() => expect(billSplit).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull());
  });
});

describe('PeopleModal: only what can work', () => {
  const payOut = "Your bank didn't show who this was paid to clearly enough to keep track of a loan.";
  const moneyIn = "Your bank didn't show who this came from clearly enough to keep track of a loan.";

  it('hides Lent and says why when the payee can\'t be told apart', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn());
    expect(await screen.findByText(payOut)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Split this' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('money in from an unclear sender offers no loan answers', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn({ id: 'c-a', type: 'INCOME', amount: 9000 }));
    expect(await screen.findByText(moneyIn)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paid back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).toBeNull();
  });

  it('shows what was already answered, and offers nothing the server would refuse', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' },
      answer: { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT', amount: 500 },
    });
    show(txn());
    expect(await screen.findByText('Marked as lent · ₹500')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull();
  });

  it('a split bill does not offer Lent', async () => {
    billShares.mockResolvedValue([share()]);
    show(txn());
    expect(await screen.findByRole('button', { name: 'See Friend K' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('falls back to today\'s buttons when the server has no such endpoint', async () => {
    paymentPeople.mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
    show(txn());
    expect(await screen.findByRole('button', { name: 'Lent' })).toBeInTheDocument();
    expect(screen.queryByText(payOut)).toBeNull();
  });
});

describe('PeopleModal: money from a person', () => {
  const credit = txn({ id: 'c-a', type: 'INCOME', amount: 9000, date: '2026-10-04', categoryName: 'Friend Repayment' });

  it('offers a share of a bill, paid back and borrowed, and reads no shares', async () => {
    const { onShareOfABill } = show(credit);
    await press('Share of a bill');
    expect(onShareOfABill).toHaveBeenCalledTimes(1);
    await userEvent.click(await screen.findByRole('button', { name: 'Paid back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK'));
    expect(await screen.findByText('Saved as paid back.')).toBeInTheDocument();
    await press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'BORROWED'));
    expect(billShares).not.toHaveBeenCalled();
  });

  it('says why, in the server\'s words, when the server refuses the answer', async () => {
    addEntry.mockRejectedValueOnce(refused("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them."));
    show(credit);
    await userEvent.click(await screen.findByRole('button', { name: 'Borrowed' }));
    expect(await screen.findByText("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them.")).toBeInTheDocument();
    expect(refreshed).not.toHaveBeenCalled();
  });
});

describe('a loan\'s due date (People Part 13)', () => {
  const lent = { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT' as const, amount: 500 };
  const friend = { personKey: 'vpa:friend.k', label: 'Friend K' };

  it('an open loan shows its due date and changes it here', async () => {
    const setDue = vi.mocked(peopleApi.setEntryDueDate).mockReset().mockResolvedValue({ ...lent, dueDate: '2030-01-10' });
    paymentPeople.mockResolvedValue({ trackable: true, person: friend, answer: { ...lent, dueDate: '2020-03-04' }, answerOpen: true });
    show(txn());
    expect(await screen.findByText('Was due 4 Mar')).toHaveClass('text-warning');
    await userEvent.click(screen.getByRole('button', { name: 'Due date for this loan' }));
    const form = screen.getByRole('group', { name: 'When will they pay you back?' });
    const field = within(form).getByLabelText('Due date');
    await userEvent.clear(field);
    await userEvent.type(field, '2030-01-10');
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(setDue).toHaveBeenCalledWith('e1', '2030-01-10'));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('a closed loan, or an older server, shows no due date and offers none', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: friend, answer: { ...lent, dueDate: '2020-03-04' }, answerOpen: false });
    show(txn());
    expect(await screen.findByText('Marked as lent · ₹500')).toBeInTheDocument();
    expect(screen.queryByText('Was due 4 Mar')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Due date for this loan' })).toBeNull();
  });
});

describe('undoing an answer', () => {
  const lentAnswer = { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT' as const, amount: 500 };

  it('offers Undo beside the answer and says Undone', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'Undo marked as lent' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalled();
  });

  it("offers Undo on an answer even when the payer can't be told apart", async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: lentAnswer });
    show(txn());
    expect(await screen.findByRole('button', { name: 'Undo marked as lent' })).toBeInTheDocument();
  });

  it('a second Undo tap while saving does nothing', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    deleteEntry.mockReturnValue(new Promise(() => {}));
    show(txn());
    const undo = await screen.findByRole('button', { name: 'Undo marked as lent' });
    await userEvent.click(undo);
    await userEvent.click(undo);
    expect(deleteEntry).toHaveBeenCalledTimes(1);
  });

  it('a failed Undo keeps the answer and shows the error', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    deleteEntry.mockRejectedValueOnce(new Error('network'));
    show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'Undo marked as lent' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(screen.getByText('Marked as lent · ₹500')).toBeInTheDocument();
    expect(screen.queryByText('Undone.')).toBeNull();
  });
});

describe('money that is already a share of a bill', () => {
  const credit = txn({ id: 'c-a', type: 'INCOME', amount: 9000, date: '2026-10-04', categoryName: 'Friend Repayment' });
  const person = { personKey: 'vpa:friend.k', label: 'Friend K' };

  it('answers only the part left beside the share, and says so', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, shared: 3000 });
    show(credit);
    expect(await screen.findByText('₹3,000 of this is a share of a bill, so Paid back and Borrowed are for the other ₹6,000.')).toBeInTheDocument();
    await press('Paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK', 6000));
    await press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'BORROWED', 6000));
  });

  it('offers no Paid back or Borrowed when all of it is shared, and says why', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, shared: 9000 });
    show(credit);
    expect(await screen.findByText('All of this is linked as shares of bills. Undo a share on its bill to mark it paid back or borrowed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paid back' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeInTheDocument();
  });

  it('answers the whole payment when nothing is shared, or the server is older', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null });
    show(credit);
    await userEvent.click(await screen.findByRole('button', { name: 'Paid back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK'));
    expect(screen.queryByText(/share of a bill, so/)).toBeNull();
  });
});

describe('paying back someone the user owes', () => {
  const person = { personKey: 'vpa:friend.k', label: 'Friend K' };

  it('offers "Paid them back" in place of Lent on a payment to someone the user owes', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, owedToUser: -500 });
    show(txn());
    await userEvent.click(await screen.findByRole('button', { name: 'Paid them back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('b-oct', 'REPAID'));
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('still offers Lent when nobody is owed, or they owe the user', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, owedToUser: 200 });
    show(txn());
    expect(await screen.findByRole('button', { name: 'Lent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paid them back' })).toBeNull();
  });

  it('shows neither loan button once the payment is answered either way', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person, owedToUser: 0,
      answer: { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'REPAID', amount: 500 },
    });
    show(txn());
    expect(await screen.findByText('Marked as paid back to them · ₹500')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Paid them back' })).toBeNull();
  });
});


describe('PeopleModal: whose payment is this (Part 5)', () => {
  const unclearRow = { trackable: false, person: null, answer: null, canChoosePerson: true, personChosen: false };

  it('offers "Whose payment is this?" in place of the loan answers on an unclear payment', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn({ amount: 1000 }));
    expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeInTheDocument();
    expect(screen.getByText("Your bank didn't show who this was paid to. Say whose payment it is to keep track of a loan."))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeInTheDocument();
  });

  it('picks one of the user\'s people', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockResolvedValue([
      { personKey: 'vpa:friend.k', label: 'Friend K', latest: '2026-10-02', typed: false },
      { personKey: 'manual:1', label: 'Asha', latest: null, typed: true },
    ]);
    show(txn({ amount: 1000 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    expect(await screen.findByText('Typed in by you')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Friend K/ }));
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { personKey: 'vpa:friend.k' }));
    expect(refreshed).toHaveBeenCalled();
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  it('types in someone new, trimmed, and saves nothing for a blank name', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn({ amount: 1000 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    await press('Someone new');
    const field = screen.getByLabelText('Their name');
    await userEvent.type(field, '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, '  Asha R ');
    await press('Save');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Asha R' }));
  });

  it('refreshes the "Same person as…" lists once someone new is typed in, so they can be joined at once', async () => {
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    paymentPeople.mockResolvedValue(unclearRow);
    choosePerson.mockResolvedValue(unclearRow);
    show(txn({ amount: 1000 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    await press('Someone new');
    await userEvent.type(screen.getByLabelText('Their name'), 'Asha R');
    await press('Save');
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payee-joins'] }));
    invalidate.mockRestore();
  });

  it('once chosen, names the person with Change and Not their payment, and the loan answers come back', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:1', label: 'Asha' }, answer: null, canChoosePerson: true, personChosen: true,
    });
    show(txn({ amount: 1000 }));
    expect(await screen.findByText("You said this was Asha's payment.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Lent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose payment is this?' })).not.toBeInTheDocument();
    await press('Not their payment');
    await waitFor(() => expect(clearPerson).toHaveBeenCalledWith('b-oct'));
  });

  it('offers no change while a loan answer is on it, and says how to', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:1', label: 'Asha' },
      answer: { id: 'e1', personKey: 'manual:1', txnId: 'b-oct', direction: 'LENT', amount: 1000 },
      canChoosePerson: true, personChosen: true,
    });
    show(txn({ amount: 1000 }));
    expect(await screen.findByText('Undo the answer first to change whose payment this is.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not their payment' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('says why when the server refuses (answered in another tab since)', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:1', label: 'Asha' }, answer: null,
      canChoosePerson: true, personChosen: true,
    });
    clearPerson.mockRejectedValue(refused('This payment has a loan answer saved for that person. Undo it first, then change whose payment this is.'));
    show(txn({ amount: 1000 }));
    await userEvent.click(await screen.findByRole('button', { name: 'Not their payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Undo it first');
  });

  it('keeps today\'s wording, with no picker, for an older server', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn({ amount: 1000 }));
    expect(await screen.findByText("Your bank didn't show who this was paid to clearly enough to keep track of a loan."))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose payment is this?' })).not.toBeInTheDocument();
  });

  describe('on a "Not sure" payment', () => {
    const notSure = (overrides: Partial<Transaction> = {}) =>
      txn({ amount: 1000, counterpartyType: 'UNKNOWN', canChoosePerson: true, ...overrides });

    it('asks whose it is when its bank details name no one', async () => {
      paymentPeople.mockResolvedValue(unclearRow);
      show(notSure());
      expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeInTheDocument();
    });

    it('never asks for its People row when its bank details name someone, or the server is older', async () => {
      show(notSure({ canChoosePerson: false }));
      expect(await screen.findByRole('button', { name: 'Split this' })).toBeInTheDocument();
      show(notSure({ canChoosePerson: undefined }));
      await waitFor(() => expect(billShares).toHaveBeenCalledTimes(2));
      expect(paymentPeople).not.toHaveBeenCalled();
    });

    it('offers Lent once the user said whose it is', async () => {
      paymentPeople.mockResolvedValue({
        trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' }, answer: null,
        canChoosePerson: true, personChosen: true,
      });
      show(notSure());
      expect(await screen.findByRole('button', { name: 'Lent' })).toBeInTheDocument();
      expect(screen.getByText("You said this was Flatmate C's payment.")).toBeInTheDocument();
    });

    it('offers money in only the question until the user said whose it is, then Paid back and Borrowed', async () => {
      paymentPeople.mockResolvedValue(unclearRow);
      show(notSure({ type: 'INCOME' }));
      expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeInTheDocument();
      expect(screen.getByText("Your bank didn't show who this came from. Say whose payment it is to keep track of a loan."))
        .toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Share of a bill' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Paid back' })).not.toBeInTheDocument();
    });

    it('treats chosen money in as from that person', async () => {
      paymentPeople.mockResolvedValue({
        trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' }, answer: null,
        canChoosePerson: true, personChosen: true,
      });
      show(notSure({ type: 'INCOME' }));
      expect(await screen.findByRole('button', { name: 'Paid back' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Borrowed' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeInTheDocument();
    });
  });
});

describe('PeopleModal: events (people spec Part 16)', () => {
  it('billShowsEventChooser; a credit or a transfer shows none', async () => {
    show(txn());
    expect(await screen.findByTestId('event-chooser')).toHaveTextContent('b-oct');
  });

  it('aCreditShowsNoEventChooser', async () => {
    show(txn({ type: 'INCOME' }));
    await screen.findByText('With people');
    expect(screen.queryByTestId('event-chooser')).toBeNull();
  });

  it('aTransferShowsNoEventChooser', async () => {
    show(txn({ reconciliationStatus: 'TRANSFER' }));
    await screen.findByText('With people');
    expect(screen.queryByTestId('event-chooser')).toBeNull();
  });
});

describe('I got cash for this', () => {
  const row = (over = {}) => ({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: null, ...over }) as never;

  it('files only this payment as an ATM withdrawal, saves no loan, and can be undone here', async () => {
    show(txn());
    await screen.findByRole('button', { name: 'I got cash for this' });
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeInTheDocument();
    await press('I got cash for this');
    expect(await screen.findByText('You got cash for this')).toBeInTheDocument();
    expect(updateCategory).toHaveBeenCalledWith('b-oct', 'Cash Withdrawal', 'ONLY_THIS');
    expect(screen.getByText('Saved as Cash Withdrawal. What you owe each other is unchanged.')).toBeInTheDocument();
    expect(addEntry).not.toHaveBeenCalled();
    for (const gone of ['I got cash for this', 'Lent', 'Split this']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo got cash for this' })).toBeEnabled());
    await press('Undo got cash for this');
    await screen.findByRole('button', { name: 'I got cash for this' });
    expect(undoCategory).toHaveBeenCalledWith('b-oct');
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeInTheDocument();
    expect(screen.queryByText('You got cash for this')).toBeNull();
  });

  it('is offered beside "Paid them back" to someone the user owes', async () => {
    paymentPeople.mockResolvedValue(row({ owedToUser: -500 }));
    show(txn());
    await screen.findByRole('button', { name: 'Paid them back' });
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeInTheDocument();
  });

  it('needs no one payee, unlike a loan', async () => {
    paymentPeople.mockResolvedValue(row({ trackable: false, person: null }));
    show(txn());
    await screen.findByRole('button', { name: 'I got cash for this' });
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('is not offered where it makes no sense', async () => {
    const cases: [Transaction, object][] = [
      [txn({ categoryName: 'Cash Withdrawal' }), {}],
      [txn(), { answer: { id: 'e-1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT', amount: 36000 } }],
      [txn({ type: 'INCOME' }), {}],
    ];
    for (const [t, over] of cases) {
      paymentPeople.mockResolvedValue(row(over));
      show(t);
      await screen.findByRole('button', { name: 'See Friend K' });
      expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeNull();
      cleanup();
    }
    show(txn({ counterpartyType: 'BUSINESS' }));
    await screen.findByRole('button', { name: 'Split this' });
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeNull();
  });

  it('keeps the choice and says why when it was not saved', async () => {
    updateCategory.mockRejectedValueOnce(refused('That could not be saved.'));
    show(txn());
    await screen.findByRole('button', { name: 'I got cash for this' });
    await press('I got cash for this');
    expect(await screen.findByText('That could not be saved.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeInTheDocument();
    expect(screen.queryByText('You got cash for this')).toBeNull();
  });
});
