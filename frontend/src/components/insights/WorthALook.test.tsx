import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { aiInsightsApi, insightsApi, peopleApi, type LookAtResponse, type LookAtServerRow, type PeopleSuggestion } from '../../api/endpoints';
import { lookAtKey } from '../../lib/insightsFeed';
import { FIRST_ROWS, WorthALook } from './WorthALook';

vi.mock('../../api/endpoints', () => ({
  aiInsightsApi: { lookAt: vi.fn() },
  insightsApi: {
    acknowledgements: vi.fn(), acknowledge: vi.fn(), undoAcknowledge: vi.fn(), saveRow: vi.fn(), unsaveRow: vi.fn(),
  },
  recurringApi: { categorize: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]), options: vi.fn(), create: vi.fn() },
  peopleApi: { addEntry: vi.fn(), settle: vi.fn(), addSplitRule: vi.fn(), billSplit: vi.fn() },
  inflowApi: { kinds: vi.fn().mockResolvedValue([]), setChoice: vi.fn() },
  transactionsApi: {
    updateCategory: vi.fn(),
    search: vi.fn().mockResolvedValue({ content: [], page: 0, size: 50, totalElements: 0, totalPages: 0 }),
  },
  userApi: { getSettings: vi.fn().mockResolvedValue({}) },
}));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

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

const send = (...rows: LookAtServerRow[]) => vi.mocked(aiInsightsApi.lookAt).mockResolvedValue({ rows, orderedByAi: false });
const track = vi.fn();
function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}
function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/insights']}><WorthALook month={null} track={track} /><Where /></MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}
const lines = () => [...document.querySelectorAll('.look-row')].map((r) => r.querySelector('h3, span')?.textContent);
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
  for (const f of [insightsApi.acknowledge, insightsApi.undoAcknowledge, insightsApi.saveRow, insightsApi.unsaveRow]) {
    vi.mocked(f).mockReset().mockResolvedValue(undefined as never);
  }
});

describe('WorthALook rows', () => {
  it("draws each finding in the server's words, with the payments behind it", async () => {
    send(GYM, FEE, TV);
    draw();
    expect(await screen.findByText('Two payments of ₹1,299 to Sample Gym.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('3 left');
    expect(screen.getByText('More about fee. Sample Bank.')).toBeInTheDocument();
    expect(screen.queryByText('9 Nov')).not.toBeInTheDocument();

    await click('See payments: Two payments of ₹1,299 to Sample Gym');
    expect(screen.getAllByText('9 Nov')).toHaveLength(2);
    expect(track).toHaveBeenCalledWith('INSIGHTS_PAYMENTS_OPENED');
    await click('Hide: Two payments of ₹1,299 to Sample Gym');
    expect(screen.queryByText('9 Nov')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'See charge: Your bank took ₹590 in charges' })).toBeInTheDocument();
    // Nothing to show, so nothing to open.
    expect(screen.queryByRole('button', { name: /^See payments: Sample TV/ })).not.toBeInTheDocument();
  });

  it('names the card and month of a missing statement', async () => {
    send(CARD);
    draw();
    expect(await screen.findByText('A card statement is missing for September 2026.')).toBeInTheDocument();
    expect(screen.getByText('You paid ₹21,400 toward your Sample Card ending 0001. Upload its statement to see what you spent it on.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Upload statement' }));
    expect(track).toHaveBeenCalledWith('INSIGHTS_IMPORT_TAPPED');
    expect(screen.getByTestId('where')).toHaveTextContent('/app/import');
  });

  it(`shows ${FIRST_ROWS} rows until asked for all`, async () => {
    send(...Array.from({ length: 7 }, (_, i) => finding('price-change', `p${i}`, `Payee ${i} went up.`)));
    draw();
    await screen.findByText('Payee 0 went up.');
    expect(lines()).toHaveLength(5);
    await click('Show all 7');
    expect(lines()).toHaveLength(7);
  });

  it('moves the keyboard to the first row "Show all" brought', async () => {
    const more = Array.from({ length: FIRST_ROWS + 2 }, (_, i) => finding('price-change', `p${i}`, `Sample ${i} went up.`));
    send(...more);
    draw();
    await userEvent.click(await screen.findByRole('button', { name: `Show all ${FIRST_ROWS + 2}` }));
    expect(document.activeElement).toHaveAttribute('data-row', more[FIRST_ROWS].key);
  });

  it('is not there with nothing to say', async () => {
    send();
    draw();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Worth a look' })).not.toBeInTheDocument());
  });

  it('offers another try when the list failed', async () => {
    vi.mocked(aiInsightsApi.lookAt).mockRejectedValueOnce(new Error('offline'));
    draw();
    expect(await screen.findByText("We couldn't load what is worth a look.")).toBeInTheDocument();
    send(GYM);
    await click('Try again');
    expect(await screen.findByText('Two payments of ₹1,299 to Sample Gym.')).toBeInTheDocument();
  });
});

