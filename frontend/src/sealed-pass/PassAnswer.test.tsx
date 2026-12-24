import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PassAnswerPage from '../pages/PassAnswer';
import { AnswerFirst, PassForImport } from './PassImport';
import { passApi, type MyPasses, type PassAnswer, type PassAnswerDetail } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({ passApi: { mine: vi.fn(), answer: vi.fn() } }));

const CATEGORY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const DETAIL: PassAnswerDetail = {
  certain: true, amount: 6240, categoryName: null, categoryId: null, count: 78, sharePct: 18, totalSpent: 34600,
  payments: 112, largest: 18000, largestOn: '2026-11-03',
};
const READY: PassAnswer = {
  state: 'READY', question: 'SMALL_PAYMENTS', answer: DETAIL, from: '2026-11-01', to: '2026-11-30',
  plusUntil: '2027-01-23', plusWaiting: false, plusGiven: true, statementImportIds: ['i1'],
};
const RECEIVED = { question: 'SMALL_PAYMENTS' as const, senderFirstName: 'Asha', friendDays: 30, senderDays: 30, used: false };
const MINE = { enabled: true, canSend: false, blockedReason: 'STATEMENT', received: RECEIVED } as unknown as MyPasses;

function show(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
}
const answers = (over: Partial<PassAnswer>, detail: Partial<PassAnswerDetail> = {}) =>
  vi.mocked(passApi.answer).mockResolvedValue({ ...READY, answer: { ...DETAIL, ...detail }, ...over });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(passApi.mine).mockResolvedValue(MINE);
  answers({});
});

describe('the answer', () => {
  it('shows small payments, their share and the dates they come from', async () => {
    show(<PassAnswerPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Here is your answer' })).toBeInTheDocument();
    expect(screen.getByText('₹6,240')).toBeInTheDocument();
    expect(screen.getByText('78 payments under ₹200.')).toBeInTheDocument();
    expect(screen.getByText('18% of the ₹34,600 you spent')).toBeInTheDocument();
    expect(screen.getByText('In this statement, 1 to 30 November 2026.')).toBeInTheDocument();
    expect(screen.getByText('Fynora sorts payments by name and can get some wrong.')).toBeInTheDocument();
    expect(await screen.findByText("You have Plus until 23 January. Free, from Asha's pass. Nothing to cancel.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the whole statement' }))
      .toHaveAttribute('href', '/app/transactions?from=2026-11-01&to=2026-11-30');
  });

  it('names the category and links to exactly its payments', async () => {
    answers({ question: 'WHERE_IT_WENT' }, { categoryName: 'Rent', categoryId: CATEGORY, amount: 18000, count: 1, sharePct: 52 });
    show(<PassAnswerPage />);
    expect(await screen.findByText('Rent')).toBeInTheDocument();
    expect(screen.getByText('₹18,000 in 1 payment.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See these payments' }))
      .toHaveAttribute('href', `/app/transactions?categoryId=${CATEGORY}&from=2026-11-01&to=2026-11-30`);
  });

  it('never prints a share of 0%', async () => {
    answers({ question: 'EATING_OUT' }, { categoryName: 'Dining', categoryId: CATEGORY, amount: 90, count: 1, sharePct: 0.3 });
    show(<PassAnswerPage />);
    expect(await screen.findByText('Less than 1% of the ₹34,600 you spent')).toBeInTheDocument();
    expect(screen.getByText('1 order or meal.')).toBeInTheDocument();
  });

  it.each([
    ['SMALL_PAYMENTS', 'It has too few small payments to say.'],
    ['WHERE_IT_WENT', 'We could not sort enough of its payments.'],
    ['EATING_OUT', 'We found too few meals and orders to say.'],
  ] as const)('gives no figure as the answer when %s is not certain', async (question, reason) => {
    answers({ question }, { certain: false, amount: null, count: 0, sharePct: null });
    show(<PassAnswerPage />);
    expect(await screen.findByRole('heading', { level: 1, name: "This statement can't answer that well" })).toBeInTheDocument();
    expect(screen.getByText(`${reason} Here is what we know for certain.`)).toBeInTheDocument();
    expect(screen.getByText('You spent')).toBeInTheDocument();
    expect(screen.getByText('₹34,600')).toBeInTheDocument();
    expect(screen.getByText('112 payments. The largest was ₹18,000 on 3 November.')).toBeInTheDocument();
    expect(screen.queryByText(/% of the/)).toBeNull();
  });

  it('copes with a statement that has no spending', async () => {
    answers({ from: null, to: null }, { certain: false, amount: null, count: 0, sharePct: null, totalSpent: 0, payments: 0, largest: null, largestOn: null });
    show(<PassAnswerPage />);
    expect(await screen.findByText('₹0')).toBeInTheDocument();
    expect(screen.getByText('No payments out in this statement.')).toBeInTheDocument();
    expect(screen.queryByText(/In this statement,/)).toBeNull();
    expect(screen.getByRole('link', { name: 'See the whole statement' })).toHaveAttribute('href', '/app/transactions');
  });

  it('says the days are waiting for someone already on Plus, and nothing when none were given', async () => {
    answers({ plusUntil: null, plusWaiting: true });
    const { unmount } = show(<PassAnswerPage />);
    expect(await screen.findByText(/Your free days of Plus start when your current plan ends/)).toBeInTheDocument();
    unmount();
    answers({ plusUntil: null, plusGiven: false });
    show(<PassAnswerPage />);
    await screen.findByText('₹6,240');
    expect(screen.queryByText(/Plus/)).toBeNull();
  });

  it.each([
    ['SEALED', 'Your question is still sealed', 'Add a statement', '/app/import'],
    ['NO_PASS', "You don't have a pass yet", 'Go to Refer and earn', '/app/referrals'],
    ['REMOVED', 'This answer is gone', 'See your transactions', '/app/transactions'],
  ] as const)('%s leads somewhere useful', async (state, heading, link, href) => {
    vi.mocked(passApi.answer).mockResolvedValue({ ...READY, state, answer: null });
    show(<PassAnswerPage />);
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: link })).toHaveAttribute('href', href);
  });

  it('is worked out again on every visit, so a payment put right shows at once', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
    const page = <QueryClientProvider client={client}><MemoryRouter><PassAnswerPage /></MemoryRouter></QueryClientProvider>;
    const first = render(page);
    await screen.findByText('₹6,240');
    first.unmount();
    answers({}, { amount: 6100 });
    render(page);
    expect(await screen.findByText('₹6,100')).toBeInTheDocument();
  });

  it('offers the app once the answer is open', async () => {
    show(<PassAnswerPage />);
    await screen.findByText('₹6,240');
    expect(screen.getByRole('link', { name: 'Get it on Google Play' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /App Store/ })).toBeInTheDocument();
  });

  it('offers to try again when it cannot be loaded', async () => {
    vi.mocked(passApi.answer).mockRejectedValue(new Error('offline'));
    show(<PassAnswerPage />);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('after saving the first statement', () => {
  const normal = <p>Import details</p>;

  it('shows the answer first, with the import details one tap away', async () => {
    show(<AnswerFirst saved={['i1']}>{normal}</AnswerFirst>);
    expect(await screen.findByText('₹6,240')).toBeInTheDocument();
    expect(screen.queryByText('Import details')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'See import details' }));
    expect(screen.getByText('Import details')).toBeInTheDocument();
  });

  it.each([
    ['no pass was opened', () => vi.mocked(passApi.mine).mockResolvedValue({ ...MINE, received: null })],
    ['the answer came from an earlier statement', () => {
      vi.mocked(passApi.mine).mockResolvedValue({ ...MINE, received: { ...RECEIVED, used: true } });
      answers({ statementImportIds: ['i0'] });
    }],
    ['passes cannot be loaded', () => vi.mocked(passApi.mine).mockRejectedValue(new Error('offline'))],
    ['the answer cannot be loaded', () => vi.mocked(passApi.answer).mockRejectedValue(new Error('offline'))],
    ['nothing was saved', () => answers({ state: 'SEALED', answer: null })],
  ])('shows the usual result when %s', async (_why, arrange) => {
    arrange();
    show(<AnswerFirst saved={['i1']}>{normal}</AnswerFirst>);
    expect(await screen.findByText('Import details')).toBeInTheDocument();
    expect(screen.queryByText('Here is your answer')).toBeNull();
  });
});

