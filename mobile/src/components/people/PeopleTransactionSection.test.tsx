import { AccessibilityInfo, Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { light } from '../../theme/palette';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type BillShare, type BillSplit } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import type { Transaction } from '../../types';
import { PeopleTransactionSection } from './PeopleTransactionSection';
import { rowOf } from '../../test/rowOf';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  transactionsApi: { updateCategory: jest.fn(), undoCategory: jest.fn() },
  peopleApi: { billShares: jest.fn(), unlink: jest.fn(), addEntry: jest.fn(), deleteEntry: jest.fn(), paymentPeople: jest.fn(),
    setEntryDueDate: jest.fn(),
    whose: jest.fn(), choosePerson: jest.fn(), clearPerson: jest.fn(), billSplit: jest.fn(), undoBillSplit: jest.fn() },
}));
// The chooser has its own tests; here only where it shows, and what it opens, matter.
jest.mock('./EventChooser', () => {
  const { Pressable: MockPressable, Text: MockText } = jest.requireActual('react-native');
  return { EventChooser: ({ billId, onOpen }: { billId: string; onOpen?: (id: string) => void }) => (
    <MockPressable testID="event-chooser" accessibilityRole="button" accessibilityLabel={`event chooser ${billId}`}
      onPress={() => onOpen?.('goa')}><MockText>{onOpen ? 'opens' : 'text only'}</MockText></MockPressable>
  ) };
});
jest.mock('../../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));

const updateCategory = transactionsApi.updateCategory as jest.Mock;
const undoCategory = transactionsApi.undoCategory as jest.Mock;
const billShares = peopleApi.billShares as jest.Mock;
const unlink = peopleApi.unlink as jest.Mock;
const addEntry = peopleApi.addEntry as jest.Mock;
const deleteEntry = peopleApi.deleteEntry as jest.Mock;
const paymentPeople = peopleApi.paymentPeople as jest.Mock;
const whose = peopleApi.whose as jest.Mock;
const choosePerson = peopleApi.choosePerson as jest.Mock;
const clearPerson = peopleApi.clearPerson as jest.Mock;
const billSplit = peopleApi.billSplit as jest.Mock;
const undoBillSplit = peopleApi.undoBillSplit as jest.Mock;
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
    merchant: 'sample owner', paymentMethod: 'UPI', amount: 36000, type: 'EXPENSE', tags: [], notes: null,
    reconciliationStatus: 'OK', recurring: true, needsCategoryReview: false, pendingBankCorrection: false,
    categoryManuallySet: true, counterpartyType: 'PERSON', international: false,
    ...overrides,
  } as Transaction;
}

const share = (overrides: Partial<BillShare> = {}): BillShare => ({
  creditId: 'c-a', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-04', amount: 9000, fromRule: false, ...overrides,
});

function show(t: Transaction) {
  const handlers = { onShareOfABill: jest.fn(), onSplit: jest.fn(), onSplitBill: jest.fn(), onOpenPerson: jest.fn(), onOpenEvent: jest.fn(), onChanged: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PeopleTransactionSection transaction={t} {...handlers} />
    </QueryClientProvider>,
  );
  return { ...handlers, client };
}

// How the server refuses an answer it cannot keep: an answered error with its own sentence.
const refused = (message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status: 422, data: { message, errorCode: 'TXN_007' } },
});

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  updateCategory.mockReset().mockImplementation(async (_id, categoryName) => txn({ categoryName }));
  undoCategory.mockReset().mockResolvedValue(txn());
  billShares.mockReset().mockResolvedValue([]);
  unlink.mockReset().mockResolvedValue(undefined);
  addEntry.mockReset().mockResolvedValue({});
  deleteEntry.mockReset().mockResolvedValue(undefined);
  paymentPeople.mockReset().mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: null });
  whose.mockReset().mockResolvedValue([]);
  choosePerson.mockReset().mockResolvedValue({});
  clearPerson.mockReset().mockResolvedValue({});
  billSplit.mockReset().mockResolvedValue(notSplit);
  undoBillSplit.mockReset().mockResolvedValue(undefined);
  (invalidateFinancialData as jest.Mock).mockReset();
});

