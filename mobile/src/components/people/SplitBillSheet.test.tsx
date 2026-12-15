import { Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type BillSplit, type SplitPart } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import type { Transaction } from '../../types';
import { SplitBillSheet } from './SplitBillSheet';
import { rowOf } from '../../test/rowOf';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: {
    billSplit: jest.fn(), saveBillSplit: jest.fn(), undoBillSplit: jest.fn(), splitCandidates: jest.fn(),
    partCredits: jest.fn(), payPart: jest.fn(), unpayPart: jest.fn(), letPartGo: jest.fn(), undoLetPartGo: jest.fn(),
    payers: jest.fn(),
  },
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
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const billSplit = peopleApi.billSplit as jest.Mock;
const saveBillSplit = peopleApi.saveBillSplit as jest.Mock;
const undoBillSplit = peopleApi.undoBillSplit as jest.Mock;
const splitCandidates = peopleApi.splitCandidates as jest.Mock;
const partCredits = peopleApi.partCredits as jest.Mock;
const payPart = peopleApi.payPart as jest.Mock;
const unpayPart = peopleApi.unpayPart as jest.Mock;
const letPartGo = peopleApi.letPartGo as jest.Mock;
const payers = peopleApi.payers as jest.Mock;
const refreshed = invalidateFinancialData as jest.Mock;

const bill = {
  id: 'b-1', accountId: 'a', categoryId: 'cat', categoryName: 'Food', date: '2026-11-20', description: 'SAMPLE CAFE',
  merchant: 'sample cafe', paymentMethod: 'UPI', amount: 1000, type: 'EXPENSE', tags: [], notes: null,
  reconciliationStatus: 'OK', recurring: false, needsCategoryReview: false, pendingBankCorrection: false,
  categoryManuallySet: false, counterpartyType: 'BUSINESS', international: false, foreignCurrency: null, foreignAmount: null,
} as Transaction;

function notSplit(overrides: Partial<BillSplit> = {}): BillSplit {
  return {
    billId: 'b-1', billAmount: 1000, available: 1000, mode: null, userParts: null, yourShare: 1000, parts: [],
    canSplit: true, cannotSplitReason: null, ...overrides,
  };
}
const part = (overrides: Partial<SplitPart> = {}): SplitPart => ({
  partId: 'p-a', personKey: 'vpa:friend.a', label: 'Friend A', amount: 400, parts: null, counted: 400, paid: 0, left: 400,
  letGo: false, payments: [], cashOnPersonPage: 0, letGoOnPersonPage: 0, ...overrides,
});
const splitWith = (parts: SplitPart[], overrides: Partial<BillSplit> = {}): BillSplit =>
  notSplit({ mode: 'AMOUNT', userParts: 1, parts, yourShare: 1000 - parts.reduce((a, p) => a + p.counted, 0), ...overrides });

function show() {
  const handlers = { onClose: jest.fn(), onLinkIt: jest.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <SplitBillSheet transaction={bill} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const refused = (message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status: 422, data: { message, errorCode: 'TXN_024' } },
});
const row = (label: string) => screen.getByTestId(`split-row-${label}`);
const findRow = (label: string) => screen.findByTestId(`split-row-${label}`);

async function addSomeone(label: string) {
  fireEvent.press(await screen.findByRole('button', { name: 'Add someone' }));
  fireEvent.press(await screen.findByRole('button', { name: new RegExp(label) }));
}

beforeEach(() => {
  billSplit.mockReset().mockResolvedValue(notSplit());
  saveBillSplit.mockReset();
  undoBillSplit.mockReset().mockResolvedValue(undefined);
  splitCandidates.mockReset().mockResolvedValue([
    { personKey: 'vpa:friend.a', label: 'Friend A', latest: '2026-11-01', typed: false },
    { personKey: 'vpa:friend.b', label: 'Friend B', latest: '2026-10-01', typed: false },
  ]);
  partCredits.mockReset().mockResolvedValue([]);
  payPart.mockReset();
  unpayPart.mockReset();
  letPartGo.mockReset();
  payers.mockReset().mockResolvedValue([
    { personKey: 'name:qzx tech', label: 'Qzx Tech', latest: '2026-11-28' },
    { personKey: 'vpa:friend.a', label: 'Friend A', latest: '2026-11-01' },
  ]);
  refreshed.mockReset();
});