describe('Done and Undo', () => {
  it('saves at once, leaves a line where the row stood, and moves the keyboard to its Undo', async () => {
    send(GYM, FEE, TV);
    draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    await click('Got it: Your bank took ₹590 in charges');
    expect(insightsApi.acknowledge).toHaveBeenCalledWith('BANK_CHARGE', 'fee');
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Done: Your bank took ₹590 in charges', 'Sample TV went up by ₹100.']);
    expect(screen.getByRole('status')).toHaveTextContent('2 left');
    expect(screen.getByRole('button', { name: 'Undo: Your bank took ₹590 in charges' })).toHaveFocus();
    expect(track).toHaveBeenCalledWith('INSIGHTS_ROW_DONE');
  });

  it('keeps every done line in its place when the list is read again without them', async () => {
    send(GYM, FEE, TV);
    const client = draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    await click('Both are right: Two payments of ₹1,299 to Sample Gym');
    await click('Got it: Your bank took ₹590 in charges');
    send(TV);
    await act(() => client.invalidateQueries({ queryKey: ['ai-insights'] }));
    expect(lines()).toEqual(['Done: Two payments of ₹1,299 to Sample Gym', 'Done: Your bank took ₹590 in charges', 'Sample TV went up by ₹100.']);
  });

  it('says "All done" once nothing is left', async () => {
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    await click(/^Both are right/);
    expect(screen.getByRole('status')).toHaveTextContent('All done');
  });

  it('brings a row back in its place, and tells the server', async () => {
    send(GYM, FEE, TV);
    draw();
    await screen.findByText('Your bank took ₹590 in charges.');
    await click(/^Got it: Your bank/);
    await click(/^Undo/);
    await waitFor(() => expect(insightsApi.undoAcknowledge).toHaveBeenCalledWith('BANK_CHARGE', 'fee'));
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(2));
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Your bank took ₹590 in charges.', 'Sample TV went up by ₹100.']);
    expect(track).toHaveBeenCalledWith('INSIGHTS_ROW_UNDONE');
  });

  it('sends an Undo only after the Done before it has been saved', async () => {
    let saved!: () => void;
    vi.mocked(insightsApi.acknowledge).mockReturnValue(new Promise((resolve) => { saved = () => resolve(undefined as never); }));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    await click(/^Both are right/);
    await click(/^Undo/);
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
    expect(insightsApi.undoAcknowledge).not.toHaveBeenCalled();
    saved();
    await waitFor(() => expect(insightsApi.undoAcknowledge).toHaveBeenCalledTimes(1));
  });

  it('puts the row back, and says so, when Done was not saved', async () => {
    vi.mocked(insightsApi.acknowledge).mockRejectedValue(new Error('offline'));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    await click(/^Both are right/);
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
  });

  it('leaves the row done when Undo was not saved', async () => {
    vi.mocked(insightsApi.undoAcknowledge).mockRejectedValue(new Error('offline'));
    send(GYM, TV);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    await click(/^Both are right/);
    await click(/^Undo/);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(lines()).toEqual(['Done: Two payments of ₹1,299 to Sample Gym', 'Sample TV went up by ₹100.']);
  });
});