describe('PeopleTransactionSection: a split bill (people Part 7)', () => {
  it('an older server, with no Split sheet, keeps the older flow', async () => {
    billSplit.mockRejectedValue(new Error('older server'));
    const { onSplit, onSplitBill, client } = show(txn());
    // Wait for the read to have failed: until then, "Split this" opens the sheet, which says it couldn't load.
    await waitFor(() => expect(client.getQueryState(['people', 'split', 'b-oct'])?.status).toBe('error'));
    // The cache fails first; React Query tells the screen on a later timer, which this lets run.
    await act(() => new Promise((done) => setTimeout(done, 0)));
    press('Split this');
    expect(onSplit).toHaveBeenCalledTimes(1);
    expect(onSplitBill).not.toHaveBeenCalled();
  });

  it('says who it is split with, offers Edit, and no Lent', async () => {
    billSplit.mockResolvedValue(splitInTwo);
    const { onSplitBill } = show(txn());
    expect(await screen.findByText('Split with 2 · your share ₹12,000')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    press('Edit the split');
    expect(onSplitBill).toHaveBeenCalledTimes(1);
  });

  it('a reimbursable bill says what is waiting, and its Undo says what it undoes (Part 12)', async () => {
    const employer = { ...splitInTwo.parts[0], partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech',
      amount: 24000, parts: 1, counted: 24000, paid: 0, left: 24000, letGo: false, payments: [] };
    billSplit.mockResolvedValue({ ...splitInTwo, mode: 'PARTS', userParts: 0, yourShare: 0, parts: [employer], reimburse: true });
    show(txn());
    expect(await screen.findByText('Reimbursable · waiting ₹24,000')).toBeOnTheScreen();
    expect(screen.queryByText(/Split with/)).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Undo this? It is no longer reimbursable, and any payment marked on it is removed.')).toBeOnTheScreen();
    expect(undoBillSplit).not.toHaveBeenCalled();
  });

  it('Undo split asks first', async () => {
    billSplit.mockResolvedValue(splitInTwo);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Undo split' }));
    expect(undoBillSplit).not.toHaveBeenCalled();
    billSplit.mockResolvedValue(notSplit);
    press('Yes, undo it');
    await waitFor(() => expect(undoBillSplit).toHaveBeenCalledWith('b-oct'));
    expect(await screen.findByRole('button', { name: 'Split this' })).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('a bill the server says can\'t be split offers no Split this', async () => {
    billSplit.mockResolvedValue({ ...notSplit, canSplit: false, cannotSplitReason: 'Only money you paid can be split.' });
    show(txn({ counterpartyType: 'BUSINESS' }));
    await waitFor(() => expect(billSplit).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull());
  });
});

describe('PeopleTransactionSection: a bill', () => {
  it('shows what was paid, the user\'s share, and each share with Undo', async () => {
    billShares.mockResolvedValue([share(), share({ creditId: 'c-b', label: 'Flatmate B', date: '2026-10-03' })]);
    show(txn());
    expect(await screen.findByText('Your share ₹18,000')).toBeTruthy();
    expect(screen.getByText('Paid ₹36,000 · ₹18,000 came back')).toBeTruthy();
    expect(screen.getByText('Flatmate A · 4 Oct')).toBeTruthy();
    expect(screen.getAllByText('+₹9,000')).toHaveLength(2);
    press('Undo the share from Flatmate A');
    await waitFor(() => expect(unlink).toHaveBeenCalledWith('c-a', 'b-oct'));
    await waitFor(() => expect(invalidateFinancialData).toHaveBeenCalled());
  });

  it('never shows a share below zero, and a rule\'s share is removed from the person, not here', async () => {
    billShares.mockResolvedValue([share({ amount: 36000, fromRule: true })]);
    show(txn());
    expect(await screen.findByText('Your share ₹0')).toBeTruthy();
    expect(screen.getByText('Every month')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo the share from Flatmate A' })).toBeNull();
  });

  it('offers "Split this" on any expense, and "Lent" on a payment to a person', async () => {
    const { onSplit, onSplitBill } = show(txn());
    await waitFor(() => expect(billSplit).toHaveBeenCalledWith('b-oct'));
    press('Split this');
    expect(onSplitBill).toHaveBeenCalledTimes(1);
    expect(onSplit).not.toHaveBeenCalled();
    fireEvent.press(await screen.findByRole('button', { name: 'Lent' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('b-oct', 'LENT'));
    expect(await screen.findByText('Saved as lent.')).toBeTruthy();
  });

  it('offers no "Lent" on a payment to a business', async () => {
    show(txn({ counterpartyType: 'BUSINESS' }));
    await waitFor(() => expect(billShares).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Split this' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('still offers the answers when the shares cannot be read', async () => {
    billShares.mockRejectedValue(new Error('older server'));
    show(txn());
    await waitFor(() => expect(billShares).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Split this' })).toBeTruthy();
    expect(screen.queryByText(/Your share/)).toBeNull();
  });
});

describe('PeopleTransactionSection: the person', () => {
  it('opens the person\'s page from a payment with them', async () => {
    const { onOpenPerson } = show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'See Friend K' }));
    expect(paymentPeople).toHaveBeenCalledWith('b-oct');
    expect(onOpenPerson).toHaveBeenCalledWith('vpa:friend.k');
  });

  it('offers no page when the payee does not name one person, or for a business', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn());
    await waitFor(() => expect(paymentPeople).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /^See / })).not.toBeOnTheScreen();
    paymentPeople.mockClear();
    show(txn({ id: 'biz', counterpartyType: 'BUSINESS' }));
    await waitFor(() => expect(billShares).toHaveBeenCalledWith('biz'));
    expect(paymentPeople).not.toHaveBeenCalled();
  });
});

describe('PeopleTransactionSection: only what can work', () => {
  const payOut = "Your bank didn't show who this was paid to clearly enough to keep track of a loan.";
  const moneyIn = "Your bank didn't show who this came from clearly enough to keep track of a loan.";

  it('hides Lent and says why when the payee can\'t be told apart', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn());
    expect(await screen.findByText(payOut)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Split this' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeOnTheScreen();
  });

  it('money in from an unclear sender offers no loan answers', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn({ id: 'c-a', type: 'INCOME', amount: 9000 }));
    expect(await screen.findByText(moneyIn)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Paid back' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).not.toBeOnTheScreen();
  });

  it('shows what was already answered, and offers nothing the server would refuse', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' },
      answer: { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT', amount: 500 },
    });
    show(txn());
    expect(await screen.findByText('Marked as lent · ₹500')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Split this' })).not.toBeOnTheScreen();
  });

  it('a split bill does not offer Lent', async () => {
    billShares.mockResolvedValue([share()]);
    show(txn());
    expect(await screen.findByRole('button', { name: 'See Friend K' })).toBeTruthy();
    expect(await screen.findByText('Flatmate A · 4 Oct')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeOnTheScreen();
  });

  it('falls back to today\'s buttons when the server has no such endpoint', async () => {
    paymentPeople.mockRejectedValue(Object.assign(new Error('Not Found'), { isAxiosError: true, response: { status: 404 } }));
    show(txn());
    expect(await screen.findByRole('button', { name: 'Lent' })).toBeTruthy();
    expect(screen.queryByText(payOut)).not.toBeOnTheScreen();
  });
});

