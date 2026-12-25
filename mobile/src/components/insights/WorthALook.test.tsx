import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AccessibilityInfo } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { aiInsightsApi, insightsApi, peopleApi, type LookAtResponse, type LookAtServerRow, type PeopleSuggestion } from '../../api/endpoints';
import { lookAtKey } from '../../lib/insightsFeed';
import type { VisitMemory } from './useWorthALook';
import { FIRST_ROWS, WorthALook } from './WorthALook';

jest.mock('../../api/endpoints', () => ({
  aiInsightsApi: { lookAt: jest.fn() },
  insightsApi: {
    acknowledgements: jest.fn(), acknowledge: jest.fn(), undoAcknowledge: jest.fn(), saveRow: jest.fn(), unsaveRow: jest.fn(),
  },
  recurringApi: { categorize: jest.fn() },
  categoriesApi: { list: jest.fn().mockResolvedValue([]), options: jest.fn(), create: jest.fn() },
  peopleApi: { addEntry: jest.fn(), settle: jest.fn(), addSplitRule: jest.fn(), billSplit: jest.fn() },
  inflowApi: { kinds: jest.fn().mockResolvedValue([]), setChoice: jest.fn() },
  transactionsApi: {
    updateCategory: jest.fn(),
    search: jest.fn().mockResolvedValue({ content: [], page: 0, size: 50, totalElements: 0, totalPages: 0 }),
  },
  userApi: { getSettings: jest.fn().mockResolvedValue({}) },
}));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));

// Every name and amount here is invented.
function row(fields: Partial<LookAtServerRow> & Pick<LookAtServerRow, 'kind' | 'key'>): LookAtServerRow {
  return {
    ackKind: null, ackItemKey: null, month: null, total: null, count: null, cardName: null, cardLast4: null,
    people: null, recurring: null, merchant: null, category: null, latestAmount: null, latestDate: null,
    current: null, priorAverage: null, whyAvailable: null, ...fields,
  };
}
const finding = (kind: 'equal-payments' | 'bank-charge' | 'price-change', item: string, title: string, over: Partial<LookAtServerRow> = {}) => {
  const ackKind = kind.toUpperCase().replace('-', '_') as 'EQUAL_PAYMENTS' | 'BANK_CHARGE' | 'PRICE_CHANGE';
  return row({ kind, key: `${ackKind}|${item}`, ackKind, ackItemKey: item, title, detail: `More about ${item}.`, payments: [], ...over });
};
const GYM = finding('equal-payments', 'gym', 'Two payments of ₹1,299 to Sample Gym.', {
  payments: [
    { id: 'g-1', date: '2026-11-09', name: 'Sample Gym', amount: 1299 },
    { id: 'g-2', date: '2026-11-09', name: 'Sample Gym', amount: 1299 },
  ],
});
const FEE = finding('bank-charge', 'fee', 'Your bank took ₹590 in charges.', {
  accountName: 'Sample Bank',
  payments: [{ id: 'f-1', date: '2026-11-12', name: 'Low balance fee', amount: 590 }],
});
const TV = finding('price-change', 'tv', 'Sample TV went up by ₹100.');
const CARD = row({
  kind: 'card-statement', key: 'CARD_STATEMENT_MISSING|2026-09', ackKind: 'CARD_STATEMENT_MISSING', ackItemKey: '2026-09',
  month: '2026-09', total: 21400, count: 2, cardName: 'Sample Card', cardLast4: '0001',
});
const lent: PeopleSuggestion = {
  kind: 'LENT_CHECK', ackKey: 'd-1', txnId: 'd-1', relatedTxnId: null, personKey: 'vpa:friend.k', label: 'Friend K',
  amount: 2000, date: '2026-08-03', category: null, bills: [], owed: null,
};
const PERSON = row({ kind: 'people', key: 'LENT_CHECK|d-1', ackKind: 'LENT_CHECK', ackItemKey: 'd-1', people: lent });

