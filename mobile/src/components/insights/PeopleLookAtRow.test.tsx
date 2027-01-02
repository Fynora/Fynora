import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { inflowApi, payeeJoinsApi, peopleApi, transactionsApi, type PeopleSuggestion } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { expectHaptics } from '../../test/haptics';
import { PeopleLookAtRow } from './PeopleLookAtRow';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { addEntry: jest.fn(), settle: jest.fn(), payCash: jest.fn(), addSplitRule: jest.fn(), payPart: jest.fn() },
  payeeJoinsApi: { join: jest.fn() },
  inflowApi: { setChoice: jest.fn() },
  transactionsApi: { updateCategory: jest.fn() },
}));
jest.mock('../../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));

const addEntry = peopleApi.addEntry as jest.Mock;
const settle = peopleApi.settle as jest.Mock;
const payCash = peopleApi.payCash as jest.Mock;
const addSplitRule = peopleApi.addSplitRule as jest.Mock;
const setChoice = inflowApi.setChoice as jest.Mock;
const updateCategory = transactionsApi.updateCategory as jest.Mock;
const refreshed = invalidateFinancialData as jest.Mock;
const payPart = peopleApi.payPart as jest.Mock;
const join = payeeJoinsApi.join as jest.Mock;

function suggestion(overrides: Partial<PeopleSuggestion> = {}): PeopleSuggestion {
  return {
    kind: 'SHARE_CHECK', ackKey: 't-1', txnId: 't-1', relatedTxnId: null, personKey: 'vpa:flatmate.a',
    label: 'Flatmate A', amount: 9000, date: '2026-10-04', category: 'Rent', bills: [], owed: null,
    ...overrides,
  };
}

function show(item: PeopleSuggestion, paidBackKindId: string | null = 'k-paid-back') {
  const handlers = { onAck: jest.fn(), onPickBill: jest.fn(), onAsk: jest.fn(), onOpenPayment: jest.fn(), onAnswered: jest.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PeopleLookAtRow item={item} today="2026-12-05" paidBackKindId={paidBackKindId} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

// How the server refuses an answer it cannot keep: an answered error with its own sentence.
const refused = (message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status: 422, data: { message, errorCode: 'TXN_007' } },
});

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  for (const m of [addEntry, settle, addSplitRule, setChoice, updateCategory, payPart, join]) m.mockReset().mockResolvedValue({});
  refreshed.mockReset();
});