describe('PeopleTransactionSection: money from a person', () => {
  const credit = txn({ id: 'c-a', type: 'INCOME', amount: 9000, date: '2026-10-04', categoryName: 'Friend Repayment' });

  it('offers a share of a bill, paid back and borrowed, and reads no shares', async () => {
    const { onShareOfABill } = show(credit);
    press('Share of a bill');
    expect(onShareOfABill).toHaveBeenCalledTimes(1);
    fireEvent.press(await screen.findByRole('button', { name: 'Paid back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK'));
    expect(await screen.findByText('Saved as paid back.')).toBeTruthy();
    press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'BORROWED'));
    expect(billShares).not.toHaveBeenCalled();
  });

  it('says why, in the server\'s words, when the server refuses the answer', async () => {
    addEntry.mockRejectedValueOnce(refused("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them."));
    show(credit);
    fireEvent.press(await screen.findByRole('button', { name: 'Borrowed' }));
    expect(await screen.findByText("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them.")).toBeTruthy();
  });

  it('says so when an answer fails', async () => {
    addEntry.mockRejectedValueOnce(new Error('offline'));
    show(credit);
    fireEvent.press(await screen.findByRole('button', { name: 'Paid back' }));
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeTruthy();
    expect(invalidateFinancialData).not.toHaveBeenCalled();
  });

  it('shows nothing for money from a business', () => {
    show(txn({ type: 'INCOME', counterpartyType: 'BUSINESS' }));
    expect(screen.queryByRole('button', { name: 'Share of a bill' })).toBeNull();
    expect(screen.queryByText('Shared with people')).toBeNull();
  });
});