const send = (...rows: LookAtServerRow[]) => jest.mocked(aiInsightsApi.lookAt).mockResolvedValue({ rows, orderedByAi: false });
const track = jest.fn();
const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
const onImport = jest.fn();
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let clients: QueryClient[] = [];
function draw(client = newClient(), visit: VisitMemory = new Map()) {
  clients.push(client);
  const { unmount } = render(
    <QueryClientProvider client={client}><WorthALook month={null} track={track} visit={visit} onImport={onImport} /></QueryClientProvider>,
  );
  return { client, unmount };
}
const rowsShown = () => screen.queryAllByTestId('look-row');
/** The first words of every row, in order. */
const lines = () => rowsShown().map((r) => {
  const first = r.findAll((n) => (n.type as unknown) === 'Text' && typeof n.props.children === 'string')[0];
  return first.props.children as string;
});
const click = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

afterEach(() => { clients.forEach((c) => c.clear()); clients = []; });
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
  for (const f of [insightsApi.acknowledge, insightsApi.undoAcknowledge, insightsApi.saveRow, insightsApi.unsaveRow]) {
    jest.mocked(f).mockReset().mockResolvedValue(undefined as never);
  }
});

describe('WorthALook rows', () => {
  it("draws each finding in the server's words, with the payments behind it", async () => {
    send(GYM, FEE, TV);
    draw();
    expect(await screen.findByText('Two payments of ₹1,299 to Sample Gym.')).toBeOnTheScreen();
    expect(screen.getByText('3 left')).toBeOnTheScreen();
    expect(screen.getByText('More about fee. Sample Bank.')).toBeOnTheScreen();
    expect(screen.queryByText('9 Nov')).toBeNull();

    click('See payments: Two payments of ₹1,299 to Sample Gym');
    expect(screen.getAllByText('9 Nov')).toHaveLength(2);
    expect(track).toHaveBeenCalledWith('INSIGHTS_PAYMENTS_OPENED');
    click('Hide: Two payments of ₹1,299 to Sample Gym');
    expect(screen.queryByText('9 Nov')).toBeNull();
    expect(screen.getByRole('button', { name: 'See charge: Your bank took ₹590 in charges' })).toBeOnTheScreen();
    // Nothing to show, so nothing to open.
    expect(screen.queryByRole('button', { name: /^See payments: Sample TV/ })).toBeNull();
  });

  it('names the card and month of a missing statement', async () => {
    send(CARD);
    draw();
    expect(await screen.findByText('A card statement is missing for September 2026.')).toBeOnTheScreen();
    expect(screen.getByText('You paid ₹21,400 toward your Sample Card ending 0001. Upload its statement to see what you spent it on.')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Upload statement' }));
    expect(onImport).toHaveBeenCalled();
  });

  it(`shows ${FIRST_ROWS} rows until asked for all`, async () => {
    send(...Array.from({ length: 7 }, (_, i) => finding('price-change', `p${i}`, `Payee ${i} went up.`)));
    draw();
    await screen.findByText('Payee 0 went up.');
    expect(lines()).toHaveLength(5);
    click('Show all 7');
    expect(lines()).toHaveLength(7);
  });

  it('is not there with nothing to say', async () => {
    send();
    draw();
    await waitFor(() => expect(screen.queryByText('Worth a look') === null).toBe(true));
  });

  it('offers another try when the list failed', async () => {
    jest.mocked(aiInsightsApi.lookAt).mockRejectedValueOnce(new Error('offline'));
    draw();
    expect(await screen.findByText("We couldn't load what is worth a look.")).toBeOnTheScreen();
    send(GYM);
    click('Try again');
    expect(await screen.findByText('Two payments of ₹1,299 to Sample Gym.')).toBeOnTheScreen();
  });
});

describe('Done and Undo', () => {
  it('saves at once, leaves a line with Undo where the row stood, and says so aloud', async () => {
    send(GYM, FEE, TV);
    draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    click('Got it: Your bank took ₹590 in charges');
    await waitFor(() => expect(insightsApi.acknowledge).toHaveBeenCalledWith('BANK_CHARGE', 'fee'));
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Done: Your bank took ₹590 in charges', 'Sample TV went up by ₹100.']);
    expect(screen.getByText('2 left')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo: Your bank took ₹590 in charges' })).toBeOnTheScreen();
    expect(announce).toHaveBeenCalledWith('Done: Your bank took ₹590 in charges');
    expect(track).toHaveBeenCalledWith('INSIGHTS_ROW_DONE');
  });

  it('keeps every done line in its place when the list is read again without them', async () => {
    send(GYM, FEE, TV);
    const { client } = draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    click('Both are right: Two payments of ₹1,299 to Sample Gym');
    click('Got it: Your bank took ₹590 in charges');
    send(TV);
    await act(() => client.invalidateQueries({ queryKey: ['ai-insights'] }));
    expect(lines()).toEqual(['Done: Two payments of ₹1,299 to Sample Gym', 'Done: Your bank took ₹590 in charges', 'Sample TV went up by ₹100.']);
  });

  it('says "All done" once nothing is left', async () => {
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Both are right/);
    expect(screen.getByText('All done')).toBeOnTheScreen();
  });

  it('brings a row back in its place, and tells the server', async () => {
    send(GYM, FEE, TV);
    draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    click(/^Got it: Your bank/);
    click(/^Undo/);
    await waitFor(() => expect(insightsApi.undoAcknowledge).toHaveBeenCalledWith('BANK_CHARGE', 'fee'));
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(2));
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Your bank took ₹590 in charges.', 'Sample TV went up by ₹100.']);
    expect(track).toHaveBeenCalledWith('INSIGHTS_ROW_UNDONE');
  });

  it('sends an Undo only after the Done before it has been saved', async () => {
    let saved!: () => void;
    jest.mocked(insightsApi.acknowledge).mockReturnValue(new Promise((resolve) => { saved = () => resolve(undefined as never); }));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Both are right/);
    click(/^Undo/);
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
    expect(insightsApi.undoAcknowledge).not.toHaveBeenCalled();
    saved();
    await waitFor(() => expect(insightsApi.undoAcknowledge).toHaveBeenCalledTimes(1));
  });

  it('puts the row back, and says so, when Done was not saved', async () => {
    jest.mocked(insightsApi.acknowledge).mockRejectedValue(new Error('offline'));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Both are right/);
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeOnTheScreen();
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
  });

  it('leaves the row done when Undo was not saved', async () => {
    jest.mocked(insightsApi.undoAcknowledge).mockRejectedValue(new Error('offline'));
    send(GYM, TV);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Both are right/);
    click(/^Undo/);
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeOnTheScreen();
    expect(lines()).toEqual(['Done: Two payments of ₹1,299 to Sample Gym', 'Sample TV went up by ₹100.']);
  });
});

