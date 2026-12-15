import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { insightsApi, peopleApi, transactionsApi, type BillOption } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { BillPickerModal } from './BillPickerModal';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: { link: vi.fn(), linkAll: vi.fn(), suggestions: vi.fn(), addSplitRule: vi.fn(), addEntry: vi.fn(), settle: vi.fn(), linkable: vi.fn(), billShares: vi.fn() },
  insightsApi: { acknowledge: vi.fn() },
  transactionsApi: { search: vi.fn(), updateCategory: vi.fn() },
  inflowApi: { setChoice: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const link = vi.mocked(peopleApi.link);
const linkAll = vi.mocked(peopleApi.linkAll);
const suggestions = vi.mocked(peopleApi.suggestions);
const addSplitRule = vi.mocked(peopleApi.addSplitRule);
const acknowledge = vi.mocked(insightsApi.acknowledge);
const search = vi.mocked(transactionsApi.search);
const linkable = vi.mocked(peopleApi.linkable);
const billShares = vi.mocked(peopleApi.billShares);

const rentOct: BillOption = { billId: 'b-oct', category: 'Rent', payeeLabel: 'Sample Owner', date: '2026-10-01', amount: 36000, remaining: 36000 };
const rentSep: BillOption = { billId: 'b-sep', category: 'Rent', payeeLabel: 'Sample Owner', date: '2026-09-01', amount: 36000, remaining: 36000 };
const credit = { txnId: 'c-1', label: 'Flatmate A', amount: 9000, date: '2026-10-04' };
const everyMonth = {
  kind: 'EVERY_MONTH' as const, ackKey: 'vpa:flatmate.a|cat', txnId: 'c-1', relatedTxnId: 'b-oct', personKey: 'vpa:flatmate.a',
  label: 'Flatmate A', amount: 9000, date: '2026-10-04', category: 'Rent', bills: [], owed: null,
};

function txn(overrides: Partial<Transaction>): Transaction {
  return {
    id: 't', accountId: 'a', categoryId: 'cat', categoryName: 'Food', date: '2026-10-02', description: 'SAMPLE CAFE',
    merchant: 'sample cafe', amount: 1200, type: 'EXPENSE', counterpartyType: 'BUSINESS', reconciliationStatus: 'OK',
    ...overrides,
  } as Transaction;
}
const page = (content: Transaction[]) => ({ content, page: 0, size: 50, totalElements: content.length, totalPages: 1 });

let client: QueryClient;
function show(props: { options?: BillOption[] | null } = {}) {
  const onClose = vi.fn();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <BillPickerModal mode="bill" credit={credit} options={[rentOct, rentSep]} onClose={onClose} {...props} />
    </QueryClientProvider>,
  );
  return { onClose };
}

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const refused = (message: string) => Object.assign(new Error(message), { response: { status: 422, data: { message } } });

beforeEach(() => {
  link.mockReset().mockResolvedValue({ creditId: 'c-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-04', amount: 9000, fromRule: false });
  linkAll.mockReset();
  suggestions.mockReset().mockResolvedValue({ items: [], expected: [] });
  addSplitRule.mockReset().mockResolvedValue({} as never);
  acknowledge.mockReset().mockResolvedValue(undefined);
  search.mockReset().mockResolvedValue(page([]) as never);
  // An older server has no such endpoint: the list is then as the search returned it.
  linkable.mockReset().mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
  // No earlier link between the pair: the share amount is all new.
  billShares.mockReset().mockResolvedValue([]);
  refreshed.mockReset();
});