describe('PeopleTransactionSection: undoing an answer', () => {
  const lentAnswer = { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT', amount: 500 };

  it('offers Undo beside the answer and says Undone', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Undo marked as lent' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('Undone.')).toBeTruthy();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('says Undone out loud to a screen reader, since the Undo button it pressed goes away', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Undo marked as lent' }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Undone.'));
    announce.mockRestore();
  });

  it("offers Undo on an answer even when the payer can't be told apart", async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: lentAnswer });
    show(txn());
    expect(await screen.findByRole('button', { name: 'Undo marked as lent' })).toBeTruthy();
  });

  it('a second Undo tap while saving does nothing', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    deleteEntry.mockReturnValue(new Promise(() => {}));
    show(txn());
    const undo = await screen.findByRole('button', { name: 'Undo marked as lent' });
    fireEvent.press(undo);
    fireEvent.press(undo);
    expect(deleteEntry).toHaveBeenCalledTimes(1);
  });

  it('a failed Undo keeps the answer and shows the error', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: lentAnswer });
    deleteEntry.mockRejectedValueOnce(refused('That answer could not be undone.'));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Undo marked as lent' }));
    expect(await screen.findByText('That answer could not be undone.')).toBeTruthy();
    expect(screen.getByText('Marked as lent · ₹500')).toBeTruthy();
    expect(screen.queryByText('Undone.')).not.toBeOnTheScreen();
  });
});

describe('PeopleTransactionSection: money that is already a share of a bill', () => {
  const credit = txn({ id: 'c-a', type: 'INCOME', amount: 9000, date: '2026-10-04', categoryName: 'Friend Repayment' });
  const person = { personKey: 'vpa:friend.k', label: 'Friend K' };

  it('answers only the part left beside the share, and says so', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, shared: 3000 });
    show(credit);
    expect(await screen.findByText('₹3,000 of this is a share of a bill, so Paid back and Borrowed are for the other ₹6,000.')).toBeTruthy();
    press('Paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK', 6000));
    press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'BORROWED', 6000));
  });

  it('offers no Paid back or Borrowed when all of it is shared, and says why', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, shared: 9000 });
    show(credit);
    expect(await screen.findByText('All of this is linked as shares of bills. Undo a share on its bill to mark it paid back or borrowed.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Paid back' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeTruthy();
  });

  it('answers the whole payment when nothing is shared, or the server is older', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null });
    show(credit);
    fireEvent.press(await screen.findByRole('button', { name: 'Paid back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('c-a', 'PAID_BACK'));
    expect(screen.queryByText(/share of a bill, so/)).not.toBeOnTheScreen();
  });
});

