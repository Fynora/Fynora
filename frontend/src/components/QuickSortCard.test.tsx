import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QuickSortCard } from './QuickSortCard';
import { transactionsApi, categoriesApi, peopleApi } from '../api/endpoints';
import type { QuickSortBatch, QuickSortQuestion } from '../types';
import { formatDate } from '../utils/date';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { DASHBOARD_QUICK_SORT_KEY, notNowValue } from '../lib/dashboardQuickSort';
import { trackNavigation } from '../lib/trackNavigation';

vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

vi.mock('../api/endpoints', () => ({
  transactionsApi: {
    quickSort: vi.fn(),
    quickSortAnswer: vi.fn(),
    quickSortMore: vi.fn(),
    quickSortKeepRest: vi.fn(),
    quickSortTag: vi.fn(),
    // Saving a skip, and bringing the skipped questions back: resolved unless a test says otherwise.
    quickSortSkip: vi.fn(() => Promise.resolve({ askAgainAt: null })),
    quickSortAskSkippedAgain: vi.fn(() => Promise.resolve({ cleared: 1 })),
  },
  categoriesApi: { list: vi.fn(), options: vi.fn(), create: vi.fn() },
  peopleApi: { undoRelationship: vi.fn() },
}));

function question(over: Partial<QuickSortQuestion> = {}): QuickSortQuestion {
  return {
    id: 'vpa:sample|EXPENSE',
    anchorTransactionId: 'txn-1',
    kind: 'SHOP',
    payee: 'SAMPLE STORE',
    payments: 3,
    total: 1240,
    latestDate: '2026-09-12',
    largeOneOff: false,
    currentCategory: 'Other',
    answers: ['Groceries', 'Dining', 'Shopping'],
    samples: [{ id: 'txn-1', date: '2026-09-12', description: 'UPI/SAMPLE STORE/REF1', amount: 400, type: 'EXPENSE' }],
    ...over,
  };
}

function batch(questions: QuickSortQuestion[], over: Partial<QuickSortBatch> = {}): QuickSortBatch {
  return {
    questions,
    waitingTotal: 10000,
    rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] },
    ...over,
  };
}

function renderCard() {
  const queryClient = new QueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <QuickSortCard />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function recentRows(n: number): QuickSortQuestion['samples'] {
  return Array.from({ length: n }, (_, i) => ({
    id: `r-${i}`, date: `2026-11-${String(12 - i).padStart(2, '0')}`, description: `UPI/RAVI K/REF${i}`,
    amount: 200 + i, type: 'EXPENSE',
  }));
}

function withPattern(over: Partial<QuickSortQuestion> = {}): QuickSortQuestion {
  return question({
    kind: 'PERSON_PAID', payee: 'RAVI K', answers: ['Personal Transfer', 'Groceries'],
    allPayments: 14, firstDate: '2026-08-03', typicalLow: 150, typicalHigh: 400, recent: recentRows(10), ...over,
  });
}

describe('QuickSortCard pattern line', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(transactionsApi.quickSort).mockReset();
    vi.mocked(transactionsApi.quickSortAnswer).mockReset().mockResolvedValue({ filed: 1 });
    vi.mocked(trackNavigation).mockReset();
  });

  it('opens and closes the payee\'s payments from the pattern line', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    renderCard();
    const line = await screen.findByRole('button', { name: '14 payments since Aug · usually ₹150–₹400' });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/UPI\/RAVI K\/REF0/)).not.toBeInTheDocument();
    await userEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(`${formatDate('2026-11-12')} · ₹200 · UPI/RAVI K/REF0`)).toBeInTheDocument();
    expect(screen.getAllByText(/UPI\/RAVI K\/REF/)).toHaveLength(10);
    await userEvent.click(line);
    expect(screen.queryByText(/UPI\/RAVI K\/REF0/)).not.toBeInTheDocument();
  });

  it('still says how many payments are waiting and how much', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    renderCard();
    expect(await screen.findByText('3 waiting · ₹1,240')).toBeInTheDocument();
  });

  it('closes the list when the next question comes up', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      withPattern(),
      withPattern({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND PERSON' }),
    ]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: /14 payments since Aug/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Groceries' }));
    expect(await screen.findByText('SECOND PERSON')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /14 payments since Aug/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/UPI\/RAVI K\/REF0/)).not.toBeInTheDocument();
  });

  it('links to all payments in Transactions when there are more than shown', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: /14 payments since Aug/ }));
    const link = screen.getByRole('link', { name: 'See all 14 in Transactions' });
    expect(link).toHaveAttribute('href', '/app/transactions?payee=txn-1');
    await userEvent.click(link);
    expect(trackNavigation).toHaveBeenCalledWith('transactions', 'contextual');
  });

  it("hands the Transactions page the payee's name and direction, not in the URL", async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    function Landed() {
      const location = useLocation();
      return <p>landed {location.search} {JSON.stringify(location.state)}</p>;
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<QuickSortCard />} />
            <Route path="/app/transactions" element={<Landed />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    await userEvent.click(await screen.findByRole('button', { name: /14 payments since Aug/ }));
    await userEvent.click(screen.getByRole('link', { name: 'See all 14 in Transactions' }));
    expect(await screen.findByText('landed ?payee=txn-1 {"payee":"RAVI K","incoming":false}')).toBeInTheDocument();
  });

  it('offers no See all link when every payment is listed', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern({ allPayments: 3, recent: recentRows(3) })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: /3 payments since Aug/ }));
    expect(screen.queryByRole('link', { name: /See all/ })).not.toBeInTheDocument();
  });

  it('answers the same with the list open', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: /14 payments since Aug/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Groceries' }));
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith('txn-1', 'Groceries', 'PERSON_PAID');
  });

  it('falls back to today\'s line without a pattern', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    renderCard();
    expect(await screen.findByText(/3 payments/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /payments since/ })).not.toBeInTheDocument();
    expect(screen.getByText('Show payments')).toBeInTheDocument();
  });

  it('works the same on the Dashboard card', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([withPattern()]));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <QuickSortCard variant="dashboard" accountEmail="a@example.com" />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const line = await screen.findByRole('button', { name: '14 payments since Aug · usually ₹150–₹400' });
    await userEvent.click(line);
    expect(screen.getAllByText(/UPI\/RAVI K\/REF/)).toHaveLength(10);
    expect(screen.getByRole('link', { name: 'See all 14 in Transactions' })).toBeInTheDocument();
  });
});