describe('a list asked for before a change was saved', () => {
  /** Starts reading `fn` again, and holds the answer until it is given. */
  function held<T>(fn: (...sent: never[]) => Promise<T>) {
    let answer!: (value: T) => void;
    vi.mocked(fn).mockReturnValueOnce(new Promise<T>((resolve) => { answer = resolve; }));
    return (value: T) => act(async () => { answer(value); });
  }
  const GYM_LATER = { ...GYM, saved: true };

  it('does not open a row again that was kept for later meanwhile', async () => {
    send(GYM, TV);
    const client = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(aiInsightsApi.lookAt);
    act(() => { void client.invalidateQueries({ queryKey: ['ai-insights'] }); });
    send(TV, GYM_LATER);
    await click('Check later: Two payments of ₹1,299 to Sample Gym');
    await waitFor(() => expect(insightsApi.saveRow).toHaveBeenCalled());
    await answer({ rows: [GYM, TV], orderedByAi: false });
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('1 left, 1 saved for later')).toBeInTheDocument();
  });

  it('keeps the change when the old list arrives while it is still being saved', async () => {
    send(GYM, TV);
    const client = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(aiInsightsApi.lookAt);
    act(() => { void client.invalidateQueries({ queryKey: ['ai-insights'] }); });
    const saved = held(insightsApi.saveRow);
    await click('Check later: Two payments of ₹1,299 to Sample Gym');
    await answer({ rows: [GYM, TV], orderedByAi: false });
    await saved(undefined);
    expect(await screen.findByText('1 left, 1 saved for later')).toBeInTheDocument();
  });

  it('does not lose what was marked done when the old answers arrive after it', async () => {
    send(GYM, TV);
    const client = draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    const answer = held(insightsApi.acknowledgements);
    act(() => { void client.invalidateQueries({ queryKey: ['insight-acknowledgements'] }); });
    const now = [{ kind: 'EQUAL_PAYMENTS' as const, itemKey: 'gym' }];
    vi.mocked(insightsApi.acknowledgements).mockResolvedValue(now);
    await click(/^Both are right/);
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
    await click('Check later: Two payments of ₹1,299 to Sample Gym');
    expect(insightsApi.saveRow).toHaveBeenCalledWith({ kind: 'EQUAL_PAYMENTS', itemKey: 'gym' });
    expect(lines()).toContain('Saved for later: Two payments of ₹1,299 to Sample Gym');
    expect(screen.getByRole('status')).toHaveTextContent('1 left, 1 saved for later');
    await click('Open: Two payments of ₹1,299 to Sample Gym');
    await waitFor(() => expect(insightsApi.unsaveRow).toHaveBeenCalledWith({ kind: 'EQUAL_PAYMENTS', itemKey: 'gym' }));
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.', 'Sample TV went up by ₹100.']);
  });

  it('keeps the row in every month it is listed in: a question about a person is in them all', async () => {
    send(PERSON);
    const client = draw();
    await screen.findByRole('button', { name: /^Check later/ });
    client.setQueryData(lookAtKey('2026-10'), { rows: [PERSON, GYM], orderedByAi: false });
    await click(/^Check later/);
    const other = () => client.getQueryData<LookAtResponse>(lookAtKey('2026-10'))?.rows.map((r) => r.saved === true);
    expect(other()).toEqual([true, false]);
    await click(/^Open/);
    expect(other()).toEqual([false, false]);
  });

  it('puts the row back when it was not saved', async () => {
    vi.mocked(insightsApi.saveRow).mockRejectedValue(new Error('offline'));
    send(GYM);
    draw();
    await screen.findByText('Two payments of ₹1,299 to Sample Gym.');
    await click(/^Check later/);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(lines()).toEqual(['Two payments of ₹1,299 to Sample Gym.']);
  });

  it('only counts saved rows when they are all that is left', async () => {
    send({ ...GYM, saved: true });
    draw();
    expect(await screen.findByText('1 saved for later')).toBeInTheDocument();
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
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, link it to a bill' }));
    expect(await screen.findByRole('radio', { name: 'Rent, 1 Sep, Sample Owner, ₹36,000' })).toBeChecked();
  });

  it('"Paid for something" opens that day\'s transactions and is saved, with no Undo', async () => {
    send(PERSON);
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid for something' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/app/transactions?from=2026-08-03&to=2026-08-03');
    expect(insightsApi.acknowledge).toHaveBeenCalledWith('LENT_CHECK', 'd-1');
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
  });

  it('"Got it" can be undone', async () => {
    send(PERSON);
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Got it: Friend K' }));
    expect(within(document.querySelector('.look-row') as HTMLElement).getByText('Done: Friend K')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo: Friend K' })).toBeInTheDocument();
  });

  it('reads the list again after an answer is saved', async () => {
    vi.mocked(peopleApi.addEntry).mockResolvedValue({} as never);
    send(PERSON);
    draw();
    const lentButton = await screen.findByRole('button', { name: 'Lent to Friend K' });
    send();
    await userEvent.click(lentButton);
    await waitFor(() => expect(screen.queryByText(/Friend K/)).not.toBeInTheDocument());
  });
});