describe('PeopleTransactionSection: paying back someone the user owes', () => {
  const person = { personKey: 'vpa:friend.k', label: 'Friend K' };

  it('offers "Paid them back" in place of Lent on a payment to someone the user owes', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, owedToUser: -500 });
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Paid them back' }));
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('b-oct', 'REPAID'));
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeOnTheScreen();
  });

  it('still offers Lent when nobody is owed, or they owe the user', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person, answer: null, owedToUser: 200 });
    show(txn());
    expect(await screen.findByRole('button', { name: 'Lent' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Paid them back' })).not.toBeOnTheScreen();
  });

  it('shows neither loan button once the payment is answered either way', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person, owedToUser: 0,
      answer: { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'REPAID', amount: 500 },
    });
    show(txn());
    expect(await screen.findByText('Marked as paid back to them · ₹500')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lent' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Paid them back' })).not.toBeOnTheScreen();
  });
});


describe('PeopleTransactionSection: whose payment is this (Part 5)', () => {
  const unclearRow = { trackable: false, person: null, answer: null, canChoosePerson: true, personChosen: false };
  const people = [
    { personKey: 'vpa:friend.k', label: 'Friend K', latest: '2026-11-20', typed: false },
    { personKey: 'manual:0001', label: 'Flatmate C', latest: null, typed: true },
  ];

  it('offers the question on an unclear payment, and says why', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn());
    expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeOnTheScreen();
    expect(screen.getByText("Your bank didn't show who this was paid to. Say whose payment it is to keep track of a loan.")).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
  });

  it('keeps the old words, and no question, on an older server', async () => {
    paymentPeople.mockResolvedValue({ trackable: false, person: null, answer: null });
    show(txn());
    expect(await screen.findByText("Your bank didn't show who this was paid to clearly enough to keep track of a loan.")).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Whose payment is this?' })).toBeNull();
  });

  it('picks one of the user\'s people, typed-in ones marked', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockResolvedValue(people);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    expect(await screen.findByText('Typed in by you')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Split this' })).toBeNull();
    press('Friend K');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { personKey: 'vpa:friend.k' }));
    expect(await screen.findByText('Saved.')).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(screen.queryByLabelText('Find a person')).toBeNull();
  });

  it('tells apart two people of one name in the list by their latest payment', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockResolvedValue([
      { personKey: 'manual:0001', label: 'Flatmate C', latest: '2026-12-01', typed: true },
      { personKey: 'manual:0002', label: 'Flatmate C', latest: null, typed: true },
      { personKey: 'vpa:asha', label: 'Asha Sample', latest: '2026-11-25', typed: false },
    ]);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    expect(await screen.findByRole('button', { name: 'Flatmate C, Latest payment 1 Dec 2026' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Flatmate C, typed in by you' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Asha Sample' })).toBeOnTheScreen();
    press('Flatmate C, Latest payment 1 Dec 2026');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { personKey: 'manual:0001' }));
  });

  it('searches by name', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.changeText(await screen.findByLabelText('Find a person'), ' flat ');
    await waitFor(() => expect(whose).toHaveBeenLastCalledWith('b-oct', 'flat'));
    expect(await screen.findByText('No one by that name.')).toBeOnTheScreen();
  });

  it('types in someone new, trimmed, and never saves a blank name', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    const input = await screen.findByLabelText('Their name');
    fireEvent.changeText(input, '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.changeText(input, '  Flatmate D ');
    press('Save');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Flatmate D' }));
    expect(choosePerson).toHaveBeenCalledTimes(1);
  });

  it('says who already has a typed name, offers them, and still lets a new person be saved', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockImplementation(async (_txn: string, q: string | null) => (q
      ? [
          { personKey: 'manual:0001', label: 'Flatmate C', latest: '2026-11-02', typed: true },
          { personKey: 'manual:0002', label: 'Flatmate Cee', latest: null, typed: true },
        ]
      : []));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    const input = await screen.findByLabelText('Their name');
    fireEvent.changeText(input, ' flatmate  c ');
    expect(await screen.findByText('You already have someone called Flatmate C. Is it them?')).toBeOnTheScreen();
    expect(whose).toHaveBeenLastCalledWith('b-oct', 'flatmate  c');
    expect(screen.queryByRole('button', { name: /Flatmate Cee/ })).toBeNull();

    fireEvent(input, 'submitEditing');
    expect(choosePerson).not.toHaveBeenCalled();
    press('Flatmate C, Latest payment 2 Nov 2026');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { personKey: 'manual:0001' }));
  });

  it('checks the name itself when Save is pressed before the check came back', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockImplementation(async (_txn: string, q: string | null) => (q
      ? [{ personKey: 'manual:0001', label: 'Flatmate C', latest: null, typed: true }]
      : []));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.changeText(await screen.findByLabelText('Their name'), 'Flatmate C');
    press('Save');
    expect(await screen.findByText('You already have someone called Flatmate C. Is it them?')).toBeOnTheScreen();
    expect(choosePerson).not.toHaveBeenCalled();
    // Larger text must move a button to the next line, not off the screen.
    expect(rowOf(screen.getByRole('button', { name: 'Save as someone new' }))).toHaveStyle({ flexWrap: 'wrap' });
    press('Save as someone new');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Flatmate C' }));
  });

  it('saves when the early check cannot be made', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    whose.mockImplementation(async () => { throw new Error('offline'); });
    fireEvent.changeText(await screen.findByLabelText('Their name'), 'Ravi');
    press('Save');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Ravi' }));
  });

  it('can still save a second person of a name the user already has', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockImplementation(async (_txn: string, q: string | null) => (q
      ? [
          { personKey: 'manual:0001', label: 'Asha', latest: null, typed: true },
          { personKey: 'manual:0002', label: 'ASHA', latest: null, typed: true },
        ]
      : []));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.changeText(await screen.findByLabelText('Their name'), 'Asha');
    expect(await screen.findByText('You already have 2 people called Asha. Is it one of them?')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'ASHA, Typed in by you' })).toBeOnTheScreen();
    press('Save as someone new');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Asha' }));
  });

  it('saves a name no one has with the keyboard, and shows no hint', async () => {
    paymentPeople.mockResolvedValue(unclearRow);
    whose.mockImplementation(async (_txn: string, q: string | null) => (q
      ? [{ personKey: 'manual:0001', label: 'Asha Sample', latest: null, typed: true }]
      : []));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Whose payment is this?' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Someone new' }));
    const input = await screen.findByLabelText('Their name');
    fireEvent.changeText(input, 'Asha');
    await waitFor(() => expect(whose).toHaveBeenLastCalledWith('b-oct', 'Asha'));
    expect(screen.queryByText(/You already have/)).toBeNull();
    fireEvent(input, 'submitEditing');
    await waitFor(() => expect(choosePerson).toHaveBeenCalledWith('b-oct', { newName: 'Asha' }));
  });

  it('once chosen, says whose it is, with Change and Not their payment', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' }, answer: null,
      canChoosePerson: true, personChosen: true,
    });
    show(txn());
    expect(await screen.findByText("You said this was Flatmate C's payment.")).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Lent' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Whose payment is this?' })).toBeNull();
    press('Not their payment');
    await waitFor(() => expect(clearPerson).toHaveBeenCalledWith('b-oct'));
    expect(await screen.findByText('Done. Fynora no longer says whose payment this is.')).toBeOnTheScreen();
    press('Change whose payment this is');
    expect(await screen.findByLabelText('Find a person')).toBeOnTheScreen();
  });

  it('offers no change while a loan answer is on it, and says how to', async () => {
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' },
      answer: { id: 'e1', direction: 'LENT', amount: 36000 }, canChoosePerson: true, personChosen: true,
    });
    show(txn());
    expect(await screen.findByText('Undo the answer first to change whose payment this is.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Not their payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change whose payment this is' })).toBeNull();
  });

  it("says the server's reason when it refuses a change (answered elsewhere since)", async () => {
    const msg = 'This payment has a loan answer saved for that person. Undo it first, then change whose payment this is.';
    paymentPeople.mockResolvedValue({
      trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' }, answer: null,
      canChoosePerson: true, personChosen: true,
    });
    clearPerson.mockRejectedValueOnce(Object.assign(new Error(msg), {
      isAxiosError: true, response: { status: 422, data: { message: msg, errorCode: 'TXN_021' } },
    }));
    show(txn());
    fireEvent.press(await screen.findByRole('button', { name: 'Not their payment' }));
    expect(await screen.findByText(msg)).toBeOnTheScreen();
  });

  describe('on a "Not sure" payment', () => {
    const notSure = (overrides: Partial<Transaction> = {}) =>
      txn({ counterpartyType: 'UNKNOWN', canChoosePerson: true, ...overrides });
    const chosenRow = {
      trackable: true, person: { personKey: 'manual:0001', label: 'Flatmate C' }, answer: null,
      canChoosePerson: true, personChosen: true,
    };

    it('asks whose it is when its bank details name no one', async () => {
      paymentPeople.mockResolvedValue(unclearRow);
      show(notSure());
      expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Lent' })).toBeNull();
    });

    it('never asks for its People row when its bank details name someone, or the server is older', async () => {
      show(notSure({ canChoosePerson: false }));
      expect(await screen.findByRole('button', { name: 'Split this' })).toBeOnTheScreen();
      show(notSure({ canChoosePerson: undefined }));
      await waitFor(() => expect(billShares).toHaveBeenCalledTimes(2));
      expect(paymentPeople).not.toHaveBeenCalled();
    });

    it('offers Lent once the user said whose it is', async () => {
      paymentPeople.mockResolvedValue(chosenRow);
      show(notSure());
      expect(await screen.findByRole('button', { name: 'Lent' })).toBeOnTheScreen();
    });

    it('shows nothing for "Not sure" money in the user cannot say is anyone\'s', async () => {
      show(notSure({ type: 'INCOME', canChoosePerson: false }));
      expect(screen.queryByText('With people')).toBeNull();
    });

    it('offers money in only the question until the user said whose it is', async () => {
      paymentPeople.mockResolvedValue(unclearRow);
      show(notSure({ type: 'INCOME' }));
      expect(await screen.findByRole('button', { name: 'Whose payment is this?' })).toBeOnTheScreen();
      expect(screen.getByText("Your bank didn't show who this came from. Say whose payment it is to keep track of a loan.")).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Share of a bill' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Paid back' })).toBeNull();
    });

    it('treats chosen money in as from that person', async () => {
      paymentPeople.mockResolvedValue(chosenRow);
      show(notSure({ type: 'INCOME' }));
      expect(await screen.findByRole('button', { name: 'Paid back' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Borrowed' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Share of a bill' })).toBeOnTheScreen();
    });
  });
});

