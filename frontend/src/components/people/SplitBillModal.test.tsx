import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type BillSplit, type SplitPart } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { SplitBillModal } from './SplitBillModal';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: {
    billSplit: vi.fn(), saveBillSplit: vi.fn(), undoBillSplit: vi.fn(), splitCandidates: vi.fn(),
    partCredits: vi.fn(), payPart: vi.fn(), unpayPart: vi.fn(), letPartGo: vi.fn(), undoLetPartGo: vi.fn(), payers: vi.fn(),
  },
}));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

// The chooser has its own tests; here only where it shows matters.
vi.mock('./EventChooser', () => ({ EventChooser: ({ billId }: { billId: string }) => <p data-testid="event-chooser">{billId}</p> }));
const billSplit = vi.mocked(peopleApi.billSplit);
const saveBillSplit = vi.mocked(peopleApi.saveBillSplit);
const undoBillSplit = vi.mocked(peopleApi.undoBillSplit);
const splitCandidates = vi.mocked(peopleApi.splitCandidates);
const partCredits = vi.mocked(peopleApi.partCredits);
const payPart = vi.mocked(peopleApi.payPart);
const unpayPart = vi.mocked(peopleApi.unpayPart);
const letPartGo = vi.mocked(peopleApi.letPartGo);
const payers = vi.mocked(peopleApi.payers);

const bill = {
  id: 'b-1', accountId: 'a', categoryId: 'cat', categoryName: 'Food', date: '2026-11-20', description: 'SAMPLE CAFE',
  merchant: 'sample cafe', amount: 1000, type: 'EXPENSE', reconciliationStatus: 'OK', counterpartyType: 'BUSINESS',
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
  const handlers = { onClose: vi.fn(), onLinkIt: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <SplitBillModal transaction={bill} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const refused = (message: string) => Object.assign(new Error(message), { response: { status: 422, data: { message } } });
const row = (label: string) => screen.getByRole('group', { name: label });

async function addSomeone(label: string) {
  await userEvent.click(await screen.findByRole('button', { name: '+ Add someone' }));
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(label) }));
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