describe('after saving, when things are slow', () => {
  // Saving is what uses the pass, so after a long review the server already calls it used.
  it('still shows the answer when the pass already reads as used', async () => {
    vi.mocked(passApi.mine).mockResolvedValue({ ...MINE, received: { ...RECEIVED, used: true } });
    show(<AnswerFirst saved={['i1']}><p>Import details</p></AnswerFirst>);
    expect(await screen.findByText('₹6,240')).toBeInTheDocument();
  });

  it.each([
    ['the answer', () => vi.mocked(passApi.answer).mockReturnValue(new Promise(() => {}))],
    ['the pass', () => vi.mocked(passApi.mine).mockReturnValue(new Promise(() => {}))],
  ])('never traps the import details behind %s', async (_what, arrange) => {
    arrange();
    show(<AnswerFirst saved={['i1']}><p>Import details</p></AnswerFirst>);
    await userEvent.click(await screen.findByRole('button', { name: 'See import details' }));
    expect(screen.getByText('Import details')).toBeInTheDocument();
  });
});

describe('on the import page', () => {
  it('keeps the question in sight, and says a check by a person costs them nothing', async () => {
    show(<PassForImport />);
    expect(await screen.findByText('Your question from Asha is still sealed')).toBeInTheDocument();
    expect(screen.getByText('How much do small payments add up to?')).toBeInTheDocument();
    expect(screen.getByText(/up to 48 hours/)).toBeInTheDocument();
  });

  it('offers somewhere to type a code only before the first statement, and only while passes are on', async () => {
    vi.mocked(passApi.mine).mockResolvedValue({ ...MINE, received: null });
    const first = show(<PassForImport />);
    expect(await screen.findByRole('link', { name: 'Have a pass from a friend?' })).toHaveAttribute('href', '/app/referrals');
    first.unmount();
    for (const passes of [{ ...MINE, received: null, blockedReason: null }, { ...MINE, received: null, enabled: false },
      { ...MINE, received: { ...RECEIVED, used: true } }]) {
      vi.mocked(passApi.mine).mockClear().mockResolvedValue(passes as MyPasses);
      const view = show(<PassForImport />);
      await vi.waitFor(() => expect(passApi.mine).toHaveBeenCalled());
      await Promise.resolve();
      expect(view.container.textContent).toBe('');
      view.unmount();
    }
  });
});