describe('SplitBillSheet, office reimbursements (Part 12)', () => {
  const employer = (overrides: Partial<SplitPart> = {}) =>
    part({ partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech', amount: 1000, parts: 1, counted: 1000, left: 1000, ...overrides });
  const reimbursable = (p: SplitPart = employer(), overrides: Partial<BillSplit> = {}) =>
    notSplit({ mode: 'PARTS', userParts: 0, parts: [p], yourShare: 0, reimburse: true, repeats: false, ...overrides });
  const credit = { creditId: 'c-s', label: 'Qzx Tech', date: '2026-11-28', remaining: 80000, samePerson: true, suggested: false };

  it('offers Reimbursable only when the server knows it', async () => {
    show();
    await screen.findByRole('tab', { name: 'Equally' });
    expect(screen.queryByRole('tab', { name: 'Reimbursable' })).toBeNull();
  });

  it('marks the whole bill reimbursable, paid back by someone who sent money before', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false, repeats: false }));
    saveBillSplit.mockResolvedValue(reimbursable());
    show();
    fireEvent.press(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(screen.getByText('Who pays you back?')).toBeOnTheScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Qzx Tech, last sent 28 Nov' }));
    press('Save');

    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'PARTS', userParts: 0, parts: [{ personKey: 'name:qzx tech', parts: 1 }], reimburse: true, repeat: false,
    }));
  });

  it('says when who sent money before could not be loaded, and still lets a name be typed', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    payers.mockRejectedValue(new Error('offline'));
    show();
    fireEvent.press(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(await screen.findByText("We couldn't load who has paid you before. Type a name instead.")).toBeOnTheScreen();
    expect(screen.getByText('Someone else')).toBeOnTheScreen();
  });

  it('marks part of it reimbursable, by an office typed in by name', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    saveBillSplit.mockResolvedValue(reimbursable());
    show();
    fireEvent.press(await screen.findByRole('tab', { name: 'Reimbursable' }));
    press('Someone else');
    fireEvent.changeText(screen.getByLabelText('Who pays you back'), 'Qzx Office');
    press('Use this name');
    fireEvent.press(screen.getByRole('radio', { name: 'Part of it' }));
    fireEvent.changeText(screen.getByLabelText('Amount reimbursed'), '600');
    expect(screen.getByText('Your share ₹400')).toBeOnTheScreen();
    press('Save');

    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'AMOUNT', parts: [{ newName: 'Qzx Office', amount: 600 }], reimburse: true,
    }));
  });

  it('keeps Save off until someone pays it back, and while the amount is more than the bill', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    show();
    fireEvent.press(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.press(await screen.findByRole('button', { name: 'Qzx Tech, last sent 28 Nov' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    fireEvent.press(screen.getByRole('radio', { name: 'Part of it' }));
    fireEvent.changeText(screen.getByLabelText('Amount reimbursed'), '1200');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('₹200 over')).toBeOnTheScreen();
  });

  it('sends a split with friends as not reimbursable, to a server that knows the difference', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL', reimburse: false }));
    show();
    await addSomeone('Friend A');
    press('Save');
    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'EQUAL', userParts: 1, parts: [{ personKey: 'vpa:friend.a' }], reimburse: false,
    }));
  });

  it('opens a reimbursable bill filled in and waiting, with no one to add and no old link', async () => {
    billSplit.mockResolvedValue(reimbursable());
    show();
    expect(await screen.findByRole('tab', { name: 'Reimbursable', selected: true })).toBeOnTheScreen();
    expect(within(row('Qzx Tech')).getByText('waiting')).toBeOnTheScreen();
    expect(screen.getByRole('radio', { name: 'The whole bill', checked: true })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add someone' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Link it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeOnTheScreen();
  });

  it('asks before Not reimbursed, saying where the money goes, and can undo it', async () => {
    billSplit.mockResolvedValue(reimbursable());
    letPartGo.mockResolvedValue(reimbursable(employer({ letGo: true, counted: 0, left: 0 })));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Not reimbursed' }));
    expect(screen.getByText('₹1,000 goes back into your spending, in this bill\'s own category.')).toBeOnTheScreen();
    expect(letPartGo).not.toHaveBeenCalled();
    press('Yes, not reimbursed');

    await waitFor(() => expect(letPartGo).toHaveBeenCalledWith('p-e'));
    expect(await within(row('Qzx Tech')).findByText('not reimbursed')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo not reimbursed' })).toBeOnTheScreen();
  });

  it('marks it paid back with money that came in', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([credit]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 1000, left: 0 })));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Mark paid' }));
    expect(await screen.findByText('Which money paid this back?')).toBeOnTheScreen();
    fireEvent.press(await screen.findByRole('button', { name: /Qzx Tech · 28 Nov/ }));

    await waitFor(() => expect(payPart).toHaveBeenCalledWith('p-e', { creditId: 'c-s' }));
    expect(await within(row('Qzx Tech')).findByText('reimbursed ✓')).toBeOnTheScreen();
  });

  it('takes only the amount typed from a larger credit, as from a salary', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([credit]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 600, left: 400 })));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Mark paid' }));
    const amount = await screen.findByLabelText('Amount paid back');
    expect(amount.props.value).toBe('1000');
    fireEvent.changeText(amount, '600');
    fireEvent.press(await screen.findByRole('button', { name: /Qzx Tech · 28 Nov/ }));

    await waitFor(() => expect(payPart).toHaveBeenCalledWith('p-e', { creditId: 'c-s', amount: 600 }));
  });

  it('offers what is still left, not the amount typed last time, when marking paid again', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([credit]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 600, left: 400 })));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Mark paid' }));
    fireEvent.changeText(await screen.findByLabelText('Amount paid back'), '600');
    fireEvent.press(await screen.findByRole('button', { name: /Qzx Tech · 28 Nov/ }));
    await waitFor(() => expect(payPart).toHaveBeenCalled());
    fireEvent.press(await screen.findByRole('button', { name: 'Mark paid' }));

    expect((await screen.findByLabelText('Amount paid back')).props.value).toBe('400');
  });

  it('pays nothing while the amount paid back is not a number above zero', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([credit]);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Mark paid' }));
    fireEvent.changeText(await screen.findByLabelText('Amount paid back'), '');
    expect(await screen.findByRole('button', { name: /Qzx Tech · 28 Nov/ })).toBeDisabled();
  });
});