describe('QuickSortCard', () => {
  beforeEach(() => {
    vi.mocked(transactionsApi.quickSort).mockReset();
    vi.mocked(transactionsApi.quickSortAnswer).mockReset().mockResolvedValue({ filed: 1 });
    vi.mocked(transactionsApi.quickSortMore).mockReset().mockResolvedValue({} as any);
    vi.mocked(transactionsApi.quickSortKeepRest).mockReset().mockResolvedValue({ cleared: 2 });
    vi.mocked(transactionsApi.quickSortSkip).mockReset().mockResolvedValue({ askAgainAt: null });
    vi.mocked(transactionsApi.quickSortAskSkippedAgain).mockReset().mockResolvedValue({ cleared: 1 });
    vi.mocked(categoriesApi.list).mockResolvedValue([] as any);
    vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] } as any);
  });

  it('renders nothing when nothing is waiting', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([], { waitingTotal: 0 }));
    const { container } = renderCard();
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('shows the first question with its payee, payments and kind copy', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    renderCard();
    expect(await screen.findByText('SAMPLE STORE')).toBeInTheDocument();
    expect(screen.getByText(/What kind of shop is this\?/)).toBeInTheDocument();
    expect(screen.getByText(/3 payments/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Groceries' })).toBeInTheDocument();
  });

  it('writes the latest payment date the way the rest of the app does', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    renderCard();
    expect(await screen.findByText(`3 payments · ₹1,240 · latest ${formatDate('2026-09-12')}`)).toBeInTheDocument();
  });

  it('a person question asks what the person was paid for', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question({ kind: 'PERSON_PAID' })]));
    renderCard();
    expect(await screen.findByText(/What was this person paid for\?/)).toBeInTheDocument();
  });

  it('money in asks what the money was', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question({ kind: 'MONEY_IN' })]));
    renderCard();
    expect(await screen.findByText(/What was this money\?/)).toBeInTheDocument();
  });

  it('marks a large one-off payment', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question({ largeOneOff: true, payments: 1 })]));
    renderCard();
    expect(await screen.findByText(/Large one-off payment/)).toBeInTheDocument();
  });

  it('answering sends the anchor, category and kind, then shows the next question', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question(),
      question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP' }),
    ]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith('txn-1', 'Groceries', 'SHOP');
    expect(await screen.findByText('SECOND SHOP')).toBeInTheDocument();
  });

  it('a guess offers Correct, which answers with the current category', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question({ kind: 'GUESS', currentCategory: 'Groceries', answers: ['Groceries', 'Dining'] }),
    ]));
    renderCard();
    expect(await screen.findByText(/Fynora thinks: Groceries/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Correct' }));
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith('txn-1', 'Groceries', 'GUESS');
  });

  it('skip saves the skip and moves on without answering', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question(),
      question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP' }),
    ]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('SECOND SHOP')).toBeInTheDocument();
    expect(transactionsApi.quickSortSkip).toHaveBeenCalledWith('vpa:sample|EXPENSE', undefined);
    expect(transactionsApi.quickSortAnswer).not.toHaveBeenCalled();
  });

  // The complaint this fixes: skip, refresh, and the same question was asked again at once.
  it('after a refresh, questions skipped earlier are counted and not asked', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([], { waitingTotal: 500, skipped: 2 }));
    renderCard();
    expect(await screen.findByText("You skipped 2 questions. They're still waiting.")).toBeInTheDocument();
    expect(screen.queryByText(/That's all for now/)).not.toBeInTheDocument();
    expect(transactionsApi.quickSort).toHaveBeenCalledWith();
  });

  it('counts questions skipped earlier with the ones skipped now', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()], { skipped: 2 }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText("You skipped 3 questions. They're still waiting.")).toBeInTheDocument();
  });

  it('a skip that could not be saved still moves on, without an error', async () => {
    vi.mocked(transactionsApi.quickSortSkip).mockRejectedValue(new Error('offline'));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question(),
      question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP' }),
    ]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('SECOND SHOP')).toBeInTheDocument();
    expect(screen.queryByText(/couldn't/)).not.toBeInTheDocument();
  });

  it('the next batch waits until the skip is saved, so it does not ask it again', async () => {
    let saved!: (v: { askAgainAt: string | null }) => void;
    vi.mocked(transactionsApi.quickSortSkip).mockReturnValue(new Promise((r) => { saved = r; }));
    vi.mocked(transactionsApi.quickSort)
      .mockResolvedValueOnce(batch([question()], { rest: { questions: 1, payments: 1, amount: 5, transactionIds: ['r1'] } }))
      .mockResolvedValueOnce(batch([question({ id: 'c', anchorTransactionId: 'txn-3', payee: 'NEXT SHOP' })], { skipped: 1 }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sort 10 more' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(transactionsApi.quickSort).toHaveBeenCalledTimes(1);
    saved({ askAgainAt: null });
    expect(await screen.findByText('NEXT SHOP')).toBeInTheDocument();
    expect(transactionsApi.quickSort).toHaveBeenCalledTimes(2);
  });

  it('after the batch, offers more and stop asking with the exact wording', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()], {
      rest: { questions: 4, payments: 7, amount: 1890, transactionIds: ['r1', 'r2'] },
    }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(await screen.findByRole('button', { name: 'Sort 10 more' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop asking about these' })).toBeInTheDocument();
    expect(screen.getByText(
      '7 payments (₹1,890) stay as Personal Transfer or Other. You can change any of them later in Transactions.',
    )).toBeInTheDocument();
    expect(screen.queryByText(/correct|done|keep as they are/i)).not.toBeInTheDocument();
  });

  it('stop asking sends the rest of the batch', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()], {
      rest: { questions: 2, payments: 2, amount: 90, transactionIds: ['r1', 'r2'] },
    }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop asking about these' }));
    expect(transactionsApi.quickSortKeepRest).toHaveBeenCalledWith(['r1', 'r2']);
    expect(await screen.findByText(/That's all for now/)).toBeInTheDocument();
  });

  it('sort 10 more records it and fetches the next batch, which the server leaves the skipped payee out of', async () => {
    vi.mocked(transactionsApi.quickSort)
      .mockResolvedValueOnce(batch([question(), question({ id: 'b', anchorTransactionId: 'txn-2', payee: 'SKIPPED' })], {
        rest: { questions: 1, payments: 1, amount: 50, transactionIds: ['r1'] },
      }))
      // The server's figures after the 1240 answer and a skip: what it filed is sorted, not waiting.
      .mockResolvedValueOnce(batch([question({ id: 'c', anchorTransactionId: 'txn-3', payee: 'NEXT SHOP' })], {
        waitingTotal: 8000,
        sortedTotal: 2000,
      }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sort 10 more' }));
    expect(transactionsApi.quickSortMore).toHaveBeenCalled();
    expect(transactionsApi.quickSortSkip).toHaveBeenCalledWith('b', undefined);
    expect(transactionsApi.quickSort).toHaveBeenLastCalledWith();
    expect(await screen.findByText('NEXT SHOP')).toBeInTheDocument();
    // Sorted out of everything that waited: 2,000 of 10,000 is 20%.
    expect(screen.getByText(/You've sorted 20% of the money waiting for a category/)).toBeInTheDocument();
  });

  // "Stop asking about these" clears only the payees after the batch. A question skipped in the
  // batch is still waiting, so the card must not call everything sorted or show 100%.
  it('after stopping, still counts a skipped question as waiting', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(
      [question(), question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP' })],
      { waitingTotal: 10000, rest: { questions: 3, payments: 4, amount: 7520, transactionIds: ['r1', 'r2'] } },
    ));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop asking about these' }));
    expect(transactionsApi.quickSortKeepRest).toHaveBeenCalledWith(['r1', 'r2']);
    expect(await screen.findByText("You skipped 1 question. It's still waiting.")).toBeInTheDocument();
    expect(screen.queryByText(/That's all for now/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sort 10 more' })).not.toBeInTheDocument();
    // 1,240 answered, out of 10,000 less the 7,520 that stopped waiting.
    expect(screen.getByText(/You've sorted 50% of the money waiting for a category/)).toBeInTheDocument();
  });

  it('after stopping with nothing skipped, says all sorted at 100%', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()], {
      waitingTotal: 10000, rest: { questions: 3, payments: 4, amount: 8760, transactionIds: ['r1'] },
    }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Stop asking about these' }));
    expect(await screen.findByText(/That's all for now/)).toBeInTheDocument();
    expect(screen.getByText(/You've sorted 100% of the money waiting for a category/)).toBeInTheDocument();
  });

  // Amounts carry paise, and summing them in a different order from the server's total can land a
  // hair under it: 0.7 + 0.1 is 0.7999999999999999 against 0.8. "All sorted" must still say 100%.
  it('says 100% when everything is sorted, whatever the floating point does', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question({ total: 0.7 }),
      question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP', total: 0.1 }),
    ], { waitingTotal: 0.8 }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Dining' }));
    expect(await screen.findByText(/That's all for now/)).toBeInTheDocument();
    expect(screen.getByText(/You've sorted 100% of the money waiting for a category/)).toBeInTheDocument();
  });

  // A tester left Quick sort part-way and came back to 0%: progress counted only this visit. It
  // now counts what earlier visits sorted too.
  it('picks up where the last visit ended', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question(),
      question({ id: 'vpa:second|EXPENSE', anchorTransactionId: 'txn-2', payee: 'SECOND SHOP' }),
    ], { waitingTotal: 6000, sortedTotal: 4000 }));
    renderCard();
    expect(await screen.findByText(/You've sorted 40% of the money waiting for a category/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Groceries' }));
    // (4,000 + 1,240) / 10,000, floored.
    expect(await screen.findByText(/You've sorted 52% of the money waiting for a category/)).toBeInTheDocument();
  });

  it('never says all sorted while skipped questions are still waiting', async () => {
    vi.mocked(transactionsApi.quickSort)
      .mockResolvedValueOnce(batch([question()]))
      .mockResolvedValueOnce(batch([question({ payee: 'ASKED AGAIN' })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText("You skipped 1 question. It's still waiting.")).toBeInTheDocument();
    expect(screen.queryByText(/That's all for now/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ask the skipped ones again' }));
    expect(await screen.findByText('ASKED AGAIN')).toBeInTheDocument();
    expect(transactionsApi.quickSortAskSkippedAgain).toHaveBeenCalledTimes(1);
    expect(transactionsApi.quickSort).toHaveBeenLastCalledWith();
  });

  it('says so when the skipped questions cannot be brought back', async () => {
    vi.mocked(transactionsApi.quickSortAskSkippedAgain).mockRejectedValue(new Error('boom'));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([], { waitingTotal: 500, skipped: 1 }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask the skipped ones again' }));
    expect(await screen.findByText("We couldn't bring the skipped questions back. Please try again.")).toBeInTheDocument();
    expect(screen.getByText("You skipped 1 question. It's still waiting.")).toBeInTheDocument();
    expect(transactionsApi.quickSort).toHaveBeenCalledTimes(1);
  });

  it('stays visible with the skipped message when Sort 10 more comes back empty', async () => {
    vi.mocked(transactionsApi.quickSort)
      .mockResolvedValueOnce(batch([question()], { rest: { questions: 1, payments: 1, amount: 5, transactionIds: ['r1'] } }))
      .mockResolvedValueOnce(batch([], { waitingTotal: 5, skipped: 1 }));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sort 10 more' }));
    expect(await screen.findByText("You skipped 1 question. It's still waiting.")).toBeInTheDocument();
  });

  it('a failed answer keeps the question and says so', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    vi.mocked(transactionsApi.quickSortAnswer).mockRejectedValue(new Error('boom'));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(await screen.findByText("We couldn't save that answer. Please try again.")).toBeInTheDocument();
    expect(screen.getByText('SAMPLE STORE')).toBeInTheDocument();
  });

  // Spec 2026-11-15-quick-sort-answer-payoff-design.md: one line after each answer.
  const REMEMBERED = '✓ Groceries · 3 payments filed (₹2,400). Fynora will remember this for SAMPLE STORE.';

  it('after an answer, says what it filed and that Fynora will remember the payee', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question(),
      question({ id: 'vpa:other|EXPENSE', anchorTransactionId: 'txn-2', payee: 'OTHER SHOP' })]));
    vi.mocked(transactionsApi.quickSortAnswer).mockResolvedValue({ filed: 3, amount: 2400, remembered: true });
    renderCard();
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/^$/);
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(REMEMBERED));
    expect(await screen.findByText('OTHER SHOP')).toBeInTheDocument();
  });

  it('replaces the line on the next answer and clears it on a skip', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question(),
      question({ id: 'vpa:other|EXPENSE', anchorTransactionId: 'txn-2', payee: 'OTHER SHOP' }),
      question({ id: 'vpa:third|EXPENSE', anchorTransactionId: 'txn-3', payee: 'THIRD SHOP' })]));
    vi.mocked(transactionsApi.quickSortAnswer)
      .mockResolvedValueOnce({ filed: 3, amount: 2400, remembered: true })
      .mockResolvedValueOnce({ filed: 1, amount: 99, remembered: true });
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(REMEMBERED));
    await screen.findByText('OTHER SHOP');
    await userEvent.click(screen.getByRole('button', { name: 'Dining' }));
    await waitFor(() => expect(screen.getByRole('status'))
      .toHaveTextContent('✓ Dining · 1 payment filed (₹99). Fynora will remember this for OTHER SHOP.'));
    await screen.findByText('THIRD SHOP');
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('shows the line together with "All sorted" after the last answer', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    vi.mocked(transactionsApi.quickSortAnswer).mockResolvedValue({ filed: 3, amount: 2400, remembered: true });
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(await screen.findByText(/That's all for now/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(REMEMBERED);
  });

  it('a failed answer shows no line', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    vi.mocked(transactionsApi.quickSortAnswer).mockRejectedValue(new Error('boom'));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(await screen.findByText("We couldn't save that answer. Please try again.")).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^$/);
  });

  it('an older server that sends only the count gets "Filed as"', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    vi.mocked(transactionsApi.quickSortAnswer).mockResolvedValue({ filed: 3 });
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('✓ Filed as Groceries.'));
    expect(screen.getByRole('status')).not.toHaveTextContent(/undefined|NaN/);
  });
});