describe('BillPickerModal: which bill', () => {
  it('lists the bills in the order given, the first one chosen, and links it', async () => {
    show();
    expect(screen.getByRole('heading', { name: 'Share of which bill?' })).toBeInTheDocument();
    expect(screen.getByText('₹9,000 from Flatmate A · 4 Oct')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Rent, 1 Oct, Sample Owner, ₹36,000' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Rent, 1 Sep, Sample Owner, ₹36,000' })).not.toBeChecked();
    await press('Link to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
    expect(refreshed).toHaveBeenCalled();
    expect(await screen.findByText('Linked.')).toBeInTheDocument();
    expect(screen.getByText('Your share of the 1 Oct Rent is now ₹27,000.')).toBeInTheDocument();
  });

  it('links the bill the user picks instead', async () => {
    show();
    await userEvent.click(screen.getByRole('radio', { name: 'Rent, 1 Sep, Sample Owner, ₹36,000' }));
    await press('Link to 1 Sep Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-sep', undefined));
  });

  it('asks "every month?" in place when the server now suggests it for this credit', async () => {
    suggestions.mockResolvedValue({ items: [everyMonth], expected: [] });
    const { onClose } = show();
    await press('Link to 1 Oct Rent');
    expect(await screen.findByText('Flatmate A sent a share in other months too. Link their Rent shares every month?')).toBeInTheDocument();
    await press('Every month');
    await waitFor(() => expect(addSplitRule).toHaveBeenCalledWith('c-1', 'b-oct'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('"Just this one" is remembered, and the page\'s own questions refresh', async () => {
    suggestions.mockResolvedValue({ items: [everyMonth], expected: [] });
    const { onClose } = show();
    await press('Link to 1 Oct Rent');
    const refreshedKeys = vi.spyOn(client, 'invalidateQueries');
    await userEvent.click(await screen.findByRole('button', { name: 'Just this one: Flatmate A' }));
    await waitFor(() => expect(acknowledge).toHaveBeenCalledWith('EVERY_MONTH', 'vpa:flatmate.a|cat'));
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(refreshedKeys).toHaveBeenCalledWith({ queryKey: ['insight-acknowledgements'] }));
  });

  it('says why, in the server\'s words, when the server refuses the link', async () => {
    link.mockRejectedValueOnce(refused('Nothing is left of this bill or this payment to link.'));
    show();
    await press('Link to 1 Oct Rent');
    expect(await screen.findByText('Nothing is left of this bill or this payment to link.')).toBeInTheDocument();
  });

  it('says so when linking fails, and stays open to try again', async () => {
    link.mockRejectedValueOnce(new Error('offline'));
    const { onClose } = show();
    await press('Link to 1 Oct Rent');
    expect(await screen.findByText("We couldn't link it. Please try again.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(refreshed).not.toHaveBeenCalled();
  });

  it('looks up the expenses two weeks either side when it is given no bills', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'e-1', date: '2026-10-02' }),
      txn({ id: 'e-2', date: '2026-10-10', categoryName: 'Travel', merchant: 'sample cabs', description: 'SAMPLE CABS' }),
    ]) as never);
    show({ options: null });
    await waitFor(() => expect(search).toHaveBeenCalledWith(expect.objectContaining({
      type: 'EXPENSE', dateFrom: '2026-09-20', dateTo: '2026-10-18',
    })));
    expect(await screen.findByRole('radio', { name: /^Food, 2 Oct/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Travel, 10 Oct/ })).toBeInTheDocument();
  });

  it('never offers a transfer, refund or reversal: it is not spending, and the server refuses it', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'e-1', date: '2026-10-02' }),
      txn({ id: 'tr', date: '2026-10-03', categoryName: 'Transfer', reconciliationStatus: 'TRANSFER' }),
      txn({ id: 'rv', date: '2026-10-05', categoryName: 'Rent', reconciliationStatus: 'REVERSAL' }),
    ]) as never);
    show({ options: null });
    expect(await screen.findByRole('radio', { name: /^Food, 2 Oct/ })).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(1);
  });

  it('"Something else" searches every expense and links the one picked', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'dep', date: '2026-03-01', categoryName: 'Rent', amount: 72000, merchant: 'sample owner', description: 'DEPOSIT' }),
    ]) as never);
    show();
    await press('Something else');
    await userEvent.type(screen.getByRole('textbox', { name: 'Search your payments' }), 'deposit');
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'EXPENSE', keyword: 'deposit' })));
    await userEvent.click(await screen.findByRole('radio', { name: /^Rent, 1 Mar/ }));
    await press('Link to 1 Mar Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'dep', undefined));
  });
});