describe('SplitBillSheet', () => {
  it('divides equally as the server does, the odd paisa staying with the user', async () => {
    show();
    await addSomeone('Friend A');
    await addSomeone('Friend B');
    expect(within(row('Friend A')).getByText('₹333.33')).toBeOnTheScreen();
    expect(within(row('Friend B')).getByText('₹333.33')).toBeOnTheScreen();
    expect(within(row('You')).getByText('₹333.34')).toBeOnTheScreen();
    expect(screen.getByText('Total ₹1,000 ✓')).toBeOnTheScreen();
  });

  it('saves equally with each person by key', async () => {
    saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL' }));
    show();
    await addSomeone('Friend A');
    press('Save');
    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', { mode: 'EQUAL', userParts: 1, parts: [{ personKey: 'vpa:friend.a' }] }));
    await waitFor(() => expect(refreshed).toHaveBeenCalled());
  });

  it('divides by parts, the user\'s own parts counting too', async () => {
    show();
    await addSomeone('Friend A');
    fireEvent.press(screen.getByRole('tab', { name: 'By parts' }));
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'More parts for Friend A' }));
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'More parts for Friend A' }));
    expect(within(row('Friend A')).getByText('₹750')).toBeOnTheScreen();
    expect(within(row('You')).getByText('₹250')).toBeOnTheScreen();
  });

  it('keeps Save off while the parts come to more than the bill', async () => {
    billSplit.mockResolvedValue(splitWith([part({ amount: 600, counted: 600, left: 600 })]));
    show();
    await findRow('Friend A');
    fireEvent.changeText(screen.getByLabelText('Amount for Friend A'), '1200');
    expect(screen.getByText('₹200 over')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('opens a split bill filled in, each part saying where it stands in a full sentence', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 400, left: 0, payments: [{ paymentId: 'pay-1', creditId: 'c-1', date: '2026-11-21', amount: 400 }] }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, paid: 100, left: 200 }),
      part({ partId: 'p-c', personKey: 'name:friend c', label: 'Friend C', amount: 100, counted: 100, left: 100 }),
    ]));
    show();
    await findRow('Friend A');
    expect(within(row('Friend A')).getByText('paid ✓')).toBeOnTheScreen();
    expect(within(row('Friend B')).getByText('₹200 left')).toBeOnTheScreen();
    expect(within(row('Friend C')).getByText('waiting')).toBeOnTheScreen();
    expect(screen.getByLabelText('Friend A has paid their part.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Friend B has ₹200 left to pay.')).toBeOnTheScreen();
    expect(screen.getByLabelText("Friend C hasn't paid yet.")).toBeOnTheScreen();
    expect(screen.getByRole('tab', { name: 'By amount', selected: true })).toBeOnTheScreen();
    expect(within(row('You')).getByText('₹200')).toBeOnTheScreen();
  });

  it('sends a kept part by its id, so its payments stay', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    saveBillSplit.mockResolvedValue(splitWith([part({ amount: 450, counted: 450, left: 450 })]));
    show();
    await findRow('Friend A');
    fireEvent.changeText(screen.getByLabelText('Amount for Friend A'), '450');
    press('Save');
    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', { mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 450 }] }));
  });

  it('shows the server\'s refusal', async () => {
    billSplit.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    saveBillSplit.mockRejectedValue(refused('Friend A has already paid ₹400, so their part can\'t be less than that.'));
    show();
    await findRow('Friend A');
    fireEvent.changeText(screen.getByLabelText('Amount for Friend A'), '300');
    press('Save');
    expect(await screen.findByText(/Friend A has already paid ₹400/)).toBeOnTheScreen();
  });

  it('marks a part paid with money that came in', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    partCredits.mockResolvedValue([{ creditId: 'c-9', label: 'Friend A', date: '2026-11-22', remaining: 400, samePerson: true }]);
    payPart.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    show();
    await findRow('Friend A');
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'Mark paid' }));
    fireEvent.press(await screen.findByRole('button', { name: /Friend A · 22 Nov · ₹400/ }));
    await waitFor(() => expect(payPart).toHaveBeenCalledWith('p-a', { creditId: 'c-9' }));
    expect(await screen.findByText('paid ✓')).toBeOnTheScreen();
  });

  it('tags the money Fynora suggests for the part (Part 7b)', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    partCredits.mockResolvedValue([
      { creditId: 'c-9', label: 'Friend A', date: '2026-11-22', remaining: 400, samePerson: true, suggested: true },
      { creditId: 'c-8', label: 'Friend C', date: '2026-11-23', remaining: 400, samePerson: false, suggested: false },
    ]);
    show();
    await findRow('Friend A');
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'Mark paid' }));
    expect(await screen.findByRole('button', { name: 'Friend A · 22 Nov · ₹400, suggested' })).toBeOnTheScreen();
    expect(screen.getByText('Suggested')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Friend C · 23 Nov · ₹400' })).toBeOnTheScreen();
  });

  it('shows money answered paid back on the person page (Part 7b)', async () => {
    billSplit.mockResolvedValue(splitWith([part({ paid: 400, left: 0, paidBackOnPersonPage: 400 })]));
    show();
    await findRow('Friend A');
    expect(within(row('Friend A')).getByText('₹400 paid back, marked on their page')).toBeOnTheScreen();
  });

  it('marks a part paid in cash, what is left filled in', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    payPart.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    show();
    await findRow('Friend A');
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'Mark paid' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    expect(screen.getByLabelText('Cash from Friend A').props.value).toBe('400');
    // Larger text must move a button to the next line, not off the screen.
    expect(rowOf(screen.getByRole('button', { name: 'Save cash' }))).toHaveStyle({ flexWrap: 'wrap' });
    press('Save cash');
    await waitFor(() => expect(payPart).toHaveBeenCalledWith('p-a', { creditId: null, amount: 400 }));
  });

  it('lets a part go, and takes a payment off', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 100, left: 300, payments: [{ paymentId: 'pay-1', creditId: null, date: '2026-11-21', amount: 100 }] }),
    ]));
    letPartGo.mockResolvedValue(splitWith([part({ letGo: true, counted: 100, paid: 100, left: 0 })]));
    unpayPart.mockResolvedValue(splitWith([part()]));
    show();
    await findRow('Friend A');
    press('Undo ₹100 in cash');
    await waitFor(() => expect(unpayPart).toHaveBeenCalledWith('pay-1'));
    await waitFor(() => expect(within(row('Friend A')).getByText('waiting')).toBeOnTheScreen());
    fireEvent.press(within(row('Friend A')).getByRole('button', { name: 'Let go' }));
    await waitFor(() => expect(letPartGo).toHaveBeenCalledWith('p-a'));
    expect(await screen.findByText('let go')).toBeOnTheScreen();
  });

  it('shows cash and let go marked on the person page, with no Undo here', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 150, left: 250, cashOnPersonPage: 150 }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, paid: 0, left: 0, letGoOnPersonPage: 300 }),
    ]));
    show();
    await findRow('Friend A');
    expect(within(row('Friend A')).getByText('₹250 left')).toBeOnTheScreen();
    expect(within(row('Friend A')).getByText('₹150 in cash, marked on their page')).toBeOnTheScreen();
    expect(within(row('Friend A')).getByRole('button', { name: 'Mark paid' })).toBeOnTheScreen();
    expect(within(row('Friend B')).getByText('let go')).toBeOnTheScreen();
    expect(screen.getByLabelText("You let Friend B's part go.")).toBeOnTheScreen();
    expect(within(row('Friend B')).getByText('₹300 let go on their page')).toBeOnTheScreen();
    expect(within(row('Friend B')).queryByRole('button', { name: /Undo/ })).not.toBeOnTheScreen();
  });

  it('asks before undoing the split, then undoes it', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    const { onClose } = show();
    fireEvent.press(await screen.findByRole('button', { name: 'Undo split' }));
    expect(undoBillSplit).not.toHaveBeenCalled();
    press('Yes, undo it');
    await waitFor(() => expect(undoBillSplit).toHaveBeenCalledWith('b-1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('offers the old link for money already received', async () => {
    const { onLinkIt } = show();
    fireEvent.press(await screen.findByRole('button', { name: 'Link it' }));
    expect(onLinkIt).toHaveBeenCalled();
  });

  it('says why a bill can\'t be split', async () => {
    billSplit.mockResolvedValue(notSplit({ canSplit: false, cannotSplitReason: 'This is already marked as lent.' }));
    show();
    expect(await screen.findByText('This is already marked as lent.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  describe('Repeat every month (Part 7c)', () => {
    const repeatSwitch = () => screen.getByLabelText('Repeat every month');

    it('is not offered by an older server, and nothing about it is sent', async () => {
      saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL' }));
      show();
      await addSomeone('Friend A');
      expect(screen.queryByLabelText('Repeat every month')).toBeNull();
      press('Save');
      await waitFor(() => expect(saveBillSplit).toHaveBeenCalled());
      expect(saveBillSplit.mock.calls[0][1]).not.toHaveProperty('repeat');
    });

    it('sends repeat when switched on, and says what it does', async () => {
      billSplit.mockResolvedValue(notSplit({ repeats: false }));
      saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL', repeats: true }));
      show();
      await addSomeone('Friend A');
      fireEvent(repeatSwitch(), 'valueChange', true);
      expect(screen.getByText('Later bills to the same payee, in the same category, are split this way too.')).toBeOnTheScreen();
      press('Save');
      await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1',
        { mode: 'EQUAL', userParts: 1, parts: [{ personKey: 'vpa:friend.a' }], repeat: true }));
      await waitFor(() => expect(repeatSwitch().props.value).toBe(true));
    });

    it('opens on for a repeating split, and switching it off says the splits made stay', async () => {
      billSplit.mockResolvedValue(splitWith([part()], { repeats: true }));
      saveBillSplit.mockResolvedValue(splitWith([part()], { repeats: false }));
      show();
      await findRow('Friend A');
      expect(repeatSwitch().props.value).toBe(true);
      fireEvent(repeatSwitch(), 'valueChange', false);
      expect(screen.getByText('Save to stop repeating. Bills already split stay split.')).toBeOnTheScreen();
      press('Save');
      await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1',
        { mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 400 }], repeat: false }));
    });

    it('says undoing a repeating split leaves other months split', async () => {
      billSplit.mockResolvedValue(splitWith([part()], { repeats: true }));
      show();
      await findRow('Friend A');
      press('Undo split');
      expect(screen.getByText(/Other months keep their splits, and later bills still repeat\./)).toBeOnTheScreen();
    });
  });
});

