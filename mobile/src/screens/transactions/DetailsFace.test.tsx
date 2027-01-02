import { Text } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as endpoints from '../../api/endpoints';
import { MerchantLogo, logoDevUrl } from '../../components/MerchantLogo';
import { AppAlert } from '../../lib/appAlert';
import { expectHaptics } from '../../test/haptics';
import { aPage, aPayment, someTotals } from '../../test/ledgerData';
import { answerAlert, answerPlainly, button, isClosed, openRow, press, refused, showRows, unmountAll } from '../../test/paymentSheet';
import type { Transaction, TransactionExplanation } from '../../types';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => false }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const api = jest.mocked(endpoints.transactionsApi);
const people = jest.mocked(endpoints.peopleApi);
const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});

beforeEach(() => { jest.clearAllMocks(); answerPlainly(endpoints); });
afterEach(unmountAll);

const show = (over: Partial<Transaction> = {}, share?: number) => {
  const t = aPayment({ id: 'p', merchant: 'sample shop', description: 'UPI-SAMPLE SHOP-PAY', version: 1, ...over });
  const drawn = showRows([t], share);
  openRow('p');
  return { t, ...drawn };
};
const why = (over: Partial<TransactionExplanation>): TransactionExplanation => ({ decisionSource: 'RULE', summary: 'Because.', evidence: [], ...over });

describe('the card', () => {
  it('names the payment, its day, its account and the exact amount', () => {
    show({ amount: 450.5 });
    const card = within(screen.getByTestId('payment-card'));
    expect(card.getByText('Sample Shop')).toBeTruthy();
    expect(card.getByText('Fri, 25 December 2026, HDFC Savings')).toBeTruthy();
    expect(card.getByText('-₹450.50')).toBeTruthy();
  });

  it('shows money in with a plus', () => {
    show({ amount: 52000, type: 'INCOME' });
    expect(screen.getByText('+₹52,000.00')).toBeTruthy();
  });

  it('shows the foreign amount, or only that it was international, and nothing for a domestic one', () => {
    show({ international: true, foreignCurrency: 'USD', foreignAmount: 12.5 });
    expect(screen.getByText('USD 12.50, International')).toBeTruthy();
    unmountAll();
    show({ international: true });
    expect(screen.getByText('International')).toBeTruthy();
    unmountAll();
    show();
    expect(screen.queryByText(/International/)).toBeNull();
  });

  it("shows the person's own share, in paise", () => {
    show({}, 150.25);
    expect(screen.getByText('Your share ₹150.25')).toBeTruthy();
  });

  it("asks for a logo only by the address the server chose, and never for a person", () => {
    const looked = (over: Partial<Transaction>) => {
      show(over);
      const found = screen.UNSAFE_queryAllByType(MerchantLogo)[0];
      const url = found && logoDevUrl((found.props.domain ?? null) as string | null, 64, 'test-token');
      unmountAll();
      return url ?? null;
    };
    expect(looked({ merchant: '', description: 'UPI/DR/SAMPLE SHOP', logoDomain: null })).toBeNull();
    expect(looked({ merchant: 'Swiggy', logoDomain: 'swiggy.com' })).toContain('img.logo.dev/swiggy.com?');
    expect(looked({ merchant: 'Swiggy', counterpartyType: 'PERSON', logoDomain: 'swiggy.com' })).toBeNull();
  });
});

