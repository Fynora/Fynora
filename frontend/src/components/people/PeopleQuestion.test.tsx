import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { inflowApi, payeeJoinsApi, peopleApi, transactionsApi, type PeopleSuggestion } from '../../api/endpoints';
import { PeopleQuestion } from './PeopleQuestion';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: { addEntry: vi.fn(), settle: vi.fn(), payCash: vi.fn(), addSplitRule: vi.fn(), payPart: vi.fn() },
  payeeJoinsApi: { join: vi.fn() },
  inflowApi: { setChoice: vi.fn() },
  transactionsApi: { updateCategory: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const addEntry = vi.mocked(peopleApi.addEntry);
const settle = vi.mocked(peopleApi.settle);
const payCash = vi.mocked(peopleApi.payCash);
const addSplitRule = vi.mocked(peopleApi.addSplitRule);
const setChoice = vi.mocked(inflowApi.setChoice);
const updateCategory = vi.mocked(transactionsApi.updateCategory);
const payPart = vi.mocked(peopleApi.payPart);
const join = vi.mocked(payeeJoinsApi.join);

function suggestion(overrides: Partial<PeopleSuggestion> = {}): PeopleSuggestion {
  return {
    kind: 'SHARE_CHECK', ackKey: 't-1', txnId: 't-1', relatedTxnId: null, personKey: 'vpa:flatmate.a',
    label: 'Flatmate A', amount: 9000, date: '2026-10-04', category: 'Rent', bills: [], owed: null,
    ...overrides,
  };
}

function show(item: PeopleSuggestion, paidBackKindId: string | null = 'k-paid-back') {
  const handlers = { onAck: vi.fn(), onPickBill: vi.fn(), onAsk: vi.fn(), onOpenPayment: vi.fn(), onAnswered: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PeopleQuestion item={item} today="2026-12-05" paidBackKindId={paidBackKindId} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const refused = (message: string) => Object.assign(new Error(message), { response: { status: 422, data: { message } } });

beforeEach(() => {
  for (const m of [addEntry, settle, addSplitRule, setChoice, updateCategory, payPart, join]) m.mockReset().mockResolvedValue({} as never);
  refreshed.mockReset();
});

describe('PeopleQuestion: a share of a bill', () => {
  it('says where the money came from and how it was filed, and opens the bill picker', async () => {
    const item = suggestion();
    const { onPickBill, onAck } = show(item);
    expect(screen.getByText('₹9,000 from Flatmate A on 4 Oct. You filed it under Rent.')).toBeInTheDocument();
    expect(screen.getByText('Is it their share of a bill you paid?')).toBeInTheDocument();
    await press('Yes, link it to a bill');
    expect(onPickBill).toHaveBeenCalledWith(item);
    await press('Leave as it is: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('leaves out the category sentence when the credit has none', () => {
    show(suggestion({ category: null }));
    expect(screen.getByText('₹9,000 from Flatmate A on 4 Oct.')).toBeInTheDocument();
  });

  it('"No, it\'s not a share" asks what it was instead; "They owed you" records the whole credit as paid back', async () => {
    const { onAnswered } = show(suggestion());
    await press("No, it's not a share");
    expect(screen.getByText('What was it, then?')).toBeInTheDocument();
    await press('They owed you');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'PAID_BACK', undefined, undefined, true));
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it('"Borrowed" after "No, it\'s not a share" records the credit as borrowed', async () => {
    show(suggestion());
    await press("No, it's not a share");
    await press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'BORROWED', undefined, undefined, true));
  });

  it('"No, it\'s not a share" from an unclear sender offers only Something else', async () => {
    show(suggestion({ trackable: false }));
    await press("No, it's not a share");
    expect(screen.queryByRole('button', { name: 'They owed you' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Borrowed' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Something else: Flatmate A' })).toBeInTheDocument();
  });

  it('an older server\'s suggestion without trackable still offers both', async () => {
    show(suggestion({ trackable: undefined }));
    await press("No, it's not a share");
    expect(screen.getByRole('button', { name: 'They owed you' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Borrowed' })).toBeInTheDocument();
  });
});

describe('PeopleQuestion: the rest of a credit', () => {
  it('answers only the part left over, never the whole credit', async () => {
    show(suggestion({ kind: 'LEFTOVER_CHECK', amount: 500 }));
    expect(screen.getByText("₹500 of Flatmate A's payment on 4 Oct is left after the bills it paid toward.")).toBeInTheDocument();
    expect(screen.getByText('What was the rest?')).toBeInTheDocument();
    await press('Borrowed');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'BORROWED', 500, undefined, true));
  });
});

describe('PeopleQuestion: lent?', () => {
  const lent = suggestion({ kind: 'LENT_CHECK', personKey: 'vpa:friend.k', label: 'Friend K', amount: 2000, date: '2026-09-03', category: null });

  it('asks what a payment with nothing back was, and records "Lent"', async () => {
    show(lent);
    expect(screen.getByText('₹2,000 to Friend K on 3 Sep. Nothing back yet.')).toBeInTheDocument();
    expect(screen.getByText('What was it?')).toBeInTheDocument();
    await press('Lent to Friend K');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'LENT', undefined, undefined, true));
  });

  it('"Paid for something" opens the payment and is not asked again', async () => {
    const { onOpenPayment, onAck } = show(lent);
    await press('Paid for something');
    expect(onOpenPayment).toHaveBeenCalledWith(lent);
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Gift" files this payment under Gifts & Donations, and teaches nothing about the person\'s other payments', async () => {
    const { onAck } = show(lent);
    await press('Gift');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Gifts & Donations', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
  });

  it('"I got cash for this" files this one payment as an ATM withdrawal, and saves no loan answer', async () => {
    const { onAck } = show(lent);
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeInTheDocument();
    await press('I got cash for this');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Cash Withdrawal', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: paying back?', () => {
  it('names what they owe, and records the credit as paid back', async () => {
    show(suggestion({ kind: 'PAYBACK_CHECK', label: 'Friend K', amount: 1500, date: '2026-09-20', owed: 2000 }));
    expect(screen.getByText('₹1,500 from Friend K on 20 Sep.')).toBeInTheDocument();
    expect(screen.getByText('Paying back what you lent? Friend K owes you ₹2,000.')).toBeInTheDocument();
    await press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'PAID_BACK', undefined, undefined, true));
    expect(addEntry).toHaveBeenCalledTimes(1);
  });

  it('saves the earlier payment as lent and this one as paid back in one request (spec Part 6)', async () => {
    addEntry.mockResolvedValue({ lentEntryId: 'e-0' } as never);
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    expect(screen.getByText('Paying back what you lent?')).toBeInTheDocument();
    await press('Yes, paid back');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(addEntry.mock.calls).toEqual([['t-1', 'PAID_BACK', undefined, 't-0', true]]);
  });

  it('on an older server that ignored the earlier payment, still answers it lent', async () => {
    addEntry.mockResolvedValue({} as never);
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    await press('Yes, paid back');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(addEntry.mock.calls).toEqual([['t-1', 'PAID_BACK', undefined, 't-0', true], ['t-0', 'LENT', undefined, undefined, true]]);
  });

  it('a refusal from the server shows its sentence and reloads the questions, so a stale one cannot stay a dead end', async () => {
    addEntry.mockRejectedValue({ response: { data: { errorCode: 'TXN_019',
      message: 'This was answered another way since the question was asked. Nothing was changed.' } } });
    show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    await press('Yes, paid back');
    expect(await screen.findByText('This was answered another way since the question was asked. Nothing was changed.')).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledTimes(1);
  });

  it('a network failure does not reload the questions', async () => {
    addEntry.mockRejectedValue(new Error('Network Error'));
    show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    await press('Yes, paid back');
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeInTheDocument();
    expect(refreshed).not.toHaveBeenCalled();
  });

  it('when the one request is refused, nothing else is sent', async () => {
    addEntry.mockRejectedValue(new Error('refused'));
    const { onAnswered } = show(suggestion({ kind: 'PAYBACK_CHECK', relatedTxnId: 't-0', owed: null }));
    await press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledTimes(1));
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges', async () => {
    const { onAck } = show(suggestion({ kind: 'PAYBACK_CHECK', owed: 2000 }));
    await press('Something else: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: settle it', () => {
  const open = suggestion({ kind: 'SETTLE', txnId: null, ackKey: 'vpa:friend.k|e1', personKey: 'vpa:friend.k', label: 'Friend K', amount: 500, owed: 500, date: '2026-10-06' });

  it('cash with no answer from the server: says it may be saved, and reads what is owed again', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    show(open);
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(await screen.findByRole('button', { name: 'All ₹500' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('says how much and for how long, and settles in cash or lets it go', async () => {
    show(open);
    expect(screen.getByText('Friend K owes you ₹500, 60 days.')).toBeInTheDocument();
    await press('Paid in cash');
    await userEvent.type(screen.getByLabelText('How much did Friend K give you in cash?'), '200');
    await press('Save');
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 200, 500));
    await screen.findByRole('button', { name: 'Let it go' });
    await press('Let it go');
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'LET_GO'));
  });

  it('"Ask" hands over to the page, and "Keep waiting" acknowledges', async () => {
    const { onAsk, onAck } = show(open);
    await press('Ask Friend K');
    expect(onAsk).toHaveBeenCalledWith(open);
    await press('Keep waiting: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: paying back what you borrowed?', () => {
  const repay = suggestion({ kind: 'REPAY_CHECK', label: 'Friend K', personKey: 'vpa:friend.k', amount: 500, date: '2026-10-03', owed: 800, category: null });

  it('names what the user owes, and records the payment as paid back to them', async () => {
    show(repay);
    expect(screen.getByText('₹500 to Friend K on 3 Oct.')).toBeInTheDocument();
    expect(screen.getByText('Paying back what you borrowed? You owe Friend K ₹800.')).toBeInTheDocument();
    await press('Yes, paid back');
    await waitFor(() => expect(addEntry).toHaveBeenCalledWith('t-1', 'REPAID', undefined, undefined, true));
  });

  it('"I got cash for this" files this one payment as an ATM withdrawal, and saves no loan answer', async () => {
    const { onAck } = show(repay);
    expect(screen.getByText(/not for paying back a bill or loan/)).toBeInTheDocument();
    await press('I got cash for this');
    await waitFor(() => expect(updateCategory).toHaveBeenCalledWith('t-1', 'Cash Withdrawal', 'ONLY_THIS'));
    await waitFor(() => expect(onAck).toHaveBeenCalledTimes(1));
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges', async () => {
    const { onAck } = show(repay);
    await press('Something else: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(addEntry).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: settle after a due date (People Part 13)', () => {
  it('says the due date that passed in place of the days', () => {
    show(suggestion({ kind: 'SETTLE', txnId: null, ackKey: 'vpa:friend.k|e1|due:2026-12-01', personKey: 'vpa:friend.k',
      label: 'Friend K', amount: 500, owed: 500, date: '2026-11-20', dueDate: '2026-12-01' }));
    expect(screen.getByText('Friend K owes you ₹500, was due 1 Dec.')).toBeInTheDocument();
  });

  it('and for what the user owes', () => {
    show(suggestion({ kind: 'SETTLE_OWED', txnId: null, ackKey: 'vpa:friend.k|e1|due:2026-12-01', personKey: 'vpa:friend.k',
      label: 'Friend K', amount: 500, owed: 500, date: '2026-11-20', dueDate: '2026-12-01' }));
    expect(screen.getByText('You owe Friend K ₹500, was due 1 Dec.')).toBeInTheDocument();
  });
});

describe('PeopleQuestion: settle what you owe', () => {
  const owe = suggestion({ kind: 'SETTLE_OWED', txnId: null, ackKey: 'vpa:friend.k|e1', personKey: 'vpa:friend.k', label: 'Friend K', amount: 500, owed: 500, date: '2026-10-06' });

  it('says how much the user owes and for how long, and settles in cash', async () => {
    show(owe);
    expect(screen.getByText('You owe Friend K ₹500, 60 days.')).toBeInTheDocument();
    await press('Paid them in cash');
    await press('All ₹500');
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 500, -500));
    expect(screen.queryByRole('button', { name: 'Let it go' })).toBeNull();
  });

  it('"Keep it open" acknowledges', async () => {
    const { onAck } = show(owe);
    await press('Keep it open: Friend K');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: every month?', () => {
  it('makes a rule from this credit and the bill it was linked to', async () => {
    show(suggestion({ kind: 'EVERY_MONTH', relatedTxnId: 'bill-1' }));
    expect(screen.getByText('Flatmate A sent a share in other months too. Link their Rent shares every month?')).toBeInTheDocument();
    await press('Every month');
    await waitFor(() => expect(addSplitRule).toHaveBeenCalledWith('t-1', 'bill-1'));
  });

  it('"Just this one" acknowledges', async () => {
    const { onAck } = show(suggestion({ kind: 'EVERY_MONTH', relatedTxnId: 'bill-1' }));
    await press('Just this one: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
  });
});

describe('PeopleQuestion: always for this person?', () => {
  const always = suggestion({ kind: 'ALWAYS_PERSON', label: 'Friend K', amount: 1500 });

  it('remembers the sender with the built-in Paid back kind', async () => {
    show(always);
    expect(screen.getByText('Count money from Friend K as paid back every time?')).toBeInTheDocument();
    await press('Always do this for Friend K');
    await waitFor(() => expect(setChoice).toHaveBeenCalledWith('t-1', 'k-paid-back', 'SENDER'));
  });

  it('offers only "Ask each time" until the kinds have loaded', () => {
    show(always, null);
    expect(screen.queryByRole('button', { name: 'Always do this for Friend K' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask each time: Friend K' })).toBeInTheDocument();
  });
});

describe('PeopleQuestion: a failed answer', () => {
  it('says why, in the server\'s words, when the server refuses the answer', async () => {
    addEntry.mockRejectedValueOnce(refused("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them."));
    show(suggestion());
    await press("No, it's not a share");
    await press('They owed you');
    expect(await screen.findByText("Your bank didn't show who this was clearly enough, so Fynora can't keep track of money with them.")).toBeInTheDocument();
  });

  it('says so, refreshes nothing and tells nobody it was answered, and lets the user try again', async () => {
    addEntry.mockRejectedValueOnce(new Error('offline'));
    const { onAnswered } = show(suggestion({ kind: 'LENT_CHECK' }));
    await press('Lent to Flatmate A');
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeInTheDocument();
    expect(refreshed).not.toHaveBeenCalled();
    expect(onAnswered).not.toHaveBeenCalled();
    await press('Lent to Flatmate A');
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("We couldn't save that. Please try again.")).toBeNull();
  });

  it('takes one answer at a time: a second click before the first lands sends nothing', async () => {
    let finish: () => void = () => {};
    addEntry.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({} as never); }));
    show(suggestion({ kind: 'LENT_CHECK' }));
    const button = screen.getByRole('button', { name: 'Lent to Flatmate A' });
    // Both clicks land before React re-renders the disabled state, as a fast double click can.
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    finish();
    await waitFor(() => expect(refreshed).toHaveBeenCalledTimes(1));
    expect(addEntry).toHaveBeenCalledTimes(1);
  });
});

describe('PeopleQuestion: paying their part of a split bill? (Part 7b)', () => {
  const part = (overrides: Partial<NonNullable<PeopleSuggestion['part']>> = {}) => suggestion({
    kind: 'PART_CHECK', ackKey: 't-1|p-1', txnId: 't-1', relatedTxnId: 'b-1', personKey: 'vpa:flatmate.a',
    label: 'Flatmate A', amount: 300, date: '2026-11-04', category: 'Food', owed: 400,
    part: { partId: 'p-1', personKey: 'vpa:flatmate.a', label: 'Flatmate A', billDate: '2026-11-02', samePerson: true, canJoin: false, ...overrides },
  });

  it('names the bill and what is left, and pays the part with this money', async () => {
    const { onAnswered } = show(part());
    expect(screen.getByText('₹300 from Flatmate A on 4 Nov.')).toBeInTheDocument();
    expect(screen.getByText('Paying their part of the Food bill on 2 Nov? Flatmate A has ₹400 left to pay.')).toBeInTheDocument();
    await press("Yes, it's their part");
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(refreshed).toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
    expect(addEntry).not.toHaveBeenCalled();
  });

  it('"Something else" only acknowledges, so the usual question can come back', async () => {
    const { onAck } = show(part());
    await press('Something else: Flatmate A');
    expect(onAck).toHaveBeenCalledTimes(1);
    expect(payPart).not.toHaveBeenCalled();
  });

  it('money from another id for a typed-in person: asks by their name, then once whether it is the same person', async () => {
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true });
    const { onAnswered } = show({ ...item, label: 'ASHA NEW', owed: 300 });
    expect(screen.getByText('Is this Asha paying their part of the Food bill on 2 Nov (₹300)?')).toBeInTheDocument();
    await press("Yes, it's their part");
    expect(await screen.findByText('Is ASHA NEW the same person as Asha?')).toBeInTheDocument();
    // Nothing is saved yet: a save would let a reload of the questions (a poll, the tab coming back)
    // drop this one before the same-person answer.
    expect(payPart).not.toHaveBeenCalled();
    expect(onAnswered).not.toHaveBeenCalled();
    await press('Yes, same person');
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    expect(join).toHaveBeenCalledWith('t-1', { mainKey: 'manual:typed-1' }, null);
    expect(payPart.mock.invocationCallOrder[0]).toBeLessThan(join.mock.invocationCallOrder[0]);
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
  });

  it('"No" to the same-person question pays the part, joins nothing and finishes', async () => {
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true });
    const { onAnswered } = show(item);
    await press("Yes, it's their part");
    await press('No');
    expect(payPart).toHaveBeenCalledWith('p-1', { creditId: 't-1' });
    expect(join).not.toHaveBeenCalled();
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(refreshed).toHaveBeenCalled();
  });

  it('a join that fails after the part was paid is tried again without paying twice', async () => {
    join.mockRejectedValueOnce(new Error('offline'));
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true });
    const { onAnswered } = show(item);
    await press("Yes, it's their part");
    await press('Yes, same person');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onAnswered).not.toHaveBeenCalled();
    await press('Yes, same person');
    await waitFor(() => expect(onAnswered).toHaveBeenCalledTimes(1));
    expect(payPart).toHaveBeenCalledTimes(1);
    expect(join).toHaveBeenCalledTimes(2);
  });

  it('a payment refused at the same-person answer shows why and finishes nothing', async () => {
    payPart.mockRejectedValueOnce(refused('Nothing is left of this part.'));
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: true });
    const { onAnswered } = show(item);
    await press("Yes, it's their part");
    await press('No');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is left of this part.');
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('a refused payment shows why and asks nothing more', async () => {
    payPart.mockRejectedValueOnce(refused('Nothing is left of this part.'));
    const item = part({ personKey: 'manual:typed-1', label: 'Asha', samePerson: false, canJoin: false });
    const { onAnswered } = show(item);
    await press("Yes, it's their part");
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is left of this part.');
    expect(screen.queryByText(/the same person as/)).not.toBeInTheDocument();
    expect(onAnswered).not.toHaveBeenCalled();
  });
});

describe('PeopleQuestion: a repeated split that did not fit (Part 7c)', () => {
  const item = () => suggestion({
    kind: 'REPEAT_CHECK', ackKey: 'b-7', txnId: 'b-7', personKey: '', label: 'Sample Owner', amount: 1500,
    date: '2026-11-05', category: 'Rent', owed: 2000, trackable: false,
  });

  it('says the parts were more than the bill and opens the split', async () => {
    const onSplit = vi.fn();
    const it7 = item();
    const handlers = { onAck: vi.fn(), onPickBill: vi.fn(), onAsk: vi.fn(), onOpenPayment: vi.fn(), onAnswered: vi.fn() };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PeopleQuestion item={it7} today="2026-12-05" paidBackKindId={null} {...handlers} onSplit={onSplit} />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Rent ₹1,500 to Sample Owner on 5 Nov wasn't split: the parts you repeat add up to ₹2,000."))
      .toBeInTheDocument();
    expect(screen.getByText('Split it yourself?')).toBeInTheDocument();
    await press('Split it');
    expect(onSplit).toHaveBeenCalledWith(it7);
    await press('Got it: Sample Owner');
    expect(handlers.onAck).toHaveBeenCalled();
  });

  it('offers only Got it where the page cannot open a split', () => {
    show(item());
    expect(screen.queryByRole('button', { name: 'Split it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Got it: Sample Owner' })).toBeInTheDocument();
  });
  it('refused for another reason: gives no total', () => {
    show({ ...item(), owed: null });
    expect(screen.getByText("Rent ₹1,500 to Sample Owner on 5 Nov wasn't split the way you repeat it.")).toBeInTheDocument();
    expect(screen.queryByText(/add up to/)).toBeNull();
  });
});