describe('PeopleLookAtRow: a share of a bill', () => {
  it('says where the money came from and how it was filed, and opens the bill picker', () => {
    const item = suggestion();
    const { onPickBill, onAck } = show(item);
    expect(screen.getByText('₹9,000 from Flatmate A on 4 Oct. You filed it under Rent.')).toBeTruthy();
    expect(screen.getByText('Is it their share of a bill you paid?')).toBeTruthy();
    press('Yes, link it to a bill');
    expect(onPickBill).toHaveBeenCalledWith(item);
    press('Leave as it is: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('leaves out the category sentence when the credit has none', () => {
    show(suggestion({ category: null }));
    expect(screen.getByText('₹9,000 from Flatmate A on 4 Oct.')).toBeTruthy();
  });

  it('"No, it\'s not a share" asks what it was instead, and "They owed you" records the whole credit as paid back', async () => {
    show(suggestion());
    press("No, it's not a share");
    expect(screen.getByText('What was it, then?')).toBeTruthy();
    press('They owed you');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'PAID_BACK', undefined, undefined, true));
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expectHaptics({ success: 1 });
  });

  it('"Borrowed" after "No, it\'s not a share" records the credit as borrowed', async () => {
    show(suggestion());
    press("No, it's not a share");
    press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'BORROWED', undefined, undefined, true));
  });

  it('"No, it\'s not a share" from an unclear sender offers only Something else', () => {
    show(suggestion({ trackable: false }));
    press("No, it's not a share");
    expect(screen.queryByRole('button', { name: 'They owed you' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Something else: Flatmate A' })).toBeTruthy();
  });

  it('an older server\'s suggestion without trackable still offers both', () => {
    show(suggestion({ trackable: undefined }));
    press("No, it's not a share");
    expect(screen.getByRole('button', { name: 'They owed you' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Borrowed' })).toBeTruthy();
  });
});

describe('PeopleLookAtRow: the rest of a credit', () => {
  it('answers only the part left over, never the whole credit', async () => {
    show(suggestion({ kind: 'LEFTOVER_CHECK', amount: 500 }));
    expect(screen.getByText("₹500 of Flatmate A's payment on 4 Oct is left after the bills it paid toward.")).toBeTruthy();
    expect(screen.getByText('What was the rest?')).toBeTruthy();
    press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'BORROWED', 500, undefined, true));
  });
});

describe('PeopleLookAtRow: lent?', () => {
  const lent = suggestion({ kind: 'LENT_CHECK', personKey: 'vpa:friend.k', label: 'Friend K', amount: 2000, date: '2026-09-03', category: null });

  it('asks what a payment with nothing back was, and records "Lent"', async () => {
    show(lent);
    expect(screen.getByText('₹2,000 to Friend K on 3 Sep. Nothing back yet.')).toBeTruthy();
    expect(screen.getByText('What was it?')).toBeTruthy();
    press('Lent to Friend K');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'LENT', undefined, undefined, true));
  });

  it('"Paid for something" opens the payment and is not asked again', () => {
    const { onOpenPayment, onAck } = show(lent);
    press('Paid for something');
    expect(onOpenPayment).toHaveBeenCalledWith(lent);
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Gift" files this payment under Gifts & Donations, and teaches nothing about the person\'s other payments', async () => {
    const { onAck } = show(lent);
    press('Gift');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Gifts & Donations', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
  });

  it('"I got cash for this" files this one payment as an ATM withdrawal, and saves no loan answer', async () => {
    const { onAck } = show(lent);
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeTruthy();
    press('I got cash for this');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Cash Withdrawal', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: paying back?', () => {
  it('names what they owe, and records the credit as paid back', async () => {
    show(suggestion({ kind: 'PAYBACK_CHECK', label: 'Friend K', amount: 1500, date: '2026-09-20', owed: 2000 }));
    expect(screen.getByText('₹1,500 from Friend K on 20 Sep.')).toBeTruthy();
    expect(screen.getByText('Paying back what you lent? Friend K owes you ₹2,000.')).toBeTruthy();
    press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'PAID_BACK', undefined, undefined, true));
    expect(addEntry).toHaveBeenCalledTimes(1);
  });

  it('saves the earlier payment as lent and this one as paid back in one request (spec Part 6)', async () => {
    addEntry.mockResolvedValue({ lentEntryId: 'e-0' });
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    expect(screen.getByText('Paying back what you lent?')).toBeTruthy();
    press('Yes, paid back');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(addEntry.mock.calls).toEqual([['t-1', 'PAID_BACK', undefined, 't-0', true]]);
  });

  it('on an older server that ignored the earlier payment, still answers it lent', async () => {
    addEntry.mockResolvedValue({});
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    press('Yes, paid back');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(addEntry.mock.calls).toEqual([['t-1', 'PAID_BACK', undefined, 't-0', true], ['t-0', 'LENT', undefined, undefined, true]]);
  });

  it('a refusal from the server shows its sentence and reloads the questions, so a stale one cannot stay a dead end', async () => {
    addEntry.mockRejectedValue(refused('This was answered another way since the question was asked. Nothing was changed.'));
    show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    press('Yes, paid back');
    expect(await screen.findByText('This was answered another way since the question was asked. Nothing was changed.')).toBeTruthy();
    expect(refreshed).toHaveBeenCalledTimes(1);
  });

  it('a network failure does not reload the questions', async () => {
    addEntry.mockRejectedValue(new Error('Network Error'));
    show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    press('Yes, paid back');
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeTruthy();
    expect(refreshed).not.toHaveBeenCalled();
  });

  it('when the one request is refused, nothing else is sent', async () => {
    addEntry.mockRejectedValue(new Error('refused'));
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledTimes(1));
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges', () => {
    const { onAck } = show(suggestion({ kind: 'PAYBACK_CHECK', owed: 2000 }));
    press('Something else: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: settle it', () => {
  const open = suggestion({ kind: 'SETTLE', txnId: null, ackKey: 'vpa:friend.k|e1', personKey: 'vpa:friend.k', label: 'Friend K', amount: 500, owed: 500, date: '2026-10-06' });

  it('cash with no answer from the server: says it may be saved, and reads what is owed again', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    show(open);
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.press(await screen.findByRole('button', { name: 'All ₹500' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeTruthy();
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('says how much and for how long, and settles in cash or lets it go', async () => {
    show(open);
    expect(screen.getByText('Friend K owes you ₹500, 60 days.')).toBeTruthy();
    press('Paid in cash');
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '200');
    press('Save');
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 200, 500));
    await screen.findByRole('button', { name: 'Let it go' });
    press('Let it go');
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'LET_GO'));
  });

  it('"Ask" hands over to the screen, and "Keep waiting" acknowledges', () => {
    const { onAsk, onAck } = show(open);
    press('Ask Friend K');
    expect(onAsk).toHaveBeenCalledWith(open);
    press('Keep waiting: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: paying back what you borrowed?', () => {
  const repay = suggestion({ kind: 'REPAY_CHECK', label: 'Friend K', personKey: 'vpa:friend.k', amount: 500, date: '2026-10-03', owed: 800, category: null });

  it('names what the user owes, and records the payment as paid back to them', async () => {
    show(repay);
    expect(screen.getByText('₹500 to Friend K on 3 Oct.')).toBeTruthy();
    expect(screen.getByText('Paying back what you borrowed? You owe Friend K ₹800.')).toBeTruthy();
    press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'REPAID', undefined, undefined, true));
  });

  it('"I got cash for this" files this one payment as an ATM withdrawal, and saves no loan answer', async () => {
    const { onAck } = show(repay);
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeTruthy();
    press('I got cash for this');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Cash Withdrawal', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges', () => {
    const { onAck } = show(repay);
    press('Something else: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: settle after a due date (People Part 13)', () => {
  it('says the due date that passed in place of the days', () => {
    show(suggestion({ kind: 'SETTLE', txnId: null, ackKey: 'vpa:friend.k|e1|due:2026-12-01', personKey: 'vpa:friend.k',
      label: 'Friend K', amount: 500, owed: 500, date: '2026-11-20', dueDate: '2026-12-01' }));
    expect(screen.getByText('Friend K owes you ₹500, was due 1 Dec.')).toBeTruthy();
  });

  it('and for what the user owes', () => {
    show(suggestion({ kind: 'SETTLE_OWED', txnId: null, ackKey: 'vpa:friend.k|e1|due:2026-12-01', personKey: 'vpa:friend.k',
      label: 'Friend K', amount: 500, owed: 500, date: '2026-11-20', dueDate: '2026-12-01' }));
    expect(screen.getByText('You owe Friend K ₹500, was due 1 Dec.')).toBeTruthy();
  });
});

describe('PeopleLookAtRow: settle what you owe', () => {
  const owe = suggestion({ kind: 'SETTLE_OWED', txnId: null, ackKey: 'vpa:friend.k|e1', personKey: 'vpa:friend.k', label: 'Friend K', amount: 500, owed: 500, date: '2026-10-06' });

  it('says how much the user owes and for how long, and settles in cash', async () => {
    show(owe);
    expect(screen.getByText('You owe Friend K ₹500, 60 days.')).toBeTruthy();
    press('Paid them in cash');
    press('All ₹500');
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 500, -500));
    expect(screen.queryByRole('button', { name: 'Let it go' })).not.toBeOnTheScreen();
  });

  it('"Keep it open" acknowledges', () => {
    const { onAck } = show(owe);
    press('Keep it open: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: every month?', () => {
  it('makes a rule from this credit and the bill it was linked to', async () => {
    show(suggestion({ kind: 'EVERY_MONTH', relatedTxnId: 'bill-1' }));
    expect(screen.getByText('Flatmate A sent a share in other months too. Link their Rent shares every month?')).toBeTruthy();
    press('Every month');
    await waitFor(() => expect(addSplitRule).toHaveBeenCalledWith('t-1', 'bill-1'));
  });

  it('"Just this one" acknowledges', () => {
    const { onAck } = show(suggestion({ kind: 'EVERY_MONTH', relatedTxnId: 'bill-1' }));
    press('Just this one: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
  });
});

describe('PeopleLookAtRow: always for this person?', () => {
  const always = suggestion({ kind: 'ALWAYS_PERSON', label: 'Friend K', amount: 1500 });

  it('remembers the sender with the built-in Paid back kind', async () => {
    show(always);
    expect(screen.getByText('Count money from Friend K as paid back every time?')).toBeTruthy();
    press('Always do this for Friend K');
    await waitFor(() => expect(setChoice).toHaveBeenCalledWith('t-1', 'k-paid-back', 'SENDER'));
  });

  it('offers only "Ask each time" until the kinds have loaded', () => {
    show(always, null);
    expect(screen.queryByRole('button', { name: 'Always do this for Friend K' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask each time: Friend K' })).toBeTruthy();
  });
});

describe('PeopleLookAtRow: once answered', () => {
  it('tells its host after a saved answer, never after a failed one', async () => {
    const { onAnswered } = show(suggestion({ kind: 'EVERY_MONTH', relatedTxnId: 'bill-1' }));
    addSplitRule.mockRejectedValueOnce(new Error('offline'));
    press('Every month');
    await waitFor(() => expect(screen.getByText("We couldn't save that. Please try again.")).toBeTruthy());
    expect(onAnswered).not.toHaveBeenCalled();
    press('Every month');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
  });
});

describe('PeopleLookAtRow: a failed answer', () => {
  it('says why, in the server\'s words, when the server refuses the answer', async () => {
    addEntry.mockRejectedValueOnce(refused("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them."));
    show(suggestion());
    press("No, it's not a share");
    press('They owed you');
    expect(await screen.findByText("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them.")).toBeTruthy();
  });

  it('says so, refreshes nothing, and lets the user try again', async () => {
    addEntry.mockRejectedValueOnce(new Error('offline'));
    show(suggestion({ kind: 'LENT_CHECK' }));
    press('Lent to Flatmate A');
    await waitFor(() => expect(screen.getByText("We couldn't save that. Please try again.")).toBeTruthy());
    expect(refreshed).not.toHaveBeenCalled();
    expectHaptics({ error: 1 });
    press('Lent to Flatmate A');
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("We couldn't save that. Please try again.")).toBeNull();
  });

  it('takes one answer at a time: a second tap while saving sends nothing', async () => {
    let finish: () => void = () => {};
    addEntry.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    show(suggestion({ kind: 'LENT_CHECK' }));
    // Both taps land before the row re-renders, as two taps in one frame do on a phone.
    act(() => {
      press('Lent to Flatmate A');
      press('Lent to Flatmate A');
    });
    finish();
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(addEntry).toHaveBeenCalledTimes(1);
  });
});

describe('PeopleLookAtRow: paying their part of a split bill? (Part 7b)', () => {
  const part = (overrides: Partial<NonNullable<PeopleSuggestion['part']>> = {}) => suggestion({
    kind: 'PART_CHECK', ackKey: 't-1|p-1', txnId: 't-1', relatedTxnId: 'b-1', personKey: 'vpa:flatmate.a',
    label: 'Flatmate A', amount: 300, date: '2026-11-04', category: 'Food', owed: 400,
    part: { partId: 'p-1', personKey: 'vpa:flatmate.a', label: 'Flatmate A', billDate: '2026-11-02', samePerson: true, canJoin: false, ...overrides },
  });

  it('names the bill and what is left, and pays the part with this money', async () => {
    const { onAnswered } = show(part());
    expect(screen.getByText('₹300 from Flatmate A on 4 Nov.')).toBeTruthy();
    expect(screen.getByText('Paying their part of the Food bill on 2 Nov? Flatmate A has ₹400 left to pay.')).toBeTruthy();
    press("Yes, it's their part");
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    expect(refreshed).toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges, so the usual question can come back', () => {
    const { onAck } = show(part());
    press('Something else: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(payPart).not.toHaveBeenCalled();
  });

  it('money from another id for a typed-in person: asks by their name, then once whether it is the same person', async () => {
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true });
    const { onAnswered } = show({ ...item, label: 'ASHA NEW', owed: 300 });
    expect(screen.getByText('Is this Asha paying their part of the Food bill on 2 Nov (₹300)?')).toBeTruthy();
    press("Yes, it's their part");
    expect(await screen.findByText('Is ASHA NEW the same person as Asha?')).toBeTruthy();
    // Nothing is saved yet: a save would let the change poll reload the questions and drop this one
    // before the same-person answer.
    expect(payPart).not.toHaveBeenCalled();
    expect(onAnswered).not.toHaveBeenCalled();
    press('Yes, same person');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    expect(join).toHaveBeenCalledWith('t-1', { mainKey: 'manual:typed-1' }, null);
    expect(payPart.mock.invocationCallOrder[0]).toBeLessThan(join.mock.invocationCallOrder[0]);
  });

  it('"No" to the same-person question pays the part, joins nothing and finishes', async () => {
    const { onAnswered } = show(part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true }));
    press("Yes, it's their part");
    await screen.findByText(/the same person as Asha/);
    press('No');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    expect(join).not.toHaveBeenCalled();
    expect(refreshed).toHaveBeenCalled();
  });

  it('a join that fails after the part was paid is tried again without paying twice', async () => {
    join.mockRejectedValueOnce(new Error('offline'));
    const { onAnswered } = show(part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true }));
    press("Yes, it's their part");
    await screen.findByText(/the same person as Asha/);
    press('Yes, same person');
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeTruthy();
    expect(onAnswered).not.toHaveBeenCalled();
    press('Yes, same person');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(payPart).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledTimes(2);
  });

  it('a payment refused at the same-person answer shows why and finishes nothing', async () => {
    payPart.mockRejectedValueOnce(refused('Nothing is left of this part.'));
    const { onAnswered } = show(part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true }));
    press("Yes, it's their part");
    await screen.findByText(/the same person as Asha/);
    press('No');
    expect(await screen.findByText('Nothing is left of this part.')).toBeTruthy();
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('a refused payment shows why and asks nothing more', async () => {
    payPart.mockRejectedValueOnce(refused('Nothing is left of this part.'));
    const { onAnswered } = show(part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: false }));
    press("Yes, it's their part");
    expect(await screen.findByText('Nothing is left of this part.')).toBeTruthy();
    expect(screen.queryByText(/the same person as/)).toBeNull();
    expect(onAnswered).not.toHaveBeenCalled();
  });
});

describe('PeopleLookAtRow: a repeated split that did not fit (Part 7c)', () => {
  const repeat = () => suggestion({
    kind: 'REPEAT_CHECK', ackKey: 'b-2', txnId: 'b-2', label: 'Landlord A', amount: 1900,
    date: '2026-12-05', category: 'Rent', owed: 2000,
  });

  it('says what the parts add up to, and "Split it" opens the split', () => {
    const onSplit = jest.fn();
    const handlers = { onAck: jest.fn(), onPickBill: jest.fn(), onAsk: jest.fn(), onOpenPayment: jest.fn(), onAnswered: jest.fn() };
    const item = repeat();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PeopleLookAtRow item={item} today="2026-12-05" paidBackKindId="k-paid-back" onSplit={onSplit} {...handlers} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Rent ₹1,900 to Landlord A on 5 Dec wasn't split: the parts you repeat add up to ₹2,000.")).toBeTruthy();
    expect(screen.getByText('Split it yourself?')).toBeTruthy();
    press('Split it');
    expect(onSplit).toHaveBeenCalledWith(item);
    expect(handlers.onAck).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('refused for another reason: gives no total', () => {
    show({ ...repeat(), owed: null });
    expect(screen.getByText("Rent ₹1,900 to Landlord A on 5 Dec wasn't split the way you repeat it.")).toBeTruthy();
    expect(screen.queryByText(/add up to/)).toBeNull();
  });

  it('without a split screen, offers "Got it" only', () => {
    const { onAck } = show(repeat());
    expect(screen.queryByRole('button', { name: 'Split it' })).toBeNull();
    press('Got it: Landlord A');
    expect(onAck).toHaveBeenCalledTimes(1);
  });
});