describe('a loan\'s due date (People Part 13)', () => {
  const lent = { id: 'e1', personKey: 'vpa:friend.k', txnId: 'b-oct', direction: 'LENT' as const, amount: 500 };
  const friend = { personKey: 'vpa:friend.k', label: 'Friend K' };
  const setEntryDueDate = peopleApi.setEntryDueDate as jest.Mock;
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'android';
    setEntryDueDate.mockReset().mockResolvedValue({ ...lent, dueDate: '2030-01-10' });
  });
  afterEach(() => { Platform.OS = originalOS; });

  it('an open loan shows its due date and changes it here, without a second sheet', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: friend, answer: { ...lent, dueDate: '2020-03-04' }, answerOpen: true });
    show(txn());
    expect(await screen.findByText('Was due 4 Mar')).toHaveStyle({ color: light.warningInk });
    fireEvent.press(screen.getByLabelText('Due date for this loan'));
    expect(await screen.findByText('When will they pay you back?')).toBeTruthy();
    (DateTimePickerAndroid.open as jest.Mock).mockImplementation(({ onChange }) => onChange?.({ type: 'set' }, new Date(2030, 0, 10)));
    fireEvent.press(screen.getByLabelText(/^Due date: /));
    fireEvent.press(screen.getByTestId('due-save'));
    await waitFor(() => expect(setEntryDueDate).toHaveBeenCalledWith('e1', '2030-01-10'));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('a closed loan, or an older server, shows no due date and offers none', async () => {
    paymentPeople.mockResolvedValue({ trackable: true, person: friend, answer: { ...lent, dueDate: '2020-03-04' }, answerOpen: false });
    show(txn());
    expect(await screen.findByText('Marked as lent · ₹500')).toBeTruthy();
    expect(screen.queryByText('Was due 4 Mar')).toBeNull();
    expect(screen.queryByLabelText('Due date for this loan')).toBeNull();
  });
});