describe('what can be done', () => {
  const MAIN = ['Edit', 'Split', 'Transfer', 'Not a transfer', 'Ask Fyn'];
  const offered = () => MAIN.filter((name) => button(name));

  it('offers Edit and Transfer on an ordinary payment', async () => {
    show();
    await waitFor(() => expect(people.billSplit).toHaveBeenCalled());
    expect(offered()).toEqual(['Edit', 'Transfer']);
  });

  it('offers Split only when the server says it can be', async () => {
    people.billSplit.mockResolvedValue({ canSplit: true, mode: null, parts: [] } as never);
    show();
    expect(await screen.findByRole('button', { name: 'Split' })).toBeTruthy();
    unmountAll();
    people.billSplit.mockResolvedValue({ canSplit: false, mode: null, parts: [] } as never);
    show();
    await act(async () => {});
    expect(offered()).toEqual(['Edit', 'Transfer']);
  });

  it('offers Not a transfer on a matched one, and neither on a duplicate', () => {
    show({ reconciliationStatus: 'TRANSFER' });
    expect(offered()).toEqual(['Edit', 'Not a transfer']);
    unmountAll();
    show({ reconciliationStatus: 'DUPLICATE' });
    expect(offered()).toEqual(['Edit']);
  });

  it('asks Fyn about its category in its month, once the sheet has gone', async () => {
    jest.mocked(endpoints.entitlementsApi.mine).mockResolvedValue({ planCode: 'PLUS', features: { FYN_CHAT: true, FYN_ANSWERS: true } } as never);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Ask Fyn' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Fyn', expect.objectContaining({
      ask: expect.objectContaining({ text: 'How much went to Dining in December 2026?' }),
    })));
  });

  it.each([
    ['money in', { type: 'INCOME' }], ['a transfer', { reconciliationStatus: 'TRANSFER' }], ['no category', { categoryId: null }],
  ])('does not offer Ask Fyn for %s', async (_, over) => {
    jest.mocked(endpoints.entitlementsApi.mine).mockResolvedValue({ planCode: 'PLUS', features: { FYN_CHAT: true, FYN_ANSWERS: true } } as never);
    show(over as Partial<Transaction>);
    await act(async () => {});
    expect(button('Ask Fyn')).toBeNull();
  });
});

describe('something to answer', () => {
  it('asks whether the category is right, only when it waits', () => {
    show({ needsCategoryReview: true });
    expect(screen.getByText('Is Dining right for this payment?')).toBeTruthy();
    expect(button('Yes')).toBeTruthy();
    expect(button('Choose another')).toBeTruthy();
    unmountAll();
    show();
    expect(screen.queryByText(/right for this payment/)).toBeNull();
  });

  it('asks which category when there is none, with no Yes', () => {
    show({ needsCategoryReview: true, categoryId: null as never, categoryName: '' });
    expect(screen.getByText('Which category is this payment?')).toBeTruthy();
    expect(button('Yes')).toBeNull();
    press('Choose a category');
    expect(screen.getByLabelText('Search categories')).toBeTruthy();
  });

  it('says nothing of Reviewed or Categorized', () => {
    show({ categoryManuallySet: true });
    expect(screen.queryByText(/Reviewed|Categorized/)).toBeNull();
  });

  it('opens what the bank changed', async () => {
    api.correctionHistory.mockResolvedValue([]);
    show({ pendingBankCorrection: true });
    expect(screen.getByText('The bank reported a different value for this payment.')).toBeTruthy();
    press('See what changed');
    expect(await screen.findByText('Bank correction')).toBeTruthy();
  });
});