describe('QuickSortCard on the Dashboard', () => {
  const EMAIL = 'a@example.com';

  function shops(n: number): QuickSortQuestion[] {
    return Array.from({ length: n }, (_, i) =>
      question({ id: `vpa:shop${i + 1}|EXPENSE`, anchorTransactionId: `txn-${i + 1}`, payee: `SHOP ${i + 1}` }));
  }

  function renderDashboardCard() {
    const queryClient = new QueryClient();
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <QuickSortCard variant="dashboard" accountEmail={EMAIL} />
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.mocked(transactionsApi.quickSort).mockReset();
    vi.mocked(transactionsApi.quickSortAnswer).mockReset().mockResolvedValue({ filed: 1 });
    vi.mocked(transactionsApi.quickSortMore).mockReset().mockResolvedValue({} as any);
    vi.mocked(transactionsApi.quickSortKeepRest).mockReset().mockResolvedValue({ cleared: 2 });
    vi.mocked(transactionsApi.quickSortSkip).mockReset().mockResolvedValue({ askAgainAt: null });
    vi.mocked(transactionsApi.quickSortAskSkippedAgain).mockReset().mockResolvedValue({ cleared: 1 });
    vi.mocked(categoriesApi.list).mockResolvedValue([] as any);
    vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] } as any);
  });

  it('asks at most three questions, then says how many payees are still waiting', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(5), {
      rest: { questions: 4, payments: 9, amount: 900, transactionIds: [] },
    }));
    renderDashboardCard();
    expect(await screen.findByText('Sort a few payments')).toBeInTheDocument();
    for (const payee of ['SHOP 1', 'SHOP 2', 'SHOP 3']) {
      expect(await screen.findByText(payee)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Groceries' }));
    }
    expect(await screen.findByText('6 people or businesses still to sort')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Quick sort' })).toHaveAttribute('href', '/app/transactions?sort=1');
    expect(screen.queryByText('SHOP 4')).not.toBeInTheDocument();
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledTimes(3);
  });

  it('shows the payoff line after an answer, and above the ending', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(5), {
      rest: { questions: 4, payments: 9, amount: 900, transactionIds: [] },
    }));
    vi.mocked(transactionsApi.quickSortAnswer).mockResolvedValue({ filed: 2, amount: 500, remembered: true });
    renderDashboardCard();
    for (const payee of ['SHOP 1', 'SHOP 2', 'SHOP 3']) {
      expect(await screen.findByText(payee)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Groceries' }));
      await waitFor(() => expect(screen.getByRole('status'))
        .toHaveTextContent(`✓ Groceries · 2 payments filed (₹500). Fynora will remember this for ${payee}.`));
    }
    expect(await screen.findByText('6 people or businesses still to sort')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Fynora will remember this for SHOP 3.');
  });

  it('records the way to the full Quick sort as a contextual navigation', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(1), {
      rest: { questions: 2, payments: 4, amount: 400, transactionIds: [] },
    }));
    renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Open Quick sort' }));
    expect(trackNavigation).toHaveBeenCalledWith('transactions', 'contextual');
  });

  it('sends the Dashboard source with the batch and the answer', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(2)));
    renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(transactionsApi.quickSort).toHaveBeenCalledWith(false, 'DASHBOARD');
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith('txn-1', 'Groceries', 'SHOP', 'DASHBOARD');
  });

  it('never offers Stop asking about these or Sort 10 more', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(1), {
      rest: { questions: 4, payments: 9, amount: 900, transactionIds: ['t9'] },
    }));
    renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    expect(await screen.findByText('4 people or businesses still to sort')).toBeInTheDocument();
    expect(screen.queryByText('Stop asking about these')).not.toBeInTheDocument();
    expect(screen.queryByText(/Sort 10 more/)).not.toBeInTheDocument();
  });

  it('skip moves to the next question and counts toward the three', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(4)));
    renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('SHOP 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('4 people or businesses still to sort')).toBeInTheDocument();
    expect(transactionsApi.quickSortAnswer).not.toHaveBeenCalled();
    expect(transactionsApi.quickSortSkip).toHaveBeenCalledTimes(3);
    expect(transactionsApi.quickSortSkip).toHaveBeenCalledWith(shops(1)[0].id, 'DASHBOARD');
  });

  // Skipped on an earlier visit: the Dashboard does not come back to say they are still waiting.
  it('renders nothing when the only questions left were skipped earlier', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([], { waitingTotal: 500, skipped: 2 }));
    const { container } = renderDashboardCard();
    await waitFor(() => expect(transactionsApi.quickSort).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it('Not now hides the card and remembers today for this account', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(2)));
    const { container } = renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(container).toBeEmptyDOMElement();
    expect(localStorage.getItem(DASHBOARD_QUICK_SORT_KEY)).toBe(notNowValue(EMAIL, new Date()));
  });

  it('renders nothing and fetches nothing when hidden earlier today', async () => {
    localStorage.setItem(DASHBOARD_QUICK_SORT_KEY, notNowValue(EMAIL, new Date()));
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(2)));
    const { container } = renderDashboardCard();
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
    expect(transactionsApi.quickSort).not.toHaveBeenCalled();
  });

  it('still shows the card when storage cannot be read', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(1)));
    renderDashboardCard();
    expect(await screen.findByText('SHOP 1')).toBeInTheDocument();
  });

  it('a one-question batch ends without a zero count', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch(shops(1)));
    const { container } = renderDashboardCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Groceries' }));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByText(/0 payees/)).not.toBeInTheDocument();
  });

  it('renders nothing for an empty batch', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([], { waitingTotal: 0 }));
    const { container } = renderDashboardCard();
    await waitFor(() => expect(transactionsApi.quickSort).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('renders nothing, and no error, when the batch fails to load', async () => {
    vi.mocked(transactionsApi.quickSort).mockRejectedValue(new Error('down'));
    const { container } = renderDashboardCard();
    await waitFor(() => expect(transactionsApi.quickSort).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe('QuickSortCard who step', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(transactionsApi.quickSort).mockReset();
    vi.mocked(transactionsApi.quickSortAnswer).mockReset().mockResolvedValue({ filed: 1 });
    vi.mocked(categoriesApi.list).mockResolvedValue([] as any);
    vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] } as any);
  });

  const unknownPayee = (over: Partial<QuickSortQuestion> = {}) => question({
    kind: 'GUESS', currentCategory: null, askWho: true, answers: ['Groceries', 'Dining'],
    answersByWho: { PERSON: ['Personal Transfer', 'Rent'], BUSINESS: ['Groceries', 'Shopping'], FINANCIAL_INSTITUTION: ['Loan EMI'] },
    ...over,
  });

  it('asks who the payee is first when the server asks for it', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee()]));
    renderCard();
    expect(await screen.findByRole('group', { name: 'Who is this?' })).toBeInTheDocument();
  });

  it('shows no who step when the server does not ask for it', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([question()]));
    renderCard();
    await screen.findByText('SAMPLE STORE');
    expect(screen.queryByRole('group', { name: 'Who is this?' })).not.toBeInTheDocument();
  });

  it('picking Person swaps the answers to the person list and asks the person question', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee({ kind: 'SHOP' })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Person' }));
    expect(screen.getByRole('button', { name: 'Rent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Groceries' })).not.toBeInTheDocument();
    expect(screen.getByText('What was this person paid for?')).toBeInTheDocument();
  });

  it('sends the who answer with the category', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee()]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Shop' }));
    await userEvent.click(screen.getByRole('button', { name: 'Shopping' }));
    await waitFor(() => expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith(
      'txn-1', 'Shopping', 'GUESS', undefined, 'BUSINESS'));
  });

  it('Not sure keeps the first list and sends no who', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee()]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Not sure' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dining' }));
    await waitFor(() => expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith(
      'txn-1', 'Dining', 'GUESS', undefined, null));
  });

  it('starts the next question with no who picked', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee(), unknownPayee({ id: 'q2', anchorTransactionId: 'txn-2', payee: 'NEXT PAYEE' })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Person' }));
    await userEvent.click(screen.getByRole('button', { name: 'Rent' }));
    await screen.findByText('NEXT PAYEE');
    expect(screen.getByRole('button', { name: 'Person' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Groceries' })).toBeInTheDocument();
  });

  it('keeps the money-in question after a who is picked', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee({ kind: 'MONEY_IN', answersByWho: {} })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Person' }));
    expect(screen.getByText('What was this money?')).toBeInTheDocument();
    expect(screen.queryByText('What was this person paid for?')).not.toBeInTheDocument();
  });

  it("keeps Fynora's guess on a guessed question after a who is picked", async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([unknownPayee({ currentCategory: 'Personal Transfer', answers: ['Personal Transfer', 'Groceries'] })]));
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Person' }));
    expect(screen.getByText('Fynora thinks: Personal Transfer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Correct' })).toBeInTheDocument();
  });
});

