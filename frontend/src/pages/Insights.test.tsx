import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Insights from './Insights';
import {
  accountsApi, aiInsightsApi, dashboardApi, insightsApi, onboardingApi, peopleApi, recurringApi, reportsApi, usageApi,
  type InsightsPage, type LookAtServerRow, type RecurringItem,
} from '../api/endpoints';
import { trackFunnel } from '../lib/trackFunnel';

vi.mock('../api/endpoints', () => ({
  insightsApi: {
    page: vi.fn(), acknowledgements: vi.fn(), acknowledge: vi.fn(), undoAcknowledge: vi.fn(), saveRow: vi.fn(), unsaveRow: vi.fn(),
  },
  aiInsightsApi: { lookAt: vi.fn(), answer: vi.fn() },
  reportsApi: { availableMonths: vi.fn() },
  accountsApi: { list: vi.fn() },
  dashboardApi: { summary: vi.fn() },
  peopleApi: {
    suggestions: vi.fn(), list: vi.fn(), uploadNews: vi.fn(), addEntry: vi.fn(), settle: vi.fn(), addSplitRule: vi.fn(),
    link: vi.fn(), preferences: vi.fn(), setOwnUpiId: vi.fn(),
  },
  inflowApi: { kinds: vi.fn().mockResolvedValue([]), setChoice: vi.fn() },
  transactionsApi: { search: vi.fn(), updateCategory: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
  recurringApi: { list: vi.fn(), dismiss: vi.fn(), confirm: vi.fn(), categorize: vi.fn() },
  onboardingApi: { getChecklist: vi.fn(), completeChecklistItem: vi.fn() },
  usageApi: { recordView: vi.fn() },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
vi.mock('../lib/trackFunnel', () => ({ trackFunnel: vi.fn() }));
vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

// Every name and amount here is invented.
function page(over: Partial<InsightsPage> = {}): InsightsPage {
  return {
    state: 'COMPARE', month: '2026-11', headline: 'November cost ₹8,420 more than usual.', headlineReason: 'Most of it was food.',
    total: 61340, fullMonth: null, fullMonthNote: null, coveredFrom: '2026-11-01', coveredThrough: '2026-11-30', missingStatements: null,
    comparison: {
      months: ['2026-08', '2026-09', '2026-10'], averageLabel: '3-month average', average: 52920, current: 61340, difference: 8420,
      cardBillsNote: null, steps: [], everythingElse: 8420,
    },
    smallPayments: null, moneyBack: [], stoodOut: [], questions: [], aiAnswers: false, ...over,
  };
}
const HEADLINE = 'November cost ₹8,420 more than usual. Most of it was food.';
const tv: RecurringItem = {
  merchant: 'sample tv', label: 'Monthly', averageAmount: 649, occurrences: 4, lastDate: '2026-11-20', nextEstimate: '2099-01-20',
};
const fee: LookAtServerRow = {
  kind: 'bank-charge', key: 'BANK_CHARGE|fee', ackKind: 'BANK_CHARGE', ackItemKey: 'fee', month: null, total: null, count: null,
  cardName: null, cardLast4: null, people: null, recurring: null, merchant: null, category: null, latestAmount: null, latestDate: null,
  current: null, priorAverage: null, whyAvailable: null, title: 'Your bank took ₹590 in charges.', detail: 'A low balance fee.',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(insightsApi.page).mockReset().mockResolvedValue(page());
  vi.mocked(insightsApi.acknowledgements).mockResolvedValue([]);
  vi.mocked(aiInsightsApi.lookAt).mockReset().mockResolvedValue({ rows: [fee], orderedByAi: false });
  vi.mocked(reportsApi.availableMonths).mockResolvedValue(['2026-11', '2026-10', '2026-09']);
  vi.mocked(accountsApi.list).mockResolvedValue([]);
  vi.mocked(dashboardApi.summary).mockReset().mockResolvedValue({ categorizationConfidenceScore: null } as never);
  vi.mocked(peopleApi.suggestions).mockResolvedValue({ items: [], expected: [] } as never);
  vi.mocked(peopleApi.list).mockResolvedValue([]);
  vi.mocked(peopleApi.uploadNews).mockResolvedValue(null);
  vi.mocked(recurringApi.list).mockReset().mockResolvedValue([tv]);
  vi.mocked(onboardingApi.getChecklist).mockResolvedValue({ items: [], completedCount: 0, totalCount: 6 } as never);
  vi.mocked(onboardingApi.completeChecklistItem).mockResolvedValue(undefined as never);
  vi.mocked(usageApi.recordView).mockResolvedValue(undefined as never);
});

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search + l.hash}</p>;
}
function draw(entries: string[] = ['/app/insights']) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={entries}>
        <Routes>
          <Route path="/app" element={<Link to="/app/insights#coming-up">See upcoming payments</Link>} />
          <Route path="/app/insights" element={<Insights />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
/** Still in flight. */
const pending = <T,>() => new Promise<T>(() => {});

describe('Insights: each section by itself', () => {
  it('keeps the findings and regular payments when the month could not be read, and tries it again', async () => {
    vi.mocked(insightsApi.page).mockRejectedValueOnce(new Error('offline'));
    draw();
    expect(await screen.findByText("We couldn't load your insights.")).toBeInTheDocument();
    expect(await screen.findByText('Your bank took ₹590 in charges.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Still to go out' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: HEADLINE })).toBeInTheDocument();
  });

  it('shows the month while the other sections are still loading', async () => {
    vi.mocked(recurringApi.list).mockReturnValue(pending());
    vi.mocked(aiInsightsApi.lookAt).mockReturnValue(pending());
    draw();
    expect(screen.getByRole('status', { name: 'Loading your insights' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: HEADLINE })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Still to go out' })).not.toBeInTheDocument();
  });

  it('draws every section it was sent, and none it was not', async () => {
    vi.mocked(insightsApi.page).mockResolvedValue(page({
      moneyBack: [{ headline: '₹900 came back.', dates: 'Sample Shop, 4 November.', effect: 'It is not counted as spending.' }],
      smallPayments: { count: 12, total: 900, headline: '12 small payments', detail: 'Each was under ₹200.', rows: [] },
      questions: [{ id: 'MOST_GO', question: 'Where did most of it go?', answer: 'Rent.' }],
    }));
    draw();
    await screen.findByRole('heading', { name: HEADLINE });
    for (const name of ['Worth a look', '12 small payments', '₹900 came back.', 'Ask about November', 'Still to go out']) {
      expect(await screen.findByRole('heading', { name })).toBeInTheDocument();
    }
    for (const name of ['What stood out', 'With people', 'Add another month to compare']) {
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    }
  });

  it('lets a question be answered by AI when the page says so', async () => {
    vi.mocked(insightsApi.page).mockResolvedValue(page({
      questions: [{ id: 'MOST_GO', question: 'Where did most of it go?', answer: 'Rent.' }], aiAnswers: true,
    }));
    vi.mocked(aiInsightsApi.answer).mockResolvedValue({ status: 'ready', text: 'Most went on rent.', writtenByAi: true, answer: 'Rent.' });
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Where did most of it go?' }));
    expect(await screen.findByText('Most went on rent.')).toBeInTheDocument();
    expect(aiInsightsApi.answer).toHaveBeenCalledWith('2026-11', 'MOST_GO');
  });

  it('gives the first month its own sections', async () => {
    vi.mocked(insightsApi.page).mockResolvedValue(page({
      state: 'FIRST', headline: '12 small payments added up to ₹900.', headlineReason: null, comparison: null,
      smallPayments: { count: 12, total: 900, headline: '12 small payments added up to ₹900.', detail: 'Each was under ₹200.', rows: [] },
      stoodOut: ['Your biggest payment was ₹15,000 to Sample Owner.'],
    }));
    draw();
    // Said once, in the headline: not again in a card of its own.
    expect(await screen.findAllByRole('heading', { name: '12 small payments added up to ₹900.' })).toHaveLength(1);
    expect(screen.getByText('Your biggest payment was ₹15,000 to Sample Owner.')).toBeInTheDocument();
    expect(screen.getByText('Based on your statements for 1 to 30 November. Accounts you have not added are not included.')).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('heading', { name: 'Add another month to compare' }).closest('section')!)
      .getByRole('link', { name: 'Import a statement' }));
    expect(trackFunnel).toHaveBeenCalledWith('INSIGHTS_IMPORT_TAPPED');
  });
});

