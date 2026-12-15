import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { insightsApi, peopleApi, transactionsApi, type BillOption } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import type { Transaction } from '../../types';
import { BillPickerSheet } from './BillPickerSheet';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { link: jest.fn(), linkAll: jest.fn(), suggestions: jest.fn(), addSplitRule: jest.fn(), addEntry: jest.fn(), settle: jest.fn(), linkable: jest.fn(), billShares: jest.fn() },
  insightsApi: { acknowledge: jest.fn() },
  transactionsApi: { search: jest.fn(), updateCategory: jest.fn() },
  inflowApi: { setChoice: jest.fn() },
}));
jest.mock('../../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const link = peopleApi.link as jest.Mock;
const linkAll = peopleApi.linkAll as jest.Mock;
const suggestions = peopleApi.suggestions as jest.Mock;
const addSplitRule = peopleApi.addSplitRule as jest.Mock;
const acknowledge = insightsApi.acknowledge as jest.Mock;
const search = transactionsApi.search as jest.Mock;
const linkable = peopleApi.linkable as jest.Mock;
const billShares = peopleApi.billShares as jest.Mock;

const rentOct: BillOption = { billId: 'b-oct', category: 'Rent', payeeLabel: 'Sample Owner', date: '2026-10-01', amount: 36000, remaining: 36000 };
const rentSep: BillOption = { billId: 'b-sep', category: 'Rent', payeeLabel: 'Sample Owner', date: '2026-09-01', amount: 36000, remaining: 36000 };
const credit = { txnId: 'c-1', label: 'Flatmate A', amount: 9000, date: '2026-10-04' };

function txn(overrides: Partial<Transaction>): Transaction {
  return {
    id: 't', accountId: 'a', categoryId: 'cat', categoryName: 'Food', date: '2026-10-02', description: 'SAMPLE CAFE',
    merchant: 'sample cafe', paymentMethod: 'UPI', amount: 1200, type: 'EXPENSE', tags: [], notes: null,
    reconciliationStatus: 'OK', recurring: false, needsCategoryReview: false, pendingBankCorrection: false,
    categoryManuallySet: false, counterpartyType: 'BUSINESS', international: false,
    ...overrides,
  } as Transaction;
}

let client: QueryClient;

function show(props: { options?: BillOption[] | null } = {}) {
  const onClose = jest.fn();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <BillPickerSheet mode="bill" credit={credit} options={[rentOct, rentSep]} onClose={onClose} {...props} />
    </QueryClientProvider>,
  );
  return { onClose };
}

// How the server refuses an answer it cannot keep: an answered error with its own sentence.
const refused = (message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status: 422, data: { message, errorCode: 'TXN_007' } },
});

const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  link.mockReset().mockResolvedValue({ creditId: 'c-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-04', amount: 9000, fromRule: false });
  linkAll.mockReset();
  suggestions.mockReset().mockResolvedValue({ items: [], expected: [] });
  addSplitRule.mockReset().mockResolvedValue({});
  acknowledge.mockReset().mockResolvedValue(undefined);
  search.mockReset().mockResolvedValue({ content: [], page: 0, size: 30, totalElements: 0, totalPages: 0 });
  // An older server has no such endpoint: the list is then as the search returned it.
  linkable.mockReset().mockRejectedValue(Object.assign(new Error('Not Found'), { isAxiosError: true, response: { status: 404 } }));
  // No earlier link between the pair: the share amount is all new.
  billShares.mockReset().mockResolvedValue([]);
  (invalidateFinancialData as jest.Mock).mockReset();
});