describe('BillPickerModal: only what the link can take', () => {
  it('leaves out a bill the link would refuse, and counts what is left of the rest', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'e-1', date: '2026-10-02', amount: 1200 }),
      txn({ id: 'lent', date: '2026-10-03', categoryName: 'Travel', amount: 500 }),
    ]) as never);
    linkable.mockResolvedValue([{ id: 'e-1', remaining: 700 }, { id: 'c-1', remaining: 9000 }]);
    show({ options: null });
    expect(await screen.findByRole('radio', { name: /^Food, 2 Oct/ })).toBeInTheDocument();
    expect(linkable).toHaveBeenCalledWith(expect.arrayContaining(['e-1', 'lent']));
    expect(screen.queryByRole('radio', { name: /^Travel, 3 Oct/ })).toBeNull();
    await press('Link to 2 Oct Food');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'e-1', undefined));
    expect(await screen.findByText('Your share of the 2 Oct Food is now ₹0.')).toBeInTheDocument();
  });

  it('searching leaves out what the link would refuse too', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'dep', date: '2026-03-01', categoryName: 'Rent', amount: 72000 }),
      txn({ id: 'gone', date: '2026-03-02', categoryName: 'Travel', amount: 300 }),
    ]) as never);
    linkable.mockResolvedValue([{ id: 'dep', remaining: 72000 }]);
    show();
    await press('Something else');
    await userEvent.type(screen.getByRole('textbox', { name: 'Search your payments' }), 'deposit');
    expect(await screen.findByRole('radio', { name: /^Rent, 1 Mar/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^Travel, 2 Mar/ })).toBeNull();
  });

  it('lists every result when the server cannot say what the link can take', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'e-1', date: '2026-10-02' }),
      txn({ id: 'e-2', date: '2026-10-03', categoryName: 'Travel' }),
    ]) as never);
    show({ options: null });
    expect(await screen.findByRole('radio', { name: /^Food, 2 Oct/ })).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: /^Travel, 3 Oct/ })).toBeInTheDocument();
  });

  it('a credit with nothing left is not offered as a share', async () => {
    search.mockResolvedValue(page([
      txn({ id: 'in-1', type: 'INCOME', date: '2026-10-04', counterpartyType: 'PERSON', merchant: 'flatmate a', amount: 9000, categoryName: 'Rent' }),
      txn({ id: 'in-used', type: 'INCOME', date: '2026-10-05', counterpartyType: 'PERSON', merchant: 'flatmate b', amount: 4000, categoryName: 'Rent' }),
    ]) as never);
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <BillPickerModal mode="credit" bill={{ txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' }} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('checkbox', { name: /flatmate a/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /flatmate b/ })).toBeNull();
  });
});