describe('with this payee', () => {
  const totals = someTotals({
    count: 12, spending: 4520, received: 0,
    buckets: [{ period: '2026-11', spending: 1520, received: 0, categories: [] }, { period: '2026-12', spending: 3000, received: 0, categories: [] }] as never,
  });

  it("says how many and how much, from the server's totals for that payee", async () => {
    api.summary.mockResolvedValue(totals);
    show();
    expect(await screen.findByText('12 payments, ₹4,520 spent')).toBeTruthy();
    expect(api.summary).toHaveBeenCalledWith({ payeeOf: 'p' }, 'month');
    expect(screen.getAllByTestId(/^payee-month-/, { includeHiddenElements: true })).toHaveLength(2);
    // In one line under the first bar: a month at the far edge sat under no bar when there were only a few.
    expect(screen.getByText('Nov 2026 to Dec 2026', { includeHiddenElements: true })).toBeTruthy();
  });

  it('says what was received for money in', async () => {
    api.summary.mockResolvedValue({ ...totals, spending: 0, received: 900 });
    show({ type: 'INCOME' });
    expect(await screen.findByText('12 payments, ₹900 received')).toBeTruthy();
  });

  it('gives no amount when none of them is counted', async () => {
    api.summary.mockResolvedValue({ ...totals, spending: 0 });
    show({ reconciliationStatus: 'TRANSFER' });
    expect(await screen.findByText('12 payments')).toBeTruthy();
  });

  it('is not there for one payment, no payee, or a failed request', async () => {
    for (const answer of [Promise.resolve(someTotals({ count: 1 })), Promise.resolve(someTotals({ count: 0 })), Promise.reject(new Error('down'))]) {
      api.summary.mockReturnValue(answer);
      show();
      await act(async () => {});
      expect(screen.queryByText('With this payee')).toBeNull();
      unmountAll();
    }
  });

  it("shows that payee's payments", async () => {
    api.summary.mockResolvedValue(totals);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'See all payments to Sample Shop' }));
    expect(mockNavigate).toHaveBeenCalledWith('Transactions', { filters: expect.objectContaining({ payeeOf: 'p', incoming: false, label: 'Payments to Sample Shop' }) });
    await isClosed();
  });
});