describe('BillPickerSheet: which bill', () => {
  it('lists the bills in the order given, the first one chosen, and links it', async () => {
    show();
    expect(screen.getByText('Share of which bill?')).toBeTruthy();
    expect(screen.getByText('₹9,000 from Flatmate A · 4 Oct')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rent, 1 Oct, Sample Owner, ₹36,000' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'Rent, 1 Sep, Sample Owner, ₹36,000' }).props.accessibilityState).toMatchObject({ selected: false });
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
    await waitFor(() => expect(invalidateFinancialData).toHaveBeenCalled());
    expect(await screen.findByText('Linked.')).toBeTruthy();
    expect(screen.getByText('Your share of the 1 Oct Rent is now ₹27,000.')).toBeTruthy();
  });

  it('links the bill the user picks instead', async () => {
    show();
    press('Rent, 1 Sep, Sample Owner, ₹36,000');
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Sep Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-sep', undefined));
  });

  it('asks "every month?" in place when the server now suggests it for this credit', async () => {
    suggestions.mockResolvedValue({
      items: [{
        kind: 'EVERY_MONTH', ackKey: 'vpa:flatmate.a|cat', txnId: 'c-1', relatedTxnId: 'b-oct', personKey: 'vpa:flatmate.a',
        label: 'Flatmate A', amount: 9000, date: '2026-10-04', category: 'Rent', bills: [], owed: null,
      }],
      expected: [],
    });
    const { onClose } = show();
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Oct Rent');
    expect(await screen.findByText('Flatmate A sent a share in other months too. Link their Rent shares every month?')).toBeTruthy();
    press('Every month');
    await waitFor(() => expect(addSplitRule).toHaveBeenCalledWith('c-1', 'b-oct'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('"Just this one" is remembered, so it is not asked again', async () => {
    suggestions.mockResolvedValue({
      items: [{
        kind: 'EVERY_MONTH', ackKey: 'vpa:flatmate.a|cat', txnId: 'c-1', relatedTxnId: 'b-oct', personKey: 'vpa:flatmate.a',
        label: 'Flatmate A', amount: 9000, date: '2026-10-04', category: 'Rent', bills: [], owed: null,
      }],
      expected: [],
    });
    const { onClose } = show();
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Oct Rent');
    const refreshed = jest.spyOn(client, 'invalidateQueries');
    fireEvent.press(await screen.findByRole('button', { name: 'Just this one: Flatmate A' }));
    await waitFor(() => expect(acknowledge).toHaveBeenCalledWith('EVERY_MONTH', 'vpa:flatmate.a|cat'));
    expect(onClose).toHaveBeenCalled();
    // Insights shows the same question: it goes there too, once the server has the answer.
    await waitFor(() => expect(refreshed).toHaveBeenCalledWith({ queryKey: ['insight-acknowledgements'] }));
  });

  it('says why, in the server\'s words, when the server refuses the link', async () => {
    link.mockRejectedValueOnce(refused('Nothing is left of this bill or this payment to link.'));
    show();
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Oct Rent');
    expect(await screen.findByText('Nothing is left of this bill or this payment to link.')).toBeTruthy();
  });

  it('says so when linking fails, and stays open to try again', async () => {
    link.mockRejectedValueOnce(new Error('offline'));
    const { onClose } = show();
    await screen.findByLabelText('Share amount (₹)');
    press('Link to 1 Oct Rent');
    expect(await screen.findByText("We couldn't link it. Please try again.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(invalidateFinancialData).not.toHaveBeenCalled();
  });

  it('looks up the expenses two weeks either side when it is given no bills', async () => {
    search.mockResolvedValue({
      content: [txn({ id: 'e-1', date: '2026-10-02' }), txn({ id: 'e-2', date: '2026-10-10', categoryName: 'Travel', merchant: 'sample cabs', description: 'SAMPLE CABS' })],
      page: 0, size: 50, totalElements: 2, totalPages: 1,
    });
    show({ options: null });
    await waitFor(() => expect(search).toHaveBeenCalledWith(expect.objectContaining({
      type: 'EXPENSE', dateFrom: '2026-09-20', dateTo: '2026-10-18',
    })));
    expect(await screen.findByRole('button', { name: /^Food, 2 Oct/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Travel, 10 Oct/ })).toBeTruthy();
  });

  it('never offers a transfer, refund or reversal: it is not spending, and the server refuses it', async () => {
    search.mockResolvedValue({
      content: [
        txn({ id: 'e-1', date: '2026-10-02' }),
        txn({ id: 'tr', date: '2026-10-03', categoryName: 'Transfer', reconciliationStatus: 'TRANSFER' }),
        txn({ id: 'rv', date: '2026-10-05', categoryName: 'Rent', reconciliationStatus: 'REVERSAL' }),
      ],
      page: 0, size: 50, totalElements: 3, totalPages: 1,
    });
    show({ options: null });
    expect(await screen.findByRole('button', { name: /^Food, 2 Oct/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Transfer, 3 Oct/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Rent, 5 Oct/ })).toBeNull();
  });

  it('"Something else" searches every expense and links the one picked', async () => {
    search.mockResolvedValue({
      content: [txn({ id: 'dep', date: '2026-03-01', categoryName: 'Rent', amount: 72000, merchant: 'sample owner', description: 'DEPOSIT' })],
      page: 0, size: 30, totalElements: 1, totalPages: 1,
    });
    show();
    press('Something else');
    fireEvent.changeText(screen.getByLabelText('Search your payments'), 'deposit');
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'EXPENSE', keyword: 'deposit' })));
    fireEvent.press(await screen.findByRole('button', { name: /^Rent, 1 Mar/ }));
    press('Link to 1 Mar Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'dep', undefined));
  });
});

describe('BillPickerSheet: only what the link can take', () => {
  it('leaves out a bill the link would refuse, and links one it can take', async () => {
    search.mockResolvedValue({
      content: [txn({ id: 'e-1', date: '2026-10-02' }), txn({ id: 'lent', date: '2026-10-03', categoryName: 'Travel' })],
      page: 0, size: 50, totalElements: 2, totalPages: 1,
    });
    linkable.mockResolvedValue([{ id: 'e-1', remaining: 700 }, { id: 'c-1', remaining: 9000 }]);
    show({ options: null });
    expect(await screen.findByRole('button', { name: /^Food, 2 Oct/ })).toBeTruthy();
    expect(linkable).toHaveBeenCalledWith(expect.arrayContaining(['e-1', 'lent']));
    expect(screen.queryByRole('button', { name: /^Travel, 3 Oct/ })).not.toBeOnTheScreen();
    press('Link to 2 Oct Food');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'e-1', undefined));
  });

  it('searching leaves out what the link would refuse too', async () => {
    search.mockResolvedValue({
      content: [txn({ id: 'dep', date: '2026-03-01', categoryName: 'Rent', amount: 72000 }), txn({ id: 'gone', date: '2026-03-02', categoryName: 'Travel' })],
      page: 0, size: 30, totalElements: 2, totalPages: 1,
    });
    linkable.mockResolvedValue([{ id: 'dep', remaining: 72000 }]);
    show();
    press('Something else');
    fireEvent.changeText(screen.getByLabelText('Search your payments'), 'deposit');
    expect(await screen.findByRole('button', { name: /^Rent, 1 Mar/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Travel, 2 Mar/ })).not.toBeOnTheScreen();
  });

  it('lists every result when the server cannot say what the link can take', async () => {
    search.mockResolvedValue({
      content: [txn({ id: 'e-1', date: '2026-10-02' }), txn({ id: 'e-2', date: '2026-10-03', categoryName: 'Travel' })],
      page: 0, size: 50, totalElements: 2, totalPages: 1,
    });
    show({ options: null });
    expect(await screen.findByRole('button', { name: /^Food, 2 Oct/ })).toBeTruthy();
    expect(await screen.findByRole('button', { name: /^Travel, 3 Oct/ })).toBeTruthy();
  });

  it('a credit with nothing left is not offered as a share', async () => {
    search.mockResolvedValue({
      content: [
        txn({ id: 'in-1', type: 'INCOME', date: '2026-10-04', counterpartyType: 'PERSON', merchant: 'flatmate a', amount: 9000, categoryName: 'Rent' }),
        txn({ id: 'in-used', type: 'INCOME', date: '2026-10-05', counterpartyType: 'PERSON', merchant: 'flatmate b', amount: 4000, categoryName: 'Gifts' }),
      ],
      page: 0, size: 50, totalElements: 2, totalPages: 1,
    });
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <BillPickerSheet mode="credit" bill={{ txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' }} onClose={jest.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('checkbox', { name: /^Rent, 4 Oct/ })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^Gifts, 5 Oct/ })).not.toBeOnTheScreen();
  });
});

describe('BillPickerSheet: who paid a share', () => {
  const bill = { txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' };
  function showCredit() {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <BillPickerSheet mode="credit" bill={bill} onClose={jest.fn()} />
      </QueryClientProvider>,
    );
  }
  const found = (content: Transaction[]) => search.mockResolvedValue({ content, page: 0, size: 50, totalElements: content.length, totalPages: 1 });
  const fromPerson = (id: string, date: string, amount: number, who: string) =>
    txn({ id, type: 'INCOME', date, counterpartyType: 'PERSON', merchant: who, description: `UPI ${who.toUpperCase()}`, amount, categoryName: 'Rent' });
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });
  const state = (name: RegExp) => box(name).props.accessibilityState;

  it('lists money from people two weeks either side of the bill, the nearest ticked, and one tap links it', async () => {
    found([
      fromPerson('in-1', '2026-10-04', 9000, 'flatmate a'),
      txn({ id: 'in-2', type: 'INCOME', date: '2026-10-05', counterpartyType: 'BUSINESS', merchant: 'sample employer', amount: 50000, categoryName: 'Salary' }),
    ]);
    showCredit();
    expect(screen.getByText('Who paid a share?')).toBeTruthy();
    await waitFor(() => expect(search).toHaveBeenCalledWith(expect.objectContaining({
      type: 'INCOME', dateFrom: '2026-09-17', dateTo: '2026-10-15',
    })));
    await screen.findByRole('checkbox', { name: /^Rent, 4 Oct/ });
    expect(state(/^Rent, 4 Oct/)).toMatchObject({ checked: true });
    expect(screen.queryByRole('checkbox', { name: /^Salary/ })).toBeNull();
    press('Link 4 Oct ₹9,000');
    await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', undefined));
    expect(linkAll).not.toHaveBeenCalled();
  });

  it('links several in one go, in the order shown, with a running total, and asks nothing more', async () => {
    found([fromPerson('in-2', '2026-10-05', 12000, 'flatmate b'), fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]);
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }]);
    linkAll.mockResolvedValue([
      { creditId: 'in-1', billId: 'b-oct', label: 'flatmate a', date: '2026-10-02', amount: 9000, fromRule: false },
      { creditId: 'in-2', billId: 'b-oct', label: 'flatmate b', date: '2026-10-05', amount: 12000, fromRule: false },
    ]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate b/i });
    expect(linkable).toHaveBeenCalledWith(expect.arrayContaining(['in-1', 'in-2', 'b-oct']));
    expect(state(/flatmate a/i)).toMatchObject({ checked: true });
    expect(state(/flatmate b/i)).toMatchObject({ checked: false });
    expect(screen.getByText('₹9,000 of ₹36,000 ticked')).toBeTruthy();
    fireEvent.press(box(/flatmate b/i));
    expect(screen.getByText('₹21,000 of ₹36,000 ticked')).toBeTruthy();
    press('Link 2 shares');
    await waitFor(() => expect(linkAll).toHaveBeenCalledWith('b-oct', ['in-1', 'in-2']));
    expect(link).not.toHaveBeenCalled();
    expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeTruthy();
    expect(suggestions).not.toHaveBeenCalled();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('once the bill is covered, the other boxes turn off; unticking turns them back on', async () => {
    found([
      fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
      fromPerson('in-2', '2026-10-03', 4000, 'flatmate b'),
      fromPerson('in-3', '2026-10-04', 3000, 'flatmate c'),
    ]);
    linkable.mockResolvedValue([
      { id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 4000 }, { id: 'in-3', remaining: 3000 }, { id: 'b-oct', remaining: 10000 },
    ]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate c/i });
    expect(screen.getByText('₹9,000 of ₹10,000 ticked')).toBeTruthy();
    fireEvent.press(box(/flatmate b/i));
    expect(screen.getByText('₹10,000 of ₹10,000 ticked')).toBeTruthy();
    expect(state(/flatmate c/i)).toMatchObject({ disabled: true });
    expect(state(/flatmate b/i)).toMatchObject({ disabled: false });
    fireEvent.press(box(/flatmate c/i));
    expect(state(/flatmate c/i)).toMatchObject({ checked: false });
    fireEvent.press(box(/flatmate a/i));
    expect(state(/flatmate c/i)).toMatchObject({ disabled: false });
    expect(screen.getByText('₹4,000 of ₹10,000 ticked')).toBeTruthy();
  });

  it('the done line counts from what was left when linking, though the figures refresh after', async () => {
    found([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'), fromPerson('in-2', '2026-10-05', 12000, 'flatmate b')]);
    linkable.mockResolvedValueOnce([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }])
      // Asked again once the link is in: what is left now.
      .mockResolvedValue([{ id: 'b-oct', remaining: 15000 }]);
    linkAll.mockResolvedValue([
      { creditId: 'in-1', billId: 'b-oct', label: 'flatmate a', date: '2026-10-02', amount: 9000, fromRule: false },
      { creditId: 'in-2', billId: 'b-oct', label: 'flatmate b', date: '2026-10-05', amount: 12000, fromRule: false },
    ]);
    // The real refresh: every money figure, the sheet's own question among them.
    (invalidateFinancialData as jest.Mock).mockImplementation(() => { void client.invalidateQueries({ queryKey: ['people'] }); });
    showCredit();
    fireEvent.press(await screen.findByRole('checkbox', { name: /flatmate b/i }));
    press('Link 2 shares');
    expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeTruthy();
    await waitFor(() => expect(linkable).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeTruthy();
  });

  it('a bill already all shared says so, ticks nothing and offers no link', async () => {
    found([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]);
    // The server leaves out a bill a link would refuse: here, one with nothing left.
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate a/i });
    expect(screen.getByText('Nothing is left of this bill to share.')).toBeTruthy();
    expect(state(/flatmate a/i)).toMatchObject({ checked: false, disabled: true });
    expect(screen.queryByRole('button', { name: /^Link/ })).toBeNull();
  });

  it('nothing ticked: no link button', async () => {
    found([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]);
    showCredit();
    fireEvent.press(await screen.findByRole('checkbox', { name: /flatmate a/i }));
    expect(screen.queryByRole('button', { name: /^Link/ })).toBeNull();
  });

  it('a refusal links none, says why in the server\'s words, and stays open', async () => {
    found([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'), fromPerson('in-2', '2026-10-03', 4000, 'flatmate b')]);
    linkAll.mockRejectedValue(refused('Nothing is left of this bill or this payment to link.'));
    showCredit();
    fireEvent.press(await screen.findByRole('checkbox', { name: /flatmate b/i }));
    press('Link 2 shares');
    expect(await screen.findByText('Nothing is left of this bill or this payment to link.')).toBeTruthy();
    expect(state(/flatmate a/i)).toMatchObject({ checked: true });
    expect(invalidateFinancialData).not.toHaveBeenCalled();
  });
});

describe('BillPickerSheet: choosing the share amount (Part 4)', () => {
  const field = () => screen.getByLabelText('Share amount (₹)');
  const retype = (text: string) => fireEvent.changeText(field(), text);

  it('starts at the most that fits: what is left of the credit, when less than the bill', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field().props.value).toBe('5000'));
    expect(linkable).toHaveBeenCalledWith(['c-1']);
    expect(screen.getByText('Up to ₹5,000 fits. Lower it if only part was a share.')).toBeOnTheScreen();
  });

  it('a lowered amount is the one linked', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field().props.value).toBe('5000'));
    retype('3,000.50');
    press('Link ₹3,000.50 to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', 3000.5));
  });

  it('typed back up to the most, the server keeps its own cap', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field().props.value).toBe('5000'));
    retype('5000.00');
    press('Link to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
  });

  it('what is left of the bill caps it when that is less than the credit', async () => {
    show({ options: [{ ...rentOct, remaining: 2400.5 }] });
    await waitFor(() => expect(field().props.value).toBe('2400.50'));
    expect(screen.getByText('Up to ₹2,400.50 fits. Lower it if only part was a share.')).toBeOnTheScreen();
  });

  it('more than fits, nothing, or not a figure: says so and the link stays off', async () => {
    show();
    await waitFor(() => expect(field().props.value).toBe('9000'));
    retype('9000.01');
    expect(screen.getByText('At most ₹9,000 fits.')).toBeOnTheScreen();
    for (const text of ['', '0', '12.345', 'abc']) {
      retype(text);
      expect(screen.getByText('Enter an amount, like 500.')).toBeOnTheScreen();
      press('Link to 1 Oct Rent');
    }
    expect(link).not.toHaveBeenCalled();
  });

  it('choosing another bill starts the amount again at what fits that one', async () => {
    show({ options: [rentOct, { ...rentSep, remaining: 2000 }] });
    await waitFor(() => expect(field().props.value).toBe('9000'));
    await screen.findByLabelText('Share amount (₹)');
    retype('100');
    fireEvent.press(screen.getByRole('button', { name: /^Rent, 1 Sep/ }));
    await waitFor(() => expect(field().props.value).toBe('2000'));
  });

  it('a credit with nothing left says so, with no field and no link', async () => {
    linkable.mockResolvedValue([]);
    show();
    expect(await screen.findByText('Nothing is left of this money to share.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Share amount (₹)')).not.toBeOnTheScreen();
    press('Link to 1 Oct Rent');
    expect(link).not.toHaveBeenCalled();
  });

  describe('a pair already linked: the amount replaces that link', () => {
    const earlierLink = (creditId: string, amount: number, fromRule = false) =>
        ({ creditId, billId: 'b-oct', label: 'Flatmate A', date: '2026-10-04', amount, fromRule });

    it('starts at the pair\'s most in all, says a link is there, and the done line counts the replaced one', async () => {
      linkable.mockResolvedValue([{ id: 'c-1', remaining: 3000 }]);
      // A rule's share and another person's share are not this pair's own link: the server keeps them.
      billShares.mockResolvedValue([earlierLink('c-1', 6000), earlierLink('c-1', 400, true), earlierLink('c-9', 500)]);
      link.mockResolvedValue(earlierLink('c-1', 2000));
      show({ options: [{ ...rentOct, remaining: 29100 }] });
      await waitFor(() => expect(field().props.value).toBe('9000'));
      expect(billShares).toHaveBeenCalledWith('b-oct');
      expect(screen.getByText('₹6,000 is linked already. This amount replaces it; up to ₹9,000 fits.')).toBeOnTheScreen();
      retype('2000');
      press('Link ₹2,000 to 1 Oct Rent');
      await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', 2000));
      // 29,100 left, plus the 6,000 replaced, less the 2,000 linked now.
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹33,100.')).toBeOnTheScreen();
    });

    it('untouched, the server takes the most in all', async () => {
      linkable.mockResolvedValue([{ id: 'c-1', remaining: 3000 }]);
      billShares.mockResolvedValue([earlierLink('c-1', 6000)]);
      link.mockResolvedValue(earlierLink('c-1', 9000));
      show({ options: [{ ...rentOct, remaining: 30000 }] });
      await waitFor(() => expect(field().props.value).toBe('9000'));
      press('Link to 1 Oct Rent');
      await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹27,000.')).toBeOnTheScreen();
    });

    it('when the bill\'s links cannot be read, no field: the link takes as much as fits', async () => {
      billShares.mockRejectedValue(new Error('Network Error'));
      show();
      await waitFor(() => expect(billShares).toHaveBeenCalled());
      await waitFor(() => {
        press('Link to 1 Oct Rent');
        expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined);
      });
      expect(screen.queryByLabelText('Share amount (₹)')).not.toBeOnTheScreen();
    });
  });

  describe('who paid a share', () => {
    const bill = { txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' };
    const fromPerson = (id: string, date: string, amount: number, who: string) =>
      txn({ id, type: 'INCOME', date, counterpartyType: 'PERSON', merchant: who, description: `UPI ${who.toUpperCase()}`, amount, categoryName: 'Rent' });
    function showCredit(left = [{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }]) {
      search.mockResolvedValue({
        content: [fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'), fromPerson('in-2', '2026-10-03', 12000, 'flatmate b')],
        page: 0, size: 50, totalElements: 2, totalPages: 1,
      });
      linkable.mockResolvedValue(left);
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={client}>
          <BillPickerSheet mode="credit" bill={bill} onClose={jest.fn()} />
        </QueryClientProvider>,
      );
    }

    it('one ticked: the field, the running total follows it, and the lowered amount is linked', async () => {
      showCredit();
      await waitFor(() => expect(field().props.value).toBe('9000'));
      retype('4000');
      expect(screen.getByText('₹4,000 of ₹36,000 ticked')).toBeOnTheScreen();
      press('Link ₹4,000 of 2 Oct ₹9,000');
      await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', 4000));
    });

    it('several ticked: no field, each as much as fits', async () => {
      linkAll.mockResolvedValue([]);
      showCredit();
      await waitFor(() => expect(field().props.value).toBe('9000'));
      retype('4000');
      fireEvent.press(screen.getByRole('checkbox', { name: /flatmate b/i }));
      expect(screen.queryByLabelText('Share amount (₹)')).not.toBeOnTheScreen();
      expect(screen.getByText('₹21,000 of ₹36,000 ticked')).toBeOnTheScreen();
      press('Link 2 shares');
      await waitFor(() => expect(linkAll).toHaveBeenCalledWith('b-oct', ['in-1', 'in-2']));
    });

    it('one ticked, already linked to this bill: the amount is the pair\'s total, the running total only what is new', async () => {
      billShares.mockResolvedValue([{ creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 6000, fromRule: false }]);
      showCredit([{ id: 'in-1', remaining: 3000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 30000 }]);
      await waitFor(() => expect(field().props.value).toBe('9000'));
      expect(screen.getByText('₹3,000 of ₹30,000 ticked')).toBeOnTheScreen();
      retype('7000');
      expect(screen.getByText('₹1,000 of ₹30,000 ticked')).toBeOnTheScreen();
      press('Link ₹7,000 of 2 Oct ₹9,000');
      await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', 7000));
    });

    it('several ticked, one already linked: the done line counts the link it replaced', async () => {
      billShares.mockResolvedValue([{ creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 6000, fromRule: false }]);
      linkAll.mockResolvedValue([
        { creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 9000, fromRule: false },
        { creditId: 'in-2', billId: 'b-oct', label: 'Flatmate B', date: '2026-10-03', amount: 12000, fromRule: false },
      ]);
      showCredit([{ id: 'in-1', remaining: 3000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 30000 }]);
      await waitFor(() => expect(field().props.value).toBe('9000'));
      fireEvent.press(screen.getByRole('checkbox', { name: /flatmate b/i }));
      press('Link 2 shares');
      // 30,000 left, plus the 6,000 replaced, less 9,000 and 12,000.
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeOnTheScreen();
    });
  });
});