describe('BillPickerModal: who paid a share', () => {
  const bill = { txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' };
  function showCredit() {
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <BillPickerModal mode="credit" bill={bill} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
  }
  const fromPerson = (id: string, date: string, amount: number, who: string) =>
    txn({ id, type: 'INCOME', date, counterpartyType: 'PERSON', merchant: who, description: `UPI ${who.toUpperCase()}`, amount, categoryName: 'Rent' });
  const box = (name: RegExp) => screen.getByRole('checkbox', { name });

  it('lists money from people two weeks either side of the bill, the nearest ticked, and one tap links it', async () => {
    search.mockResolvedValue(page([
      fromPerson('in-1', '2026-10-04', 9000, 'flatmate a'),
      txn({ id: 'in-2', type: 'INCOME', date: '2026-10-05', counterpartyType: 'BUSINESS', merchant: 'sample employer', amount: 50000, categoryName: 'Salary' }),
    ]) as never);
    showCredit();
    expect(screen.getByRole('heading', { name: 'Who paid a share?' })).toBeInTheDocument();
    await waitFor(() => expect(search).toHaveBeenCalledWith(expect.objectContaining({
      type: 'INCOME', dateFrom: '2026-09-17', dateTo: '2026-10-15',
    })));
    expect(await screen.findByRole('checkbox', { name: /^Rent, 4 Oct/ })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /^Salary/ })).toBeNull();
    await press('Link 4 Oct ₹9,000');
    await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', undefined));
    expect(linkAll).not.toHaveBeenCalled();
  });

  it('links several in one go, in the order shown, with a running total, and asks nothing more', async () => {
    search.mockResolvedValue(page([
      fromPerson('in-2', '2026-10-05', 12000, 'flatmate b'),
      fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
    ]) as never);
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }]);
    linkAll.mockResolvedValue([
      { creditId: 'in-1', billId: 'b-oct', label: 'flatmate a', date: '2026-10-02', amount: 9000, fromRule: false },
      { creditId: 'in-2', billId: 'b-oct', label: 'flatmate b', date: '2026-10-05', amount: 12000, fromRule: false },
    ]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate b/ });
    expect(linkable).toHaveBeenCalledWith(expect.arrayContaining(['in-1', 'in-2', 'b-oct']));
    expect(box(/flatmate a/)).toBeChecked();
    expect(box(/flatmate b/)).not.toBeChecked();
    expect(screen.getByText('₹9,000 of ₹36,000 ticked')).toBeInTheDocument();
    await userEvent.click(box(/flatmate b/));
    expect(screen.getByText('₹21,000 of ₹36,000 ticked')).toBeInTheDocument();
    await press('Link 2 shares');
    await waitFor(() => expect(linkAll).toHaveBeenCalledWith('b-oct', ['in-1', 'in-2']));
    expect(link).not.toHaveBeenCalled();
    expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeInTheDocument();
    expect(suggestions).not.toHaveBeenCalled();
    expect(refreshed).toHaveBeenCalled();
  });

  it('once the bill is covered, the other boxes turn off; unticking turns them back on', async () => {
    search.mockResolvedValue(page([
      fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
      fromPerson('in-2', '2026-10-03', 4000, 'flatmate b'),
      fromPerson('in-3', '2026-10-04', 3000, 'flatmate c'),
    ]) as never);
    // What is left of the bill, after shares linked before, is what the total runs up to.
    linkable.mockResolvedValue([
      { id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 4000 }, { id: 'in-3', remaining: 3000 }, { id: 'b-oct', remaining: 10000 },
    ]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate c/ });
    expect(screen.getByText('₹9,000 of ₹10,000 ticked')).toBeInTheDocument();
    await userEvent.click(box(/flatmate b/));
    expect(screen.getByText('₹10,000 of ₹10,000 ticked')).toBeInTheDocument();
    expect(box(/flatmate c/)).toBeDisabled();
    expect(box(/flatmate b/)).toBeEnabled();
    await userEvent.click(box(/flatmate a/));
    expect(box(/flatmate c/)).toBeEnabled();
    expect(screen.getByText('₹4,000 of ₹10,000 ticked')).toBeInTheDocument();
  });

  it('the done line counts from what was left when linking, though the figures refresh after', async () => {
    search.mockResolvedValue(page([
      fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
      fromPerson('in-2', '2026-10-05', 12000, 'flatmate b'),
    ]) as never);
    linkable.mockResolvedValueOnce([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }])
      // Asked again once the link is in: what is left now.
      .mockResolvedValue([{ id: 'b-oct', remaining: 15000 }]);
    linkAll.mockResolvedValue([
      { creditId: 'in-1', billId: 'b-oct', label: 'flatmate a', date: '2026-10-02', amount: 9000, fromRule: false },
      { creditId: 'in-2', billId: 'b-oct', label: 'flatmate b', date: '2026-10-05', amount: 12000, fromRule: false },
    ]);
    // The real refresh: every money figure, the picker's own question among them.
    refreshed.mockImplementation(() => { void client.invalidateQueries({ queryKey: ['people'] }); });
    showCredit();
    await userEvent.click(await screen.findByRole('checkbox', { name: /flatmate b/ }));
    await press('Link 2 shares');
    expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeInTheDocument();
    await waitFor(() => expect(linkable).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeInTheDocument();
  });

  it('a bill already all shared says so, ticks nothing and offers no link', async () => {
    search.mockResolvedValue(page([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]) as never);
    // The server leaves out a bill a link would refuse: here, one with nothing left.
    linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }]);
    showCredit();
    await screen.findByRole('checkbox', { name: /flatmate a/ });
    expect(screen.getByText('Nothing is left of this bill to share.')).toBeInTheDocument();
    expect(box(/flatmate a/)).not.toBeChecked();
    expect(box(/flatmate a/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Link/ })).toBeNull();
  });

  it('nothing ticked: no link button', async () => {
    search.mockResolvedValue(page([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]) as never);
    showCredit();
    await userEvent.click(await screen.findByRole('checkbox', { name: /flatmate a/ }));
    expect(screen.queryByRole('button', { name: /^Link/ })).toBeNull();
  });

  it('a refusal links none, says why in the server\'s words, and stays open', async () => {
    search.mockResolvedValue(page([
      fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
      fromPerson('in-2', '2026-10-03', 4000, 'flatmate b'),
    ]) as never);
    linkAll.mockRejectedValue(refused('Nothing is left of this bill or this payment to link.'));
    showCredit();
    await userEvent.click(await screen.findByRole('checkbox', { name: /flatmate b/ }));
    await press('Link 2 shares');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is left of this bill or this payment to link.');
    expect(box(/flatmate a/)).toBeChecked();
    expect(refreshed).not.toHaveBeenCalled();
  });
});