describe('from your bank', () => {
  const copy = jest.mocked(Clipboard.setStringAsync);

  it('shows the text and the reference in full, each with Copy', async () => {
    show({ referenceNumber: 'REF000000001' });
    expect(screen.getByText('UPI-SAMPLE SHOP-PAY')).toBeTruthy();
    expect(screen.getByText('REF000000001')).toBeTruthy();
    press('Copy what the bank wrote');
    await waitFor(() => expect(copy).toHaveBeenCalledWith('UPI-SAMPLE SHOP-PAY'));
    expect(await screen.findByText('Copied')).toBeTruthy();
    copy.mockRejectedValueOnce(new Error('no'));
    press('Copy the bank reference');
    expect(await screen.findByText("Couldn't copy")).toBeTruthy();
  });

  it('shows a balance to the paisa, below zero and at zero too', () => {
    show({ balanceAfter: 24361.97 });
    expect(screen.getByText('₹24,361.97')).toBeTruthy();
    unmountAll();
    show({ balanceAfter: -250 });
    expect(screen.getByText('-₹250.00')).toBeTruthy();
    unmountAll();
    show({ balanceAfter: 0 });
    expect(screen.getByText('₹0.00')).toBeTruthy();
  });

  it('shows the method, that it repeats, and what a card instalment means', () => {
    show({ paymentMethod: 'UPI', recurring: true, cardInstalment: true });
    expect(screen.getByLabelText('Paid by, UPI')).toBeTruthy();
    expect(screen.getByLabelText('Repeats, Every month')).toBeTruthy();
    expect(screen.getByText(/A monthly instalment on an earlier card purchase/)).toBeTruthy();
  });

  it('leaves out every fact it does not have', () => {
    show({ description: '' });
    for (const label of ['Bank reference', 'Balance after', 'Paid by', 'Repeats', 'Tags', 'Notes']) expect(screen.queryByText(label)).toBeNull();
    expect(screen.queryByText(/monthly instalment/)).toBeNull();
    expect(button('Copy what the bank wrote')).toBeNull();
    expect(screen.getByText('Nothing')).toBeTruthy();
  });

  const source = { available: true, sourceLabel: 'CSV_IMPORT' as const, statementDeleted: false, statementImportId: 's', fileName: 'dec.csv', rowPosition: 4, importedAt: null, accountName: null, statementPeriodStart: null, statementPeriodEnd: null };
  it.each([
    ['its name', { ...source, displayTitle: 'HDFC Savings ••1234', displaySubtitle: 'Dec 2026 statement' }, 'HDFC Savings ••1234, Dec 2026 statement'],
    ['the file, without a name', source, 'dec.csv'],
    ['that it was deleted', { ...source, available: false, statementDeleted: true }, 'The statement this came from was deleted.'],
    ['that it is not known', { ...source, available: false }, 'Fynora has no record of which statement this came from.'],
    ['that there is none', { ...source, available: false, sourceLabel: 'MANUAL' as const }, 'Not from a statement.'],
  ])('says which statement it came from: %s', async (_, answer, words) => {
    api.source.mockResolvedValue(answer);
    show();
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('says so when the statement could not be read, and asks again', async () => {
    api.source.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("Couldn't load which statement this came from.")).toBeTruthy();
    press('Try again');
    expect(await screen.findByText('Not from a statement.')).toBeTruthy();
  });

  it('shows notes and tags', () => {
    show({ notes: 'for the team', tags: ['work', 'lunch'] });
    expect(screen.getByText('for the team')).toBeTruthy();
    expect(screen.getByText('work, lunch')).toBeTruthy();
  });
});

describe('a refund', () => {
  const REFUND: Partial<Transaction> = { type: 'INCOME', amount: 280, date: '2026-10-31', reconciliationStatus: 'REFUND' };
  const purchase = { id: 'buy', label: 'Exampletrip', date: '2026-10-11', amount: 421 };

  it('says what it was for, and opens that in the same sheet', async () => {
    api.explanation.mockResolvedValue(why({ refund: { purchase } }));
    api.search.mockResolvedValue(aPage([aPayment({ id: 'buy', merchant: 'exampletrip', description: 'EXAMPLETRIP', amount: 421, date: '2026-10-11' })]) as never);
    show(REFUND);
    fireEvent.press(await screen.findByRole('button', { name: /Refund for Exampletrip, 11 Oct/ }));
    expect(await screen.findByText('-₹421.00')).toBeTruthy();
    expect(screen.getByText('a window is open')).toBeTruthy();
  });

  it('stays, and says so, when the purchase is not there', async () => {
    api.explanation.mockResolvedValue(why({ refund: { purchase } }));
    api.search.mockResolvedValue(aPage([]) as never);
    show(REFUND);
    fireEvent.press(await screen.findByRole('button', { name: /Refund for Exampletrip/ }));
    expect(await screen.findByText(/couldn't/i)).toBeTruthy();
    expect(screen.getByText('+₹280.00')).toBeTruthy();
  });

  it('takes the link off, and reads the refund again', async () => {
    api.explanation.mockResolvedValueOnce(why({ refund: { purchase } })).mockResolvedValue(why({ refund: { unlinkedByYou: true, lowersSpending: true } }));
    api.unlinkRefund.mockResolvedValue(aPayment({ id: 'p', ...REFUND, reconciliationStatus: 'OK', version: 2 } as never));
    show(REFUND);
    fireEvent.press(await screen.findByRole('button', { name: 'Not this purchase' }));
    expect(await screen.findByText('Not linked to a purchase')).toBeTruthy();
    expect(button('Transfer')).toBeTruthy();
  });

  it('does not open the purchase over a sheet that was closed in the meantime', async () => {
    let arrive: (v: unknown) => void = () => {};
    api.explanation.mockResolvedValue(why({ refund: { purchase } }));
    api.search.mockReturnValue(new Promise((r) => { arrive = r; }) as never);
    show(REFUND);
    fireEvent.press(await screen.findByRole('button', { name: /Refund for Exampletrip/ }));
    press('Close');
    await act(async () => arrive(aPage([aPayment({ id: 'buy', amount: 421 })])));
    await isClosed();
  });

  it('opens what it counts as, with its choices, from More choices', async () => {
    api.explanation.mockResolvedValueOnce(why({ refund: { purchase } })).mockResolvedValue(why({ refund: { unlinkedByYou: true } }));
    api.unlinkRefund.mockResolvedValue(aPayment({ id: 'p', ...REFUND, reconciliationStatus: 'OK', version: 2 } as never));
    jest.mocked(endpoints.inflowApi.countsAs).mockResolvedValue({
      flowClass: 'UNRESOLVED', flowReason: 'PERSON_INFLOW', kind: null, appliedBy: null, choosable: true, notChoosableReason: null,
      senderAvailable: false, senderLabel: null, senderRowCount: 0, summary: 'Not counted yet',
    } as never);
    jest.mocked(endpoints.inflowApi.kinds).mockResolvedValue([{ id: 'k', name: 'Family support', countsAsIncome: true, builtIn: 'FAMILY_SUPPORT' }] as never);
    show(REFUND);
    fireEvent.press(await screen.findByRole('button', { name: 'Not this purchase' }));
    await screen.findByText('Not counted yet');
    expect(screen.queryByText('Family support')).toBeNull();
    fireEvent.press(await screen.findByRole('button', { name: 'More choices' }));
    expect(await screen.findByText('Family support')).toBeTruthy();
  });

  it('shows no refund part, and no error, when it could not be read', async () => {
    api.explanation.mockRejectedValue(new Error('offline'));
    show(REFUND);
    await act(async () => {});
    expect(screen.queryByText(/Refund for|Not linked/)).toBeNull();
  });
});

it('names what it was matched with', async () => {
  api.explanation.mockResolvedValue(why({ reconciliation: { status: 'TRANSFER', matchedTransactionId: 'x', summary: 'Moved to ICICI Card.', evidence: ['Same amount'] } }));
  show({ reconciliationStatus: 'TRANSFER' });
  expect(await screen.findByText('Moved to ICICI Card.')).toBeTruthy();
  expect(screen.getByText('Same amount')).toBeTruthy();
});

describe('moving between payments', () => {
  const three = ['a', 'b', 'c'].map((id, i) => aPayment({ id, merchant: `shop ${id}`, description: `Shop ${id}`, amount: 10 + i }));

  it("follows the list, says where it is, and stops at the ends", () => {
    showRows(three);
    openRow('b');
    expect(screen.getByText('2 of 120')).toBeTruthy();
    press('Next payment');
    expect(screen.getByText('-₹12.00')).toBeTruthy();
    expect(button('Next payment')).toBeDisabled();
    press('Previous payment');
    press('Previous payment');
    expect(screen.getByText('-₹10.00')).toBeTruthy();
    expect(button('Previous payment')).toBeDisabled();
  });

  it('stays open when it leaves the list', () => {
    const { rows } = showRows(three);
    openRow('b');
    rows([three[0], three[2]]);
    expect(screen.getByText('-₹11.00')).toBeTruthy();
    expect(button('Next payment')).toBeDisabled();
    expect(screen.queryByText(/of 120/)).toBeNull();
  });

  it('closes, and says so, when it was deleted elsewhere', async () => {
    api.explanation.mockRejectedValue(refused(404, 'NOT_FOUND'));
    showRows(three);
    openRow('b');
    expect(await screen.findByText('This payment is no longer here.')).toBeTruthy();
    await isClosed();
  });

  it('does not take any other failure for a deletion', async () => {
    api.explanation.mockRejectedValue(refused(404, 'GEN_001'));
    showRows(three);
    openRow('b');
    await act(async () => {});
    expect(screen.getByText('a window is open')).toBeTruthy();
  });
});

describe('deleting', () => {
  const ask = () => { press('Delete'); return alert.mock.calls.at(-1)!; };

  it("asks first, naming the account whose balance may change", () => {
    show();
    const [title, text] = ask();
    expect(title).toBe('Delete this payment from Fynora?');
    expect(text).toBe("Your HDFC Savings balance in Fynora may change. Nothing changes at your bank. This can't be undone.");
    expect(api.remove).not.toHaveBeenCalled();
  });

  it('can neither be left nor pressed while it runs, then closes', async () => {
    let done: () => void = () => {};
    api.remove.mockReturnValue(new Promise<void>((r) => { done = r; }) as never);
    show();
    ask();
    await act(async () => { void answerAlert(alert, 'Delete'); });
    for (const name of ['Close', 'Edit', 'Transfer', 'Change category', 'Why this category?', 'Deleting…']) expect(button(name)).toBeDisabled();
    fireEvent.press(screen.getByTestId('sheet-backdrop', { includeHiddenElements: true }));
    expect(screen.getByText('a window is open')).toBeTruthy();
    await act(async () => done());
    await isClosed();
    expect(screen.getByText('Deleted Sample Shop.')).toBeTruthy();
    expectHaptics({ impact: 1, success: 1 });
  });

  it('says on the screen that one failed when its sheet is not open', async () => {
    api.remove.mockRejectedValue(new Error('down'));
    showRows([aPayment({ id: 'p' })]);
    fireEvent(screen.getByTestId('row-p'), 'longPress');
    await act(async () => { void answerAlert(alert, 'Delete'); });
    expect(screen.getByText("Couldn't delete this payment. Try again.")).toBeTruthy();
    expectHaptics({ impact: 1, error: 1 });
  });

  it('counts one already gone as deleted', async () => {
    api.remove.mockRejectedValue(refused(404, 'NOT_FOUND'));
    show();
    ask();
    await act(async () => { void answerAlert(alert, 'Delete'); });
    await isClosed();
    expect(screen.getByText('Deleted Sample Shop.')).toBeTruthy();
  });

  it('stays, and says so, when it fails', async () => {
    api.remove.mockRejectedValue(new Error('down'));
    show();
    ask();
    await act(async () => { void answerAlert(alert, 'Delete'); });
    expect(await screen.findByText("Couldn't delete this payment. Try again.")).toBeTruthy();
    expect(button('Delete')).toBeEnabled();
    expect(button('Close')).toBeEnabled();
  });
});

it('undoes a transfer in place, locked while it runs', async () => {
  let done: (t: Transaction) => void = () => {};
  api.unmarkTransfer.mockReturnValue(new Promise((r) => { done = r; }));
  const { t } = show({ reconciliationStatus: 'TRANSFER' });
  press('Not a transfer');
  expect(button('Close')).toBeDisabled();
  expect(button('Delete')).toBeDisabled();
  await act(async () => done({ ...t, reconciliationStatus: 'OK', version: 2 }));
  expect(button('Transfer')).toBeEnabled();
  expect(screen.getByText('a window is open')).toBeTruthy();
});

it('says so when a transfer could not be undone', async () => {
  api.unmarkTransfer.mockRejectedValue(new Error('down'));
  show({ reconciliationStatus: 'TRANSFER' });
  press('Not a transfer');
  expect(await screen.findByText("Couldn't change this. Try again.")).toBeTruthy();
  expect(button('Not a transfer')).toBeEnabled();
});

it('goes in the order of the design', async () => {
  api.summary.mockResolvedValue(someTotals({ count: 3, spending: 900 }));
  people.billSplit.mockResolvedValue({ canSplit: true, mode: null, parts: [] } as never);
  show({ needsCategoryReview: true, notes: 'a note' });
  await screen.findByText('With this payee');
  await screen.findByText('With people');
  const words = screen.UNSAFE_getAllByType(Text).map((n) => [n.props.children].flat().join(''));
  const order = ['Sample Shop', 'Edit', 'Is Dining right for this payment?', 'Why this category?', 'With this payee', 'With people', 'From your bank', 'a note', 'Delete'];
  const at = order.map((w) => words.indexOf(w));
  expect(at).not.toContain(-1);
  expect([...at].sort((x, y) => x - y)).toEqual(at);
});