describe('Insights: the month', () => {
  async function pick(name: string) {
    await userEvent.click(await screen.findByRole('button', { name: /November 2026|October 2026/ }));
    await userEvent.click(screen.getByRole('option', { name }));
  }

  it('puts the picked month in the address, and takes it out for the newest', async () => {
    draw();
    await screen.findByRole('heading', { name: HEADLINE });
    vi.mocked(insightsApi.page).mockResolvedValue(page({ month: '2026-10', headline: 'October was a usual month.', headlineReason: null }));
    await pick('October 2026');
    expect(await screen.findByRole('heading', { name: 'October was a usual month.' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/app/insights?month=2026-10');
    expect(insightsApi.page).toHaveBeenLastCalledWith('2026-10');
    expect(aiInsightsApi.lookAt).toHaveBeenLastCalledWith('2026-10');
    await pick('November 2026');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/app/insights'));
  });

  it.each(['2026-13', 'november', '2026-1'])('shows the newest month for %s in the address', async (bad) => {
    draw([`/app/insights?month=${bad}`]);
    await screen.findByRole('heading', { name: HEADLINE });
    expect(insightsApi.page).toHaveBeenCalledWith(undefined);
  });

  it('still offers Undo after looking at another month and coming back', async () => {
    draw();
    await userEvent.click(await screen.findByRole('button', { name: /^Got it: Your bank/ }));
    vi.mocked(insightsApi.page).mockResolvedValue(page({ month: '2026-10' }));
    vi.mocked(aiInsightsApi.lookAt).mockResolvedValue({ rows: [], orderedByAi: false });
    await userEvent.click(screen.getByRole('button', { name: 'November 2026' }));
    await userEvent.click(screen.getByRole('option', { name: 'October 2026' }));
    await waitFor(() => expect(screen.queryByText(/^Done: Your bank/)).not.toBeInTheDocument());
    await userEvent.click(await screen.findByRole('button', { name: 'October 2026' }));
    await userEvent.click(screen.getByRole('option', { name: 'November 2026' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Undo: Your bank/ }));
    expect(insightsApi.undoAcknowledge).toHaveBeenCalledWith('BANK_CHARGE', 'fee');
  });

  it.each(['0000-01', '2026-13', 'abc'])('opens the newest month for one that cannot exist: %s', async (month) => {
    draw([`/app/insights?month=${month}`]);
    expect(await screen.findByRole('heading', { name: HEADLINE })).toBeInTheDocument();
    expect(insightsApi.page).toHaveBeenCalledWith(undefined);
  });

  it('names statements that are missing', async () => {
    vi.mocked(insightsApi.page).mockResolvedValue(page({ missingStatements: 'Sample Bank has no statement for 1 to 9 November.' }));
    draw();
    expect(await screen.findByText('Sample Bank has no statement for 1 to 9 November.')).toBeInTheDocument();
  });
});

describe('Insights: how sure the categories are', () => {
  const summary = (over: Record<string, unknown> = {}) => ({
    categorizationConfidenceScore: 86, categorizationConfidenceTransactionCount: 42, reportingMonth: '2026-11', ...over,
  }) as never;
  const covered = /^Based on your statements for 1 to 30 November\.$/;

  it('opens from the dates covered', async () => {
    vi.mocked(dashboardApi.summary).mockResolvedValue(summary());
    draw();
    const dates = await screen.findByRole('button', { name: covered });
    expect(screen.queryByText('86')).not.toBeInTheDocument();
    await userEvent.click(dates);
    expect(dates).toHaveAttribute('aria-expanded', 'true');
    const card = within(screen.getByRole('region', { name: 'How sure the categories are' }));
    expect(card.getByText('86')).toBeInTheDocument();
    expect(card.getByText('Based on 42 automatically categorized transactions in November 2026')).toBeInTheDocument();
  });

  it.each([
    ['another month', () => Promise.resolve(summary({ reportingMonth: '2026-10' }))],
    ['no score', () => Promise.resolve(summary({ categorizationConfidenceScore: null }))],
    ['a failed read', () => Promise.reject(new Error('offline'))],
  ])('leaves the dates as plain text for %s', async (_, answer) => {
    vi.mocked(dashboardApi.summary).mockImplementation(answer as never);
    draw();
    expect(await screen.findByText(covered)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: covered })).not.toBeInTheDocument();
  });
});

describe('Insights: a counted visit', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
  afterEach(() => { vi.useRealTimers(); });

  it('counts after 1.5 seconds, and not a visit left before', async () => {
    const first = draw();
    await vi.advanceTimersByTimeAsync(500);
    first.unmount();
    await vi.advanceTimersByTimeAsync(1500);
    expect(usageApi.recordView).not.toHaveBeenCalled();
    expect(trackFunnel).not.toHaveBeenCalled();

    const second = draw();
    await vi.advanceTimersByTimeAsync(1500);
    second.unmount();
    draw();
    await vi.advanceTimersByTimeAsync(1500);
    // Every visit counts, unlike the checklist's step.
    expect(usageApi.recordView).toHaveBeenCalledTimes(2);
    expect(usageApi.recordView).toHaveBeenCalledWith('insights');
    expect(trackFunnel).toHaveBeenCalledWith('INSIGHTS_OPENED');
  });

  it.each([[false, 1], [true, 0]])('marks the checklist step (already done: %s)', async (completed, calls) => {
    vi.mocked(onboardingApi.getChecklist).mockResolvedValue({ items: [{ key: 'VIEW_INSIGHTS', completed }], completedCount: 0, totalCount: 6 } as never);
    draw();
    await vi.advanceTimersByTimeAsync(50);
    await vi.advanceTimersByTimeAsync(1600);
    expect(onboardingApi.completeChecklistItem).toHaveBeenCalledTimes(calls);
  });
});