describe('BillPickerModal: choosing the share amount (Part 4)', () => {
  const field = () => screen.getByLabelText('Share amount (₹)');
  const linkButton = () => screen.getByRole('button', { name: /^Link/ });
  async function retype(text: string) {
    await userEvent.clear(field());
    if (text) await userEvent.type(field(), text);
  }

  it('starts at the most that fits: what is left of the credit, when less than the bill', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field()).toHaveValue('5000'));
    expect(linkable).toHaveBeenCalledWith(['c-1']);
    expect(screen.getByText('Up to ₹5,000 fits. Lower it if only part was a share.')).toBeInTheDocument();
  });

  it('a lowered amount is the one linked', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field()).toHaveValue('5000'));
    await retype('3,000.50');
    await press('Link ₹3,000.50 to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', 3000.5));
  });

  it('typed back up to the most, the server keeps its own cap', async () => {
    linkable.mockResolvedValue([{ id: 'c-1', remaining: 5000 }]);
    show();
    await waitFor(() => expect(field()).toHaveValue('5000'));
    await retype('5000.00');
    await press('Link to 1 Oct Rent');
    await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
  });

  it('what is left of the bill caps it when that is less than the credit', async () => {
    show({ options: [{ ...rentOct, remaining: 2400.5 }] });
    // An older server cannot say what is left of the credit: all of it, ₹9,000.
    await waitFor(() => expect(field()).toHaveValue('2400.50'));
    expect(screen.getByText('Up to ₹2,400.50 fits. Lower it if only part was a share.')).toBeInTheDocument();
  });

  it('more than fits, nothing, or not a figure: says so and the link stays off', async () => {
    show();
    await waitFor(() => expect(field()).toHaveValue('9000'));
    await retype('9000.01');
    expect(screen.getByText('At most ₹9,000 fits.')).toBeInTheDocument();
    expect(linkButton()).toBeDisabled();
    for (const text of ['', '0', '12.345', 'abc']) {
      await retype(text);
      expect(screen.getByText('Enter an amount, like 500.')).toBeInTheDocument();
      expect(linkButton()).toBeDisabled();
    }
    await userEvent.click(linkButton());
    expect(link).not.toHaveBeenCalled();
  });

  it('choosing another bill starts the amount again at what fits that one', async () => {
    show({ options: [rentOct, { ...rentSep, remaining: 2000 }] });
    await waitFor(() => expect(field()).toHaveValue('9000'));
    await retype('100');
    await userEvent.click(screen.getByRole('radio', { name: /1 Sept|1 Sep/ }));
    expect(field()).toHaveValue('2000');
  });

  it('a credit with nothing left says so, with no field and no link', async () => {
    linkable.mockResolvedValue([]);
    show();
    expect(await screen.findByText('Nothing is left of this money to share.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Share amount (₹)')).toBeNull();
    expect(linkButton()).toBeDisabled();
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
      await waitFor(() => expect(field()).toHaveValue('9000'));
      expect(billShares).toHaveBeenCalledWith('b-oct');
      expect(screen.getByText('₹6,000 is linked already. This amount replaces it; up to ₹9,000 fits.')).toBeInTheDocument();
      await retype('2000');
      await press('Link ₹2,000 to 1 Oct Rent');
      await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', 2000));
      // 29,100 left, plus the 6,000 replaced, less the 2,000 linked now.
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹33,100.')).toBeInTheDocument();
    });

    it('untouched, the server takes the most in all', async () => {
      linkable.mockResolvedValue([{ id: 'c-1', remaining: 3000 }]);
      billShares.mockResolvedValue([earlierLink('c-1', 6000)]);
      link.mockResolvedValue(earlierLink('c-1', 9000));
      show({ options: [{ ...rentOct, remaining: 30000 }] });
      await waitFor(() => expect(field()).toHaveValue('9000'));
      await press('Link to 1 Oct Rent');
      await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹27,000.')).toBeInTheDocument();
    });

    it('when the bill\'s links cannot be read, no field: the link takes as much as fits', async () => {
      billShares.mockRejectedValue(new Error('Network Error'));
      show();
      await waitFor(() => expect(linkButton()).toBeEnabled());
      expect(screen.queryByLabelText('Share amount (₹)')).toBeNull();
      await press('Link to 1 Oct Rent');
      await waitFor(() => expect(link).toHaveBeenCalledWith('c-1', 'b-oct', undefined));
    });
  });

  describe('who paid a share', () => {
    const bill = { txnId: 'b-oct', label: 'Sample Owner', amount: 36000, date: '2026-10-01', category: 'Rent' };
    const fromPerson = (id: string, date: string, amount: number, who: string) =>
      txn({ id, type: 'INCOME', date, counterpartyType: 'PERSON', merchant: who, description: `UPI ${who.toUpperCase()}`, amount, categoryName: 'Rent' });
    function showCredit() {
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={client}>
          <BillPickerModal mode="credit" bill={bill} onClose={vi.fn()} />
        </QueryClientProvider>,
      );
    }

    it('one ticked: the field, the running total follows it, and the lowered amount is linked', async () => {
      search.mockResolvedValue(page([
        fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
        fromPerson('in-2', '2026-10-03', 12000, 'flatmate b'),
      ]) as never);
      linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }]);
      showCredit();
      await waitFor(() => expect(field()).toHaveValue('9000'));
      await retype('4000');
      expect(screen.getByText('₹4,000 of ₹36,000 ticked')).toBeInTheDocument();
      await press('Link ₹4,000 of 2 Oct ₹9,000');
      await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', 4000));
    });

    it('several ticked: no field, each as much as fits', async () => {
      search.mockResolvedValue(page([
        fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
        fromPerson('in-2', '2026-10-03', 12000, 'flatmate b'),
      ]) as never);
      linkable.mockResolvedValue([{ id: 'in-1', remaining: 9000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 36000 }]);
      linkAll.mockResolvedValue([]);
      showCredit();
      await waitFor(() => expect(field()).toHaveValue('9000'));
      await retype('4000');
      await userEvent.click(screen.getByRole('checkbox', { name: /flatmate b/ }));
      expect(screen.queryByLabelText('Share amount (₹)')).toBeNull();
      expect(screen.getByText('₹21,000 of ₹36,000 ticked')).toBeInTheDocument();
      await press('Link 2 shares');
      await waitFor(() => expect(linkAll).toHaveBeenCalledWith('b-oct', ['in-1', 'in-2']));
    });

    it('one ticked, already linked to this bill: the amount is the pair\'s total, the running total only what is new', async () => {
      search.mockResolvedValue(page([fromPerson('in-1', '2026-10-02', 9000, 'flatmate a')]) as never);
      linkable.mockResolvedValue([{ id: 'in-1', remaining: 3000 }, { id: 'b-oct', remaining: 30000 }]);
      billShares.mockResolvedValue([{ creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 6000, fromRule: false }]);
      showCredit();
      await waitFor(() => expect(field()).toHaveValue('9000'));
      expect(screen.getByText('₹3,000 of ₹30,000 ticked')).toBeInTheDocument();
      await retype('7000');
      expect(screen.getByText('₹1,000 of ₹30,000 ticked')).toBeInTheDocument();
      await press('Link ₹7,000 of 2 Oct ₹9,000');
      await waitFor(() => expect(link).toHaveBeenCalledWith('in-1', 'b-oct', 7000));
    });

    it('several ticked, one already linked: the done line counts the link it replaced', async () => {
      search.mockResolvedValue(page([
        fromPerson('in-1', '2026-10-02', 9000, 'flatmate a'),
        fromPerson('in-2', '2026-10-03', 12000, 'flatmate b'),
      ]) as never);
      linkable.mockResolvedValue([{ id: 'in-1', remaining: 3000 }, { id: 'in-2', remaining: 12000 }, { id: 'b-oct', remaining: 30000 }]);
      billShares.mockResolvedValue([{ creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 6000, fromRule: false }]);
      linkAll.mockResolvedValue([
        { creditId: 'in-1', billId: 'b-oct', label: 'Flatmate A', date: '2026-10-02', amount: 9000, fromRule: false },
        { creditId: 'in-2', billId: 'b-oct', label: 'Flatmate B', date: '2026-10-03', amount: 12000, fromRule: false },
      ]);
      showCredit();
      await waitFor(() => expect(field()).toHaveValue('9000'));
      await userEvent.click(screen.getByRole('checkbox', { name: /flatmate b/ }));
      await press('Link 2 shares');
      // 30,000 left, plus the 6,000 replaced, less 9,000 and 12,000.
      expect(await screen.findByText('Your share of the 1 Oct Rent is now ₹15,000.')).toBeInTheDocument();
    });
  });
});