describe('QuickSortCard "Who is X to you?"', () => {
  const cook = (over: Partial<QuickSortQuestion> = {}) => question({
    id: 'vpa:samplecook@okaxis|EXPENSE', anchorTransactionId: 'txn-cook', kind: 'PERSON_PAID', payee: 'Sample Cook',
    answers: ['Personal Transfer', 'Friend Repayment'], canTag: true, ...over,
  });
  const next = question({ id: 'vpa:next|EXPENSE', anchorTransactionId: 'txn-next', payee: 'NEXT STORE' });

  function renderVariant(variant: 'full' | 'dashboard') {
    const queryClient = new QueryClient();
    return render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <QuickSortCard variant={variant} accountEmail="a@example.com" />
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(transactionsApi.quickSort).mockReset();
    vi.mocked(transactionsApi.quickSortAnswer).mockReset().mockResolvedValue({ filed: 1 });
    vi.mocked(transactionsApi.quickSortTag).mockReset();
    vi.mocked(peopleApi.undoRelationship).mockReset().mockResolvedValue({ restored: 3 });
    vi.mocked(categoriesApi.list).mockResolvedValue([] as any);
    vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] } as any);
  });

  for (const variant of ['full', 'dashboard'] as const) {
    it(`${variant}: offers Cook, Maid, Driver, Landlord, Family, Friend and More… when the person can be tagged`, async () => {
      vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
      renderVariant(variant);

      const line = await screen.findByRole('group', { name: 'Who is Sample Cook to you?' });
      const names = Array.from(line.querySelectorAll('button')).map((b) => b.textContent);
      expect(names).toEqual(['Cook', 'Maid', 'Driver', 'Landlord', 'Family', 'Friend', 'More…']);
    });

    it(`${variant}: a service tag files the person, says what it filed and moves on`, async () => {
      vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
      vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
        filed: 3, amount: 1500, categoryName: 'Household help', undoId: 'undo-1',
        personKey: 'vpa:samplecook@okaxis', answered: true,
      });
      renderVariant(variant);

      await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));

      expect(transactionsApi.quickSortTag).toHaveBeenCalledWith('txn-cook', 'COOK',
        variant === 'dashboard' ? 'DASHBOARD' : undefined, undefined);
      expect(await screen.findByText('✓ Sample Cook saved as your Cook. 3 payments filed as Household help (₹1,500).')).toBeInTheDocument();
      expect(screen.getByText('NEXT STORE')).toBeInTheDocument();
      expect(transactionsApi.quickSortAnswer).not.toHaveBeenCalled();
    });

    it(`${variant}: Undo after a service tag puts it back`, async () => {
      vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
      vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
        filed: 3, amount: 1500, categoryName: 'Household help', undoId: 'undo-1',
        personKey: 'vpa:samplecook@okaxis', answered: true,
      });
      renderVariant(variant);
      await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));

      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

      expect(peopleApi.undoRelationship).toHaveBeenCalledWith({
        personKey: 'vpa:samplecook@okaxis', undoId: 'undo-1', relationship: 'COOK', previousRelationship: null,
      });
      expect(await screen.findByText('Undone.')).toBeInTheDocument();
    });
  }

  it('Family tags as Relative, keeps the question, and its answers still file it', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 0, amount: 0, categoryName: null, undoId: null, personKey: 'vpa:samplecook@okaxis', answered: false,
    });
    renderVariant('full');

    await userEvent.click(await screen.findByRole('button', { name: 'Family' }));

    expect(transactionsApi.quickSortTag).toHaveBeenCalledWith('txn-cook', 'RELATIVE', undefined, undefined);
    expect(await screen.findByText('✓ Sample Cook saved as your Relative.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Who is Sample Cook to you?' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Personal Transfer' }));
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledWith('txn-cook', 'Personal Transfer', 'PERSON_PAID');
  });

  it('More… opens every tag, grouped, and a pick is sent', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 1, amount: 300, categoryName: 'Education', undoId: 'undo-2', personKey: 'vpa:samplecook@okaxis', answered: true,
    });
    renderVariant('full');
    const line = await screen.findByRole('group', { name: 'Who is Sample Cook to you?' });

    await userEvent.click(within(line).getByRole('button', { name: 'More…' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Who is Sample Cook to you?' }), 'TUTOR');

    expect(transactionsApi.quickSortTag).toHaveBeenCalledWith('txn-cook', 'TUTOR', undefined, undefined);
  });

  it('shows no line when the person cannot be tagged', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook({ canTag: false })]));
    renderVariant('full');

    await screen.findByText('Sample Cook');
    expect(screen.queryByRole('group', { name: 'Who is Sample Cook to you?' })).not.toBeInTheDocument();
  });

  it('on a "Who is this?" question shows the line only once Person is picked, and sends that answer', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook({
      kind: 'GUESS', currentCategory: 'Other', askWho: true,
      answersByWho: { PERSON: ['Personal Transfer'], BUSINESS: ['Groceries'], FINANCIAL_INSTITUTION: ['Loan EMI'] },
    }), next]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 1, amount: 300, categoryName: 'Household help', undoId: 'undo-3', personKey: 'vpa:samplecook@okaxis', answered: true,
    });
    renderVariant('full');
    await screen.findByText('Sample Cook');
    expect(screen.queryByRole('group', { name: 'Who is Sample Cook to you?' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Who is Sample Cook to you?' })).getByRole('button', { name: 'Maid' }));

    expect(transactionsApi.quickSortTag).toHaveBeenCalledWith('txn-cook', 'MAID', undefined, 'PERSON');
  });

  it('Undo puts back the tag the person had before, as the server reported it', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 3, amount: 1500, categoryName: 'Household help', undoId: 'undo-1',
      personKey: 'vpa:samplecook@okaxis', answered: true, previousRelationship: 'MAID',
    });
    renderVariant('full');
    await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(peopleApi.undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:samplecook@okaxis', undoId: 'undo-1', relationship: 'COOK', previousRelationship: 'MAID',
    });
  });

  it('a batch loaded again offers the line when the server does (after an Undo, say)', async () => {
    vi.mocked(transactionsApi.quickSort)
      .mockResolvedValueOnce(batch([cook(), next]))
      .mockResolvedValueOnce(batch([cook()]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 3, amount: 1500, categoryName: 'Household help', undoId: 'undo-1',
      personKey: 'vpa:samplecook@okaxis', answered: true,
    });
    renderVariant('full');
    await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByText('Undone.');
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Ask the skipped ones again' }));

    expect(await screen.findByRole('group', { name: 'Who is Sample Cook to you?' })).toBeInTheDocument();
  });

  it('Undo of a tag that answered puts the money back as waiting: a skipped question, not sorted', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook({ total: 5000 })]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 2, amount: 5000, categoryName: 'Household help', undoId: 'undo-1',
      personKey: 'vpa:samplecook@okaxis', answered: true,
    });
    renderVariant('full');
    await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));
    expect(await screen.findByText(/That's all for now/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByText(/You skipped 1 question/)).toBeInTheDocument();
    expect(screen.getByText("You've sorted 0% of the money waiting for a category")).toBeInTheDocument();
  });

  it('Dashboard: a tag on the last question keeps the card for its Undo, then says the payee is waiting', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook({ total: 5000 })]));
    vi.mocked(transactionsApi.quickSortTag).mockResolvedValue({
      filed: 2, amount: 5000, categoryName: 'Household help', undoId: 'undo-1',
      personKey: 'vpa:samplecook@okaxis', answered: true,
    });
    renderVariant('dashboard');
    await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));

    expect(await screen.findByText(/1 person or business still to sort/)).toBeInTheDocument();
  });

  it('a failed tag says so and keeps the question', async () => {
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([cook(), next]));
    vi.mocked(transactionsApi.quickSortTag).mockRejectedValue(new Error('boom'));
    renderVariant('full');

    await userEvent.click(await screen.findByRole('button', { name: 'Cook' }));

    expect(await screen.findByText("We couldn't save that answer. Please try again.")).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Who is Sample Cook to you?' })).toBeInTheDocument();
  });
});