describe('Insights: a link to one section', () => {
  let shown: string[];
  // jsdom has no scrollIntoView of its own, so removing this one puts things back.
  beforeEach(() => {
    shown = [];
    Element.prototype.scrollIntoView = function (this: Element) { shown.push(this.id); };
  });
  afterEach(() => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView'); });

  it('goes to the section once the cards above it have loaded', async () => {
    let answer!: (p: InsightsPage) => void;
    vi.mocked(insightsApi.page).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    draw(['/app']);
    await userEvent.click(screen.getByRole('link', { name: 'See upcoming payments' }));
    await screen.findByRole('heading', { name: 'Still to go out' });
    await screen.findByText('Your bank took ₹590 in charges.');
    expect(shown).toEqual([]);
    answer(page());
    await waitFor(() => expect(shown).toEqual(['coming-up']));
  });

  it('goes to the section when the link is opened in a tab of its own', async () => {
    const opened = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type: 'navigate' }] as never);
    draw(['/app/insights#coming-up']);
    await waitFor(() => expect(shown).toEqual(['coming-up']));
    opened.mockRestore();
  });

  it('leaves the height to the browser on Back or a reload', async () => {
    draw(['/app/insights#coming-up']);
    await screen.findByRole('heading', { name: HEADLINE });
    await screen.findByText('Your bank took ₹590 in charges.');
    expect(shown).toEqual([]);
  });
});

