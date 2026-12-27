import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RefundQuestion } from './RefundQuestion';
import { inflowApi, transactionsApi, type UnresolvedSender } from '../../api/endpoints';

vi.mock('../../api/endpoints', () => ({
  inflowApi: { setChoice: vi.fn(), clearChoice: vi.fn() },
  transactionsApi: { linkRefund: vi.fn(), unlinkRefund: vi.fn() },
}));

const row = {
  id: 'c1', date: '2026-10-31', amount: 280, description: 'UPI TRAIN APP', accountName: 'Savings One',
  refundSuggestion: { purchaseTransactionId: 'p1', label: 'Train App', date: '2026-10-27', amount: 421, costAfter: 141 },
};
const sender: UnresolvedSender = {
  sampleTransactionId: 'c1', label: 'Train App', senderKnown: true, count: 1, senderPaymentCount: 3, total: 280,
  latestDate: '2026-10-31', accountName: 'Savings One', rows: [row],
};
const kinds = [
  { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' as const },
  { id: 'k2', name: 'Money back', countsAsIncome: false, builtIn: 'REFUND' as const }, // the user may rename it
];
const onChanged = vi.fn();
const onMoreChoices = vi.fn();
let slowClock: MockInstance<typeof performance.now>;

function ask(over: Partial<typeof row> = {}) {
  return render(<RefundQuestion row={{ ...row, ...over }} sender={sender} kinds={kinds} onChanged={onChanged} onMoreChoices={onMoreChoices} />);
}
const button = (name: string) => screen.getByRole('button', { name });

describe('RefundQuestion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(transactionsApi.linkRefund).mockReset().mockResolvedValue({} as never);
    vi.mocked(transactionsApi.unlinkRefund).mockReset().mockResolvedValue({} as never);
    vi.mocked(inflowApi.setChoice).mockReset().mockResolvedValue({} as never);
    vi.mocked(inflowApi.clearChoice).mockReset().mockResolvedValue({} as never);
    // After an answer is saved, React can pause between drawing the result and running the effect
    // that moves focus to it. It pauses only when the draw took longer than its 5 ms time slice,
    // so a fast machine never shows the gap and a slow one sometimes does. Making every look at
    // the clock cost 10 ms forces that pause on every run, so a check that reads focus without
    // waiting for it fails here every time instead of now and then on CI.
    let now = performance.now();
    slowClock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
  });
  afterEach(() => slowClock.mockRestore());

  it('asks one clear question', () => {
    ask();
    expect(screen.getByText('Train App sent you ₹280 on 31 Oct.')).toBeInTheDocument();
    expect(screen.getByText('Is this a refund for your ₹421 payment on 27 Oct?')).toBeInTheDocument();
  });

  it('shows paise, and the year of a purchase made the year before', () => {
    ask({ date: '2027-01-05', amount: 280.5, refundSuggestion: { ...row.refundSuggestion, amount: 421.25 } });
    expect(screen.getByText('Train App sent you ₹280.50 on 5 Jan.')).toBeInTheDocument();
    expect(screen.getByText('Is this a refund for your ₹421.25 payment on 27 Oct 2026?')).toBeInTheDocument();
  });

  it('links once on Yes, even on a double click, says what it cost, and undoes', async () => {
    ask();
    // Both before React draws the button as disabled, which is what a fast double click can do.
    act(() => { const yes = button('Yes, refund'); yes.click(); yes.click(); });
    const result = await screen.findByText('Done. This now cost you ₹141.');
    expect(transactionsApi.linkRefund).toHaveBeenCalledTimes(1);
    expect(transactionsApi.linkRefund).toHaveBeenCalledWith('c1', 'p1');
    expect(onChanged).toHaveBeenLastCalledWith(true);
    expect(result).toHaveAttribute('role', 'status');
    await waitFor(() => expect(result).toHaveFocus());

    await userEvent.click(button('Undo'));
    expect(await screen.findByText('Is this a refund for your ₹421 payment on 27 Oct?')).toBeInTheDocument();
    expect(transactionsApi.unlinkRefund).toHaveBeenCalledWith('c1', true);
    expect(onChanged).toHaveBeenLastCalledWith(false);
  });

  it.each([
    ['Refund for something else', 'k2', 'Saved as a refund.'],
    ['Income', 'k1', 'Saved as income.'],
  ])('No, then %s, saves this payment only and undoes', async (choice, kindId, saved) => {
    ask();
    await userEvent.click(button('No'));
    expect(screen.getByText('What was it?')).toHaveFocus();
    expect(onChanged).not.toHaveBeenCalled();
    await userEvent.click(button(choice));
    const result = await screen.findByText(saved);
    await waitFor(() => expect(result).toHaveFocus());
    expect(inflowApi.setChoice).toHaveBeenCalledWith('c1', kindId, 'ROW');
    await userEvent.click(button('Undo'));
    await waitFor(() => expect(inflowApi.clearChoice).toHaveBeenCalledWith('c1', 'ROW'));
    expect(await screen.findByRole('button', { name: 'Yes, refund' })).toBeInTheDocument();
  });

  it('Not sure stops asking, and undo asks again', async () => {
    ask();
    await userEvent.click(button('No'));
    await userEvent.click(button('Not sure'));
    expect(await screen.findByText('It stays in this list.')).toBeInTheDocument();
    expect(transactionsApi.unlinkRefund).toHaveBeenCalledWith('c1');
    await userEvent.click(button('Undo'));
    await waitFor(() => expect(transactionsApi.unlinkRefund).toHaveBeenLastCalledWith('c1', true));
  });

  it('More choices hands over to the full picker without saving', async () => {
    ask();
    await userEvent.click(button('No'));
    await userEvent.click(button('More choices'));
    expect(onMoreChoices).toHaveBeenCalledTimes(1);
    expect(inflowApi.setChoice).not.toHaveBeenCalled();
  });

  it("keeps the question and says why when the server refuses", async () => {
    vi.mocked(transactionsApi.linkRefund).mockRejectedValue({ response: { data: { message: 'This is more than what is left of that purchase.' } } });
    ask();
    await userEvent.click(button('Yes, refund'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This is more than what is left of that purchase.');
    expect(button('Yes, refund')).toBeEnabled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('keeps What was it? when saving fails, and the result when undo fails', async () => {
    vi.mocked(inflowApi.setChoice).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(inflowApi.clearChoice).mockRejectedValueOnce(new Error('offline'));
    ask();
    await userEvent.click(button('No'));
    await userEvent.click(button('Income'));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save this choice. Please try again.");
    await userEvent.click(button('Income'));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't undo that choice. Please try again.");
    expect(screen.getByText('Saved as income.')).toBeInTheDocument();
  });
});