describe('SplitBillModal, office reimbursements (Part 12)', () => {
  const employer = (overrides: Partial<SplitPart> = {}) =>
    part({ partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech', amount: 1000, parts: 1, counted: 1000, left: 1000, ...overrides });
  const reimbursable = (p: SplitPart = employer(), overrides: Partial<BillSplit> = {}) =>
    notSplit({ mode: 'PARTS', userParts: 0, parts: [p], yourShare: 0, reimburse: true, repeats: false, ...overrides });

  it('offers Reimbursable only when the server knows it', async () => {
    show();
    await screen.findByRole('tab', { name: 'Equally' });
    expect(screen.queryByRole('tab', { name: 'Reimbursable' })).toBeNull();
  });

  it('marks the whole bill reimbursable, paid back by someone who sent money before', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false, repeats: false }));
    saveBillSplit.mockResolvedValue(reimbursable());
    show();
    await userEvent.click(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(screen.getByText('Who pays you back?')).toBeInTheDocument();
    await press(/Qzx Tech/);
    await press('Save');

    expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'PARTS', userParts: 0, parts: [{ personKey: 'name:qzx tech', parts: 1 }], reimburse: true, repeat: false,
    });
  });

  it('says when who sent money before could not be loaded, and still lets a name be typed', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    payers.mockRejectedValue(new Error('offline'));
    show();
    await userEvent.click(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(await screen.findByText("We couldn't load who has paid you before. Type a name instead.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Someone else' })).toBeInTheDocument();
  });

  it('marks part of it reimbursable, by an office typed in by name', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    saveBillSplit.mockResolvedValue(reimbursable());
    show();
    await userEvent.click(await screen.findByRole('tab', { name: 'Reimbursable' }));
    await press('Someone else');
    await userEvent.type(screen.getByRole('textbox', { name: 'Who pays you back' }), 'Qzx Office');
    await press('Use this name');
    await userEvent.click(screen.getByRole('radio', { name: 'Part of it' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Amount reimbursed' }), '600');
    expect(screen.getByText('Your share ₹400')).toBeInTheDocument();
    await press('Save');

    expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'AMOUNT', parts: [{ newName: 'Qzx Office', amount: 600 }], reimburse: true,
    });
  });

  it('keeps Save off until someone pays it back, and while the amount is more than the bill', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: false }));
    show();
    await userEvent.click(await screen.findByRole('tab', { name: 'Reimbursable' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await press(/Qzx Tech/);
    await userEvent.click(screen.getByRole('radio', { name: 'Part of it' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Amount reimbursed' }), '1200');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('₹200 over')).toBeInTheDocument();
  });

  it('opens a reimbursable bill filled in and waiting, and a friends split as a split', async () => {
    billSplit.mockResolvedValue(reimbursable());
    show();
    expect(await screen.findByRole('tab', { name: 'Reimbursable', selected: true })).toBeInTheDocument();
    const who = screen.getByRole('group', { name: 'Qzx Tech' });
    expect(within(who).getByText('waiting')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'The whole bill' })).toBeChecked();
    expect(screen.queryByRole('button', { name: '+ Add someone' })).toBeNull();
  });

  it('asks before Not reimbursed, saying where the money goes', async () => {
    billSplit.mockResolvedValue(reimbursable());
    letPartGo.mockResolvedValue(reimbursable(employer({ letGo: true, counted: 0, left: 0 })));
    show();
    await press(await screen.findByRole('button', { name: 'Not reimbursed' }).then(() => 'Not reimbursed'));
    expect(screen.getByText('₹1,000 goes back into your spending, in this bill\'s own category.')).toBeInTheDocument();
    await press('Yes, not reimbursed');

    expect(letPartGo).toHaveBeenCalledWith('p-e');
    expect(await within(screen.getByRole('group', { name: 'Qzx Tech' })).findByText('not reimbursed')).toBeInTheDocument();
  });

  it('marks it paid back with money that came in', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([{ creditId: 'c-s', label: 'Qzx Tech', date: '2026-11-28', remaining: 80000, samePerson: true, suggested: false }]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 1000, left: 0 })));
    show();
    await press(await screen.findByRole('button', { name: 'Mark paid' }).then(() => 'Mark paid'));
    expect(await screen.findByText('Which money paid this back?')).toBeInTheDocument();
    await press(/Qzx Tech · 28 Nov/);

    expect(payPart).toHaveBeenCalledWith('p-e', { creditId: 'c-s' });
    expect(await within(screen.getByRole('group', { name: 'Qzx Tech' })).findByText('reimbursed ✓')).toBeInTheDocument();
  });

  it('takes only the amount typed from a larger credit, as from a salary', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([{ creditId: 'c-s', label: 'Qzx Tech', date: '2026-11-28', remaining: 80000, samePerson: true, suggested: false }]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 600, left: 400 })));
    show();
    await press(await screen.findByRole('button', { name: 'Mark paid' }).then(() => 'Mark paid'));
    const amount = await screen.findByRole('textbox', { name: 'Amount paid back' });
    expect(amount).toHaveValue('1000');
    await userEvent.clear(amount);
    await userEvent.type(amount, '600');
    await press(/Qzx Tech · 28 Nov/);

    expect(payPart).toHaveBeenCalledWith('p-e', { creditId: 'c-s', amount: 600 });
  });

  it('offers what is still left, not the amount typed last time, when marking paid again', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([{ creditId: 'c-s', label: 'Qzx Tech', date: '2026-11-28', remaining: 80000, samePerson: true, suggested: false }]);
    payPart.mockResolvedValue(reimbursable(employer({ paid: 600, left: 400 })));
    show();
    await press(await screen.findByRole('button', { name: 'Mark paid' }).then(() => 'Mark paid'));
    const amount = await screen.findByRole('textbox', { name: 'Amount paid back' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '600');
    await press(/Qzx Tech · 28 Nov/);
    await press(await screen.findByRole('button', { name: 'Mark paid' }).then(() => 'Mark paid'));

    expect(await screen.findByRole('textbox', { name: 'Amount paid back' })).toHaveValue('400');
  });

  it('pays nothing while the amount paid back is not a number above zero', async () => {
    billSplit.mockResolvedValue(reimbursable());
    partCredits.mockResolvedValue([{ creditId: 'c-s', label: 'Qzx Tech', date: '2026-11-28', remaining: 80000, samePerson: true, suggested: false }]);
    show();
    await press(await screen.findByRole('button', { name: 'Mark paid' }).then(() => 'Mark paid'));
    const amount = await screen.findByRole('textbox', { name: 'Amount paid back' });
    await userEvent.clear(amount);
    expect(await screen.findByRole('button', { name: /Qzx Tech · 28 Nov/ })).toBeDisabled();
  });
});