describe('a list asked for before a change was saved', () => {
  /** Starts reading `fn` again, and holds the answer until it is given. */
  function held<T>(fn: (...sent: never[]) => Promise<T>) {
    let answer!: (value: T) => void;
    jest.mocked(fn).mockReturnValueOnce(new Promise<T>((resolve) => { answer = resolve; }));
    return (value: T) => act(async () => { answer(value); });
  }
  const GYM_LATER = { ...GYM, saved: true };

  it('does not open a row again that was kept for later meanwhile', async () => {
    send(GYM, TV);
    const { client } = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(aiInsightsApi.lookAt);
    act(() => { void client.invalidateQueries({ queryKey: ['ai-insights'] }); });
    send(TV, GYM_LATER);
    click('Check later: Two payments of ₹1,299 to Sample Gym');
    await waitFor(() => expect(insightsApi.saveRow).toHaveBeenCalled());
    await answer({ rows: [GYM, TV], orderedByAi: false });
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('1 left, 1 saved for later')).toBeOnTheScreen();
  });

  it('keeps the change when the old list arrives while it is still being saved', async () => {
    send(GYM, TV);
    const { client } = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(aiInsightsApi.lookAt);
    act(() => { void client.invalidateQueries({ queryKey: ['ai-insights'] }); });
    const saved = held(insightsApi.saveRow);
    click('Check later: Two payments of ₹1,299 to Sample Gym');
    await answer({ rows: [GYM, TV], orderedByAi: false });
    await saved(undefined);
    expect(await screen.findByText('1 left, 1 saved for later')).toBeOnTheScreen();
  });

  it('does not lose what was marked done when the old answers arrive after it', async () => {
    send(GYM, TV);
    const { client } = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(insightsApi.acknowledgements);
    act(() => { void client.invalidateQueries({ queryKey: ['insight-acknowledgements'] }); });
    const now = [{ kind: 'EQUAL_PAYMENTS' as const, itemKey: 'gym' }];
    jest.mocked(insightsApi.acknowledgements).mockResolvedValue(now);
    click(/^Both are right/);
    await waitFor(() => expect(insightsApi.acknowledge).toHaveBeenCalled());
    await answer([]);
    // What the dot and the next visit read.
    await waitFor(() => expect(client.getQueryData(['insight-acknowledgements'])).toEqual(now));
  });
});