describe('PeopleTransactionSection: events (people spec Part 16)', () => {
  it('billShowsEventChooser, whose trip opens through the host', async () => {
    const { onOpenEvent } = show(txn());
    fireEvent.press(await screen.findByTestId('event-chooser'));
    expect(onOpenEvent).toHaveBeenCalledWith('goa');
  });

  it('aCreditShowsNoEventChooser', async () => {
    show(txn({ type: 'INCOME' }));
    await waitFor(() => expect(paymentPeople).toHaveBeenCalled());
    expect(screen.queryByTestId('event-chooser')).toBeNull();
  });

  it('aTransferShowsNoEventChooser', async () => {
    show(txn({ reconciliationStatus: 'TRANSFER' }));
    expect(screen.queryByTestId('event-chooser')).toBeNull();
  });
});

describe('I got cash for this', () => {
  const row = (over = {}) => ({ trackable: true, person: { personKey: 'vpa:friend.k', label: 'Friend K' }, answer: null, ...over }) as never;

  it('files only this payment as an ATM withdrawal, saves no loan, and can be undone here', async () => {
    const { onChanged } = show(txn());
    await screen.findByRole('button', { name: 'I got cash for this' });
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeTruthy();
    press('I got cash for this');
    expect(await screen.findByText('You got cash for this')).toBeTruthy();
    expect(updateCategory).toHaveBeenCalledWith('b-oct', 'Cash Withdrawal', 'ONLY_THIS');
    expect(screen.getByText('Saved as Cash Withdrawal. What you owe each other is unchanged.')).toBeTruthy();
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ categoryName: 'Cash Withdrawal' }));
    expect(addEntry).not.toHaveBeenCalled();
    for (const gone of ['I got cash for this', 'Lent', 'Split this']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo got cash for this' })).toBeEnabled());
    press('Undo got cash for this');
    await screen.findByRole('button', { name: 'I got cash for this' });
    expect(undoCategory).toHaveBeenCalledWith('b-oct');
    expect(onChanged).toHaveBeenLastCalledWith(expect.objectContaining({ categoryName: 'Rent' }));
    expect(screen.queryByRole('button', { name: 'Lent' })).toBeTruthy();
    expect(screen.queryByText('You got cash for this')).toBeNull();
  });

  it('is offered beside "Paid them back" to someone the user owes', async () => {
    paymentPeople.mockResolvedValue(row({ owedToUser: -500 }));
    show(txn());
    await screen.findByRole('button', { name: 'Paid them back' });
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeTruthy();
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
      screen.unmount();
    }
    show(txn({ counterpartyType: 'BUSINESS' }));
    await screen.findByRole('button', { name: 'Split this' });
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeNull();
  });

  it('keeps the choice and says why when it was not saved', async () => {
    updateCategory.mockRejectedValueOnce(refused('That could not be saved.'));
    show(txn());
    await screen.findByRole('button', { name: 'I got cash for this' });
    press('I got cash for this');
    expect(await screen.findByText('That could not be saved.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I got cash for this' })).toBeTruthy();
    expect(screen.queryByText('You got cash for this')).toBeNull();
  });
});