describe('QuickSortCard — making a category for a question', () => {
  const COFFEE = { id: 'c-1', name: 'Coffee', isSystem: false, icon: 'coffee', color: 'orange' };
  const TEA = { id: 'c-2', name: 'Tea', isSystem: false, icon: 'coffee', color: 'orange' };
  const answered = { filed: 3 };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(categoriesApi.list).mockResolvedValue([COFFEE]);
    vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] });
    vi.mocked(transactionsApi.quickSort).mockResolvedValue(batch([
      question({ id: 'q-1', anchorTransactionId: 'txn-1', payee: 'FIRST STORE' }),
      question({ id: 'q-2', anchorTransactionId: 'txn-2', payee: 'SECOND STORE' }),
      question({ id: 'q-3', anchorTransactionId: 'txn-3', payee: 'THIRD STORE' }),
    ]));
  });

  async function openBox(name: string) {
    await userEvent.click(await screen.findByRole('button', { name: 'More…' }));
    await userEvent.click(screen.getByRole('combobox'));
    await userEvent.click(await screen.findByRole('button', { name: 'New category' }));
    await userEvent.type(screen.getByPlaceholderText('Category name'), name);
  }

  it.each([['Save', 'Tea'], ['Use Coffee', 'coffee']])('%s pressed twice answers one question, not two', async (button, name) => {
    let finish = () => {};
    vi.mocked(categoriesApi.create).mockResolvedValue(TEA);
    vi.mocked(transactionsApi.quickSortAnswer).mockImplementation(() => new Promise((r) => { finish = () => r(answered); }));
    renderCard();
    await openBox(name);

    await userEvent.click(await screen.findByRole('button', { name: button }));
    await waitFor(() => expect(transactionsApi.quickSortAnswer).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: button }));
    finish();

    expect(await screen.findByText(/SECOND STORE/)).toBeInTheDocument();
    expect(transactionsApi.quickSortAnswer).toHaveBeenCalledTimes(1);
  });

  it('does not answer a question skipped while its category was being saved', async () => {
    let finish = () => {};
    vi.mocked(categoriesApi.create).mockImplementation(() => new Promise((r) => { finish = () => r(TEA); }));
    vi.mocked(transactionsApi.quickSortAnswer).mockResolvedValue(answered);
    renderCard();
    await openBox('Tea');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    finish();

    await waitFor(() => expect(categoriesApi.list).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/SECOND STORE/)).toBeInTheDocument();
    expect(transactionsApi.quickSortAnswer).not.toHaveBeenCalled();
  });

  it('starts the next question with the list of categories, not the last question’s new one', async () => {
    renderCard();
    await openBox('Tea');
    await userEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await userEvent.click(await screen.findByRole('button', { name: 'More…' }));
    expect(screen.queryByPlaceholderText('Category name')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });
});