describe('SplitBillModal', () => {
  it('divides equally as the server does, the odd paisa staying with the user', async () => {
    show();
    await addSomeone('Friend A');
    await addSomeone('Friend B');
    expect(within(row('Friend A')).getByText('₹333.33')).toBeInTheDocument();
    expect(within(row('Friend B')).getByText('₹333.33')).toBeInTheDocument();
    expect(within(row('You')).getByText('₹333.34')).toBeInTheDocument();
    expect(screen.getByText('Total ₹1,000 ✓')).toBeInTheDocument();
  });

  it('saves equally with each person by key', async () => {
    saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL' }));
    show();
    await addSomeone('Friend A');
    await press('Save');
    expect(saveBillSplit).toHaveBeenCalledWith('b-1', { mode: 'EQUAL', userParts: 1, parts: [{ personKey: 'vpa:friend.a' }] });
    expect(refreshed).toHaveBeenCalled();
  });

  it('divides by parts, the user\'s own parts counting too', async () => {
    show();
    await addSomeone('Friend A');
    await userEvent.click(screen.getByRole('tab', { name: 'By parts' }));
    await userEvent.click(within(row('Friend A')).getByRole('button', { name: 'More parts for Friend A' }));
    await userEvent.click(within(row('Friend A')).getByRole('button', { name: 'More parts for Friend A' }));
    // Friend A 3 parts, the user 1: ₹750 and ₹250.
    expect(within(row('Friend A')).getByText('₹750')).toBeInTheDocument();
    expect(within(row('You')).getByText('₹250')).toBeInTheDocument();
  });

  it('keeps Save off while the parts come to more than the bill', async () => {
    billSplit.mockResolvedValue(splitWith([part({ amount: 600, counted: 600, left: 600 })]));
    show();
    const amount = await within(await screen.findByRole('group', { name: 'Friend A' })).findByLabelText('Amount for Friend A');
    await userEvent.clear(amount);
    await userEvent.type(amount, '1200');
    expect(screen.getByText('₹200 over')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('opens a split bill filled in, each part saying where it stands', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 400, left: 0, payments: [{ paymentId: 'pay-1', creditId: 'c-1', date: '2026-11-21', amount: 400 }] }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, paid: 100, left: 200 }),
      part({ partId: 'p-c', personKey: 'name:friend c', label: 'Friend C', amount: 100, counted: 100, left: 100 }),
    ]));
    show();
    expect(await within(await screen.findByRole('group', { name: 'Friend A' })).findByText('paid ✓')).toBeInTheDocument();
    expect(within(row('Friend B')).getByText('₹200 left')).toBeInTheDocument();
    expect(within(row('Friend C')).getByText('waiting')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'By amount' })).toHaveAttribute('aria-selected', 'true');
    expect(within(row('You')).getByText('₹200')).toBeInTheDocument();
  });

  it('sends a kept part by its id, so its payments stay', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    saveBillSplit.mockResolvedValue(splitWith([part({ amount: 450, counted: 450, left: 450 })]));
    show();
    const amount = await within(await screen.findByRole('group', { name: 'Friend A' })).findByLabelText('Amount for Friend A');
    await userEvent.clear(amount);
    await userEvent.type(amount, '450');
    await press('Save');
    expect(saveBillSplit).toHaveBeenCalledWith('b-1', { mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 450 }] });
  });

  // ---- People Part 13: one due date for the split ----

  it('one due date for every part, sent only once it is changed', async () => {
    billSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-01-05' })]));
    saveBillSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-02-01' })]));
    show();
    const field = await screen.findByLabelText('Due by (optional)');
    expect(field).toHaveValue('2030-01-05');
    await userEvent.clear(field);
    await userEvent.type(field, '2030-02-01');
    await press('Save');
    expect(saveBillSplit).toHaveBeenCalledWith('b-1', {
      mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 400 }], dueDate: '2030-02-01', setDueDate: true,
    });
  });

  it('parts with their own dates say so; emptying the field clears every one', async () => {
    billSplit.mockResolvedValue(splitWith([part({ dueDate: '2030-01-05' }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, left: 300, dueDate: null })]));
    saveBillSplit.mockResolvedValue(splitWith([part()]));
    show();
    const field = await screen.findByLabelText('Due by (optional)');
    expect(field).toHaveValue('');
    expect(screen.getByText('Each person has their own date. Pick one to set it for everyone.')).toBeInTheDocument();
    await userEvent.type(field, '2030-03-03');
    await userEvent.clear(field);
    await press('Save');
    expect(saveBillSplit).toHaveBeenCalledWith('b-1', expect.objectContaining({ dueDate: null, setDueDate: true }));
  });

  it('a reimbursable bill has no due date', async () => {
    billSplit.mockResolvedValue(notSplit({ reimburse: true, mode: 'PARTS', userParts: 0,
      parts: [part({ partId: 'p-o', personKey: 'typed:office', label: 'Office', parts: 1, amount: 1000, counted: 1000, left: 1000 })] }));
    show();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(billSplit).toHaveBeenCalled());
    expect(screen.queryByLabelText('Due by (optional)')).toBeNull();
  });

  it('shows the server\'s refusal', async () => {
    billSplit.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    saveBillSplit.mockRejectedValue(refused('Friend A has already paid ₹400, so their part can\'t be less than that.'));
    show();
    const amount = await within(await screen.findByRole('group', { name: 'Friend A' })).findByLabelText('Amount for Friend A');
    await userEvent.clear(amount);
    await userEvent.type(amount, '300');
    await press('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent('Friend A has already paid ₹400');
  });

  it('marks a part paid with money that came in', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    partCredits.mockResolvedValue([{ creditId: 'c-9', label: 'Friend A', date: '2026-11-22', remaining: 400, samePerson: true }]);
    payPart.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    show();
    await userEvent.click(await within(await screen.findByRole('group', { name: 'Friend A' })).findByRole('button', { name: 'Mark paid' }));
    await userEvent.click(await screen.findByRole('button', { name: /Friend A · 22 Nov · ₹400/ }));
    expect(payPart).toHaveBeenCalledWith('p-a', { creditId: 'c-9' });
    expect(await within(row('Friend A')).findByText('paid ✓')).toBeInTheDocument();
  });

  it('tags the money Fynora suggests for the part (Part 7b)', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    partCredits.mockResolvedValue([
      { creditId: 'c-9', label: 'Friend A', date: '2026-11-22', remaining: 400, samePerson: true, suggested: true },
      { creditId: 'c-8', label: 'Friend C', date: '2026-11-23', remaining: 400, samePerson: false, suggested: false },
    ]);
    show();
    await userEvent.click(await within(await screen.findByRole('group', { name: 'Friend A' })).findByRole('button', { name: 'Mark paid' }));
    expect(await screen.findByRole('button', { name: 'Friend A · 22 Nov · ₹400 Suggested' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Friend C · 23 Nov · ₹400' })).toBeInTheDocument();
  });

  it('marks a part paid in cash, what is left filled in', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    payPart.mockResolvedValue(splitWith([part({ paid: 400, left: 0 })]));
    show();
    await userEvent.click(await within(await screen.findByRole('group', { name: 'Friend A' })).findByRole('button', { name: 'Mark paid' }));
    await press('Paid in cash');
    expect(screen.getByLabelText('Cash from Friend A')).toHaveValue('400');
    await press('Save cash');
    expect(payPart).toHaveBeenCalledWith('p-a', { creditId: null, amount: 400 });
  });

  it('lets a part go, and takes a payment off', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 100, left: 300, payments: [{ paymentId: 'pay-1', creditId: null, date: '2026-11-21', amount: 100 }] }),
    ]));
    letPartGo.mockResolvedValue(splitWith([part({ letGo: true, counted: 100, paid: 100, left: 0 })]));
    unpayPart.mockResolvedValue(splitWith([part()]));
    show();
    await userEvent.click(await within(await screen.findByRole('group', { name: 'Friend A' })).findByRole('button', { name: 'Undo ₹100 in cash' }));
    expect(unpayPart).toHaveBeenCalledWith('pay-1');
    await userEvent.click(within(row('Friend A')).getByRole('button', { name: 'Let go' }));
    expect(letPartGo).toHaveBeenCalledWith('p-a');
    expect(await within(row('Friend A')).findByText('let go')).toBeInTheDocument();
  });

  it('shows cash and let go marked on the person page, with no Undo here', async () => {
    billSplit.mockResolvedValue(splitWith([
      part({ paid: 150, left: 250, cashOnPersonPage: 150 }),
      part({ partId: 'p-b', personKey: 'vpa:friend.b', label: 'Friend B', amount: 300, counted: 300, paid: 0, left: 0, letGoOnPersonPage: 300 }),
    ]));
    show();
    const a = await screen.findByRole('group', { name: 'Friend A' });
    expect(await within(a).findByText('₹250 left')).toBeInTheDocument();
    expect(within(a).getByText('₹150 in cash, marked on their page')).toBeInTheDocument();
    expect(within(a).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(within(row('Friend B')).getByText('let go')).toBeInTheDocument();
    expect(within(row('Friend B')).getByText('₹300 let go on their page')).toBeInTheDocument();
    expect(within(row('Friend B')).queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('shows money answered paid back on the person page (Part 7b)', async () => {
    billSplit.mockResolvedValue(splitWith([part({ paid: 400, left: 0, paidBackOnPersonPage: 400 })]));
    show();
    const a = await screen.findByRole('group', { name: 'Friend A' });
    expect(await within(a).findByText('₹400 paid back, marked on their page')).toBeInTheDocument();
    expect(within(a).queryByRole('button', { name: /Undo/ })).toBeNull();
  });

  it('asks before undoing the split, then undoes it', async () => {
    billSplit.mockResolvedValue(splitWith([part()]));
    const { onClose } = show();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo split' }));
    expect(undoBillSplit).not.toHaveBeenCalled();
    await press('Yes, undo it');
    expect(undoBillSplit).toHaveBeenCalledWith('b-1');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('offers the old link for money already received', async () => {
    const { onLinkIt } = show();
    await userEvent.click(await screen.findByRole('button', { name: 'Link it' }));
    expect(onLinkIt).toHaveBeenCalled();
  });

  it('keeps what it shows when a refresh fails', async () => {
    billSplit.mockResolvedValueOnce(splitWith([part()])).mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByRole('group', { name: 'Friend A' })).toBeInTheDocument();
    expect(screen.queryByText("We couldn't load this split. Close this and try again.")).not.toBeInTheDocument();
  });

  it('says why a bill can\'t be split', async () => {
    billSplit.mockResolvedValue(notSplit({ canSplit: false, cannotSplitReason: 'This is already marked as lent.' }));
    show();
    expect(await screen.findByText('This is already marked as lent.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
  });

  describe('Repeat every month (Part 7c)', () => {
    it('is not offered by an older server, and nothing about it is sent', async () => {
      saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL' }));
      show();
      await addSomeone('Friend A');
      expect(screen.queryByRole('checkbox', { name: 'Repeat every month' })).not.toBeInTheDocument();
      await press('Save');
      expect(saveBillSplit.mock.calls[0][1]).not.toHaveProperty('repeat');
    });

    it('sends repeat when switched on, and says what it does', async () => {
      billSplit.mockResolvedValue(notSplit({ repeats: false }));
      saveBillSplit.mockResolvedValue(splitWith([part({ amount: 500, counted: 500, left: 500 })], { mode: 'EQUAL', repeats: true }));
      show();
      await addSomeone('Friend A');
      await userEvent.click(screen.getByRole('checkbox', { name: 'Repeat every month' }));
      expect(screen.getByText('Later bills to the same payee, in the same category, are split this way too.')).toBeInTheDocument();
      await press('Save');
      expect(saveBillSplit).toHaveBeenCalledWith('b-1',
        { mode: 'EQUAL', userParts: 1, parts: [{ personKey: 'vpa:friend.a' }], repeat: true });
      expect(await screen.findByRole('checkbox', { name: 'Repeat every month' })).toBeChecked();
    });

    it('opens on for a repeating split, and switching it off says the splits made stay', async () => {
      billSplit.mockResolvedValue(splitWith([part()], { repeats: true }));
      saveBillSplit.mockResolvedValue(splitWith([part()], { repeats: false }));
      show();
      const box = await screen.findByRole('checkbox', { name: 'Repeat every month' });
      expect(box).toBeChecked();
      await userEvent.click(box);
      expect(screen.getByText('Save to stop repeating. Bills already split stay split.')).toBeInTheDocument();
      await press('Save');
      expect(saveBillSplit).toHaveBeenCalledWith('b-1',
        { mode: 'AMOUNT', userParts: 1, parts: [{ partId: 'p-a', amount: 400 }], repeat: false });
    });

    it('says undoing a repeating split leaves other months split', async () => {
      billSplit.mockResolvedValue(splitWith([part()], { repeats: true }));
      show();
      await press(await screen.findByRole('button', { name: 'Undo split' }).then(() => 'Undo split'));
      expect(screen.getByText(/Other months keep their splits, and later bills still repeat\./)).toBeInTheDocument();
    });
  });
});

describe('SplitBillModal: events (people spec Part 16)', () => {
  it('splitScreenShowsEventChooser, which saves on its own and does not wait for Save', async () => {
    show();
    expect(await screen.findByTestId('event-chooser')).toHaveTextContent('b-1');
  });

  it('noEventChooserWhenTheBillCannotBeSplit', async () => {
    billSplit.mockResolvedValue(notSplit({ canSplit: false, cannotSplitReason: 'Sample reason' }));
    show();
    await screen.findByText('Sample reason');
    expect(screen.queryByTestId('event-chooser')).toBeNull();
  });
});