describe('Insights: regular payments and people', () => {
  it('takes a dismissed payment away at once, and brings it back when that was not saved', async () => {
    let fail!: () => void;
    vi.mocked(recurringApi.dismiss).mockReturnValue(new Promise((_, reject) => { fail = () => reject(new Error('offline')); }));
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'See all regular payments' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not recurring: dismiss sample tv' }));
    expect(recurringApi.dismiss).toHaveBeenCalledWith('sample tv');
    expect(screen.queryByText('sample tv')).not.toBeInTheDocument();
    fail();
    expect((await screen.findAllByText('sample tv')).length).toBeGreaterThan(0);
  });

  it('brings back only the one that was not saved, when another was dismissed after it', async () => {
    const [first] = await recurringApi.list();
    const gym = { ...first, merchant: 'sample gym' };
    vi.mocked(recurringApi.list).mockResolvedValueOnce([first, gym]).mockResolvedValue([first]);
    let fail!: () => void;
    vi.mocked(recurringApi.dismiss).mockImplementation((merchant) =>
      (merchant === 'sample gym' ? new Promise(() => {}) : new Promise((_, reject) => { fail = () => reject(new Error('offline')); })));
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'See all regular payments' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not recurring: dismiss sample tv' }));
    await userEvent.click(screen.getByRole('button', { name: 'Not recurring: dismiss sample gym' }));
    fail();
    expect(await screen.findByRole('button', { name: 'Not recurring: dismiss sample tv' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Not recurring: dismiss sample gym' })).not.toBeInTheDocument();
  });

  it('reads "Worth a look" again after a dismissal, so it stops asking about that payment', async () => {
    vi.mocked(recurringApi.dismiss).mockResolvedValue(undefined as never);
    draw(['/app/insights#paid-regularly']);
    const dismiss = await screen.findByRole('button', { name: 'Not recurring: dismiss sample tv' });
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(1));
    await userEvent.click(dismiss);
    await waitFor(() => expect(aiInsightsApi.lookAt).toHaveBeenCalledTimes(2));
  });

  it('confirms a payment, once', async () => {
    vi.mocked(recurringApi.confirm).mockResolvedValue(undefined as never);
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'See all regular payments' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm sample tv as recurring' }));
    expect(await screen.findByRole('button', { name: 'sample tv confirmed as recurring' })).toBeDisabled();
  });

  it('lists who owes whom', async () => {
    vi.mocked(peopleApi.list).mockResolvedValue([
      { personKey: 'vpa:friend.k', label: 'Friend K', owedToUser: 500, since: '2026-08-03', family: false },
    ] as never);
    draw();
    expect(await screen.findByRole('link', { name: 'Friend K owes you ₹500' })).toBeInTheDocument();
  });

  it('reads the month again after a question is answered', async () => {
    vi.mocked(aiInsightsApi.lookAt).mockResolvedValue({ orderedByAi: false, rows: [{ ...fee, kind: 'people', key: 'LENT_CHECK|d-1', people: {
      kind: 'LENT_CHECK', ackKey: 'd-1', txnId: 'd-1', relatedTxnId: null, personKey: 'vpa:friend.k', label: 'Friend K',
      amount: 2000, date: '2026-08-03', category: null, bills: [], owed: null,
    } }] });
    vi.mocked(peopleApi.addEntry).mockResolvedValue({} as never);
    draw();
    await userEvent.click(await screen.findByRole('button', { name: 'Lent to Friend K' }));
    await waitFor(() => expect(insightsApi.page).toHaveBeenCalledTimes(2));
  });
});