describe('Check later', () => {
  it('keeps the row out of the count, and Open brings it back', async () => {
    send(GYM, TV);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click('Check later: Two payments of ₹1,299 to Sample Gym');
    await waitFor(() => expect(insightsApi.saveRow).toHaveBeenCalledWith({ kind: 'EQUAL_PAYMENTS', itemKey: 'gym' }));
    expect(lines()).toContain('Saved for later: Two payments of ₹1,299 to Sample Gym');
    expect(screen.getByText('1 left, 1 saved for later')).toBeOnTheScreen();
    click('Open: Two payments of ₹1,299 to Sample Gym');
    await waitFor(() => expect(insightsApi.unsaveRow).toHaveBeenCalledWith({ kind: 'EQUAL_PAYMENTS', itemKey: 'gym' }));
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Sample TV went up by ₹100.']);
  });

  it('keeps the row in every month it is listed in: a question about a person is in them all', async () => {
    send(PERSON);
    const { client } = draw();
    await screen.findByRole('button', { name: /^Check later/ });
    client.setQueryData(lookAtKey('2026-10'), { rows: [PERSON, GYM], orderedByAi: false });
    click(/^Check later/);
    const other = () => client.getQueryData<LookAtResponse>(lookAtKey('2026-10'))?.rows.map((r) => r.saved === true);
    expect(other()).toEqual([true, false]);
    click(/^Open/);
    expect(other()).toEqual([false, false]);
  });

  it('puts the row back when it was not saved', async () => {
    jest.mocked(insightsApi.saveRow).mockRejectedValue(new Error('offline'));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Check later/);
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeOnTheScreen();
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
  });

  it('only counts saved rows when they are all that is left', async () => {
    send({ ...GYM, saved: true });
    draw();
    expect(await screen.findByText('1 saved for later')).toBeOnTheScreen();
  });
});