describe('one due date for the split (People Part 13)', () => {
  const originalOS = Platform.OS;
  const pick = (date: Date) => (DateTimePickerAndroid.open as jest.Mock).mockImplementation(({ onChange }) => {
    onChange?.({ type: 'set' }, date);
  });
  beforeEach(() => {
    Platform.OS = 'android';
    (DateTimePickerAndroid.open as jest.Mock).mockReset();
  });
  afterEach(() => { Platform.OS = originalOS; });

  it('is sent for every part only once it is changed', async () => {
    billSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-01-05' })]));
    saveBillSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-02-01' })]));
    show();
    pick(new Date(2030, 1, 1));
    fireEvent.press(await screen.findByLabelText(/^Due by \(optional\): .*Change$/));
    press('Save');
    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 400 }], dueDate: '2030-02-01', setDueDate: true,
    }));
  });

  it('parts with their own dates say so; clearing the field clears every one', async () => {
    billSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-01-05' }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, left: 300, dueDate: null })]));
    saveBillSplit.mockResolvedValue(splitWith([part()]));
    show();
    expect(await screen.findByText('Each person has their own date. Pick one to set it for everyone.')).toBeOnTheScreen();
    pick(new Date(2030, 2, 3));
    fireEvent.press(screen.getByLabelText('Due by (optional): not set. Choose a date'));
    fireEvent.press(screen.getByLabelText('Clear Due by (optional)'));
    press('Save');
    await waitFor(() => expect(saveBillSplit).toHaveBeenCalledWith('b-1', expect.objectContaining({ dueDate: null, setDueDate: true })));
  });

  it('a reimbursable bill has no due date', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: true, mode: 'PARTS', userParts: 0,
      parts: [part({ partId: 'p-o', personKey: 'typed:office', label: 'Office', parts: 1, amount: 1000, counted: 1000, left: 1000 })] }));
    show();
    await waitFor(() => expect(billSplit).toHaveBeenCalled());
    await screen.findByRole('tab', { name: 'Reimbursable' });
    expect(screen.queryByLabelText(/^Due by/)).toBeNull();
  });
});

describe('SplitBillSheet: events (people spec Part 16)', () => {
  it('splitScreenShowsEventChooser, as text: a trip does not open from inside the sheet', async () => {
    show();
    expect(await screen.findByTestId('event-chooser')).toBeOnTheScreen();
    expect(screen.getByText('text only')).toBeOnTheScreen();
  });
});