// Moved from the money-with-people card these rows used to sit in (components/people/PeopleQuestionsCard).
describe('questions about people', () => {
  const share: PeopleSuggestion = {
    ...lent, kind: 'SHARE_CHECK', ackKey: 'c-1', txnId: 'c-1', label: 'Flatmate A', amount: 9000, date: '2026-09-04', category: 'Rent',
    bills: [{ billId: 'b-1', category: 'Rent', payeeLabel: 'Sample Owner', date: '2026-09-01', amount: 36000, remaining: 36000 }],
  };

  it('opens the bill picker with its bills', async () => {
    send(row({ kind: 'people', key: 'SHARE_CHECK|c-1', people: share }));
    draw();
    fireEvent.press(await screen.findByRole('button', { name: 'Yes, link it to a bill' }));
    expect(await screen.findByRole('button', { name: 'Rent, 1 Sep, Sample Owner, ₹36,000' })).toBeOnTheScreen();
  });

  it('"Paid for something" opens that day\'s payments and is saved, with no Undo', async () => {
    send(PERSON);
    draw();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid for something' }));
    expect(navigate).toHaveBeenCalledWith('Transactions', {
      filters: { dateFrom: '2026-08-03', dateTo: '2026-08-03', label: 'Friend K · 3 Aug', nonce: expect.any(Number) },
    });
    await waitFor(() => expect(insightsApi.acknowledge).toHaveBeenCalledWith('LENT_CHECK', 'd-1'));
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  it('"Got it" can be undone', async () => {
    send(PERSON);
    draw();
    fireEvent.press(await screen.findByRole('button', { name: 'Got it: Friend K' }));
    expect(within(rowsShown()[0]).getByText('Done: Friend K')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Undo: Friend K' })).toBeOnTheScreen();
  });

  it('reads the list again after an answer is saved', async () => {
    jest.mocked(peopleApi.addEntry).mockResolvedValue({} as never);
    send(PERSON);
    draw();
    const lentButton = await screen.findByRole('button', { name: 'Lent to Friend K' });
    send();
    fireEvent.press(lentButton);
    await waitFor(() => expect(screen.queryByText(/Friend K/) === null).toBe(true));
  });

  it('"Split it" on a repeat that did not fit opens that bill\'s split', async () => {
    jest.mocked(peopleApi.billSplit).mockResolvedValue({
      billId: 'b-2', billAmount: 1900, available: 1900, mode: null, userParts: null, yourShare: 1900, parts: [], canSplit: true, cannotSplitReason: null, repeats: false,
    });
    send(row({
      kind: 'people', key: 'REPEAT_CHECK|b-2',
      people: { ...share, kind: 'REPEAT_CHECK', ackKey: 'b-2', txnId: 'b-2', label: 'Landlord A', amount: 1900, owed: 2000, bills: [] },
    }));
    draw();
    fireEvent.press(await screen.findByRole('button', { name: 'Split it' }));
    await waitFor(() => expect(peopleApi.billSplit).toHaveBeenCalledWith('b-2'));
    expect(await screen.findByLabelText('Repeat every month')).toBeOnTheScreen();
  });
});

describe('questions about repeating payments', () => {
  it('asks what a new one is, and shows the payments of one whose amount changed', async () => {
    send(
      row({
        kind: 'new-recurring', key: 'NEW_RECURRING|sample gym',
        recurring: { merchant: 'sample gym', label: 'Monthly', averageAmount: 1500, occurrences: 3, lastDate: '2026-11-05', nextEstimate: '2026-12-05', state: 'NEEDS_ANSWER' },
      }),
      row({
        kind: 'amount-changed', key: 'AMOUNT_CHANGED|sample tv|2026-11-12', ackKind: 'AMOUNT_CHANGED', ackItemKey: 'sample tv|2026-11-12',
        merchant: 'Sample TV', category: 'Subscriptions', latestAmount: 649, latestDate: '2026-11-12',
      }),
    );
    draw();
    expect(await screen.findByText('New repeating payment: sample gym')).toBeOnTheScreen();
    // It is answered, never waved away.
    expect(screen.queryByRole('button', { name: /^Got it: New repeating/ })).toBeNull();
    click('See payments: Amount changed: Sample TV');
    expect(navigate).toHaveBeenCalledWith('Transactions', { filters: { keyword: 'Sample TV', label: 'Sample TV', nonce: expect.any(Number) } });
    click('Check later: New repeating payment: sample gym');
    await waitFor(() => expect(insightsApi.saveRow).toHaveBeenCalledWith({ kind: 'NEW_RECURRING', itemKey: 'sample gym' }));
  });
});

describe('a visit', () => {
  it('keeps Undo when the month is changed and back, and drops it once the visit is over', async () => {
    send(GYM, TV);
    const visit: VisitMemory = new Map();
    const client = newClient();
    const first = draw(client, visit);
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    click(/^Both are right/);
    jest.mocked(insightsApi.acknowledgements).mockResolvedValue([{ kind: 'EQUAL_PAYMENTS', itemKey: 'gym' }]);
    first.unmount();
    const again = draw(client, visit);
    expect(await screen.findByText('Done: Two payments of ₹1,299 to Sample Gym')).toBeOnTheScreen();
    again.unmount();
    draw(client, new Map());
    expect(await screen.findByText('Sample TV went up by ₹100.')).toBeOnTheScreen();
    expect(rowsShown()).toHaveLength(1);
  });
});
