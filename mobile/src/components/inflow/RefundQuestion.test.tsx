import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RefundQuestion } from './RefundQuestion';
import { inflowApi, transactionsApi } from '../../api/endpoints';
import { expectHaptics } from '../../test/haptics';
import type { InflowKind, UnresolvedSender } from '../../types';

jest.mock('../../api/endpoints', () => ({
  inflowApi: { setChoice: jest.fn(), clearChoice: jest.fn() },
  transactionsApi: { linkRefund: jest.fn(), unlinkRefund: jest.fn() },
}));

const inflow = inflowApi as jest.Mocked<typeof inflowApi>;
const txns = transactionsApi as jest.Mocked<typeof transactionsApi>;
const row = {
  id: 'c1', date: '2026-10-31', amount: 280, description: 'UPI TRAIN APP', accountName: 'Savings One',
  refundSuggestion: { purchaseTransactionId: 'p1', label: 'Train App', date: '2026-10-27', amount: 421, costAfter: 141 },
};
const sender: UnresolvedSender = {
  sampleTransactionId: 'c1', label: 'Train App', senderKnown: true, count: 1, senderPaymentCount: 3, total: 280,
  latestDate: '2026-10-31', accountName: 'Savings One', rows: [row],
};
const kinds: InflowKind[] = [
  { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' },
  { id: 'k2', name: 'Money back', countsAsIncome: false, builtIn: 'REFUND' }, // the user may rename it
];
const onChanged = jest.fn();
const onMoreChoices = jest.fn();
const QUESTION = 'Is this a refund for your ₹421 payment on 27 Oct?';

function ask(over: Partial<typeof row> = {}) {
  return render(<RefundQuestion row={{ ...row, ...over }} sender={sender} kinds={kinds} onChanged={onChanged} onMoreChoices={onMoreChoices} />);
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  txns.linkRefund.mockReset().mockResolvedValue({} as never);
  txns.unlinkRefund.mockReset().mockResolvedValue({} as never);
  inflow.setChoice.mockReset().mockResolvedValue({} as never);
  inflow.clearChoice.mockReset().mockResolvedValue({} as never);
});

describe('RefundQuestion', () => {
  it('asks one clear question', () => {
    ask();
    expect(screen.getByText('Train App sent you ₹280 on 31 Oct.')).toBeOnTheScreen();
    expect(screen.getByText(QUESTION)).toBeOnTheScreen();
  });

  it('shows paise, and the year of a purchase made the year before', () => {
    ask({ date: '2027-01-05', amount: 280.5, refundSuggestion: { ...row.refundSuggestion, amount: 421.25 } });
    expect(screen.getByText('Train App sent you ₹280.50 on 5 Jan.')).toBeOnTheScreen();
    expect(screen.getByText('Is this a refund for your ₹421.25 payment on 27 Oct 2026?')).toBeOnTheScreen();
  });

  it('links once on Yes, even on a double tap, says what it cost aloud, and undoes', async () => {
    ask();
    const yes = screen.getByRole('button', { name: 'Yes, refund' });
    // Both before React draws the button as disabled, which is what a fast double tap can do.
    act(() => { fireEvent.press(yes); fireEvent.press(yes); });
    expect(await screen.findByText('Done. This now cost you ₹141.')).toBeOnTheScreen();
    expect(txns.linkRefund).toHaveBeenCalledTimes(1);
    expect(txns.linkRefund).toHaveBeenCalledWith('c1', 'p1');
    expect(onChanged).toHaveBeenLastCalledWith(true);
    expect(announce).toHaveBeenLastCalledWith('Done. This now cost you ₹141.');
    expectHaptics({ success: 1 });

    press('Undo');
    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    expect(txns.unlinkRefund).toHaveBeenCalledWith('c1', true);
    expect(onChanged).toHaveBeenLastCalledWith(false);
    expect(announce).toHaveBeenLastCalledWith(QUESTION);
  });

  it.each([
    ['Refund for something else', 'k2', 'Saved as a refund.'],
    ['Income', 'k1', 'Saved as income.'],
  ])('No, then %s, saves this payment only and undoes', async (choice, kindId, saved) => {
    ask();
    press('No');
    expect(screen.getByText('What was it?')).toBeOnTheScreen();
    expect(announce).toHaveBeenLastCalledWith('What was it?');
    expect(onChanged).not.toHaveBeenCalled();
    press(choice);
    expect(await screen.findByText(saved)).toBeOnTheScreen();
    expect(inflow.setChoice).toHaveBeenCalledWith('c1', kindId, 'ROW');
    press('Undo');
    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
    expect(inflow.clearChoice).toHaveBeenCalledWith('c1', 'ROW');
  });

  it('Not sure stops asking, and undo asks again', async () => {
    ask();
    press('No');
    press('Not sure');
    expect(await screen.findByText('It stays in this list.')).toBeOnTheScreen();
    expect(txns.unlinkRefund).toHaveBeenCalledWith('c1');
    press('Undo');
    await waitFor(() => expect(txns.unlinkRefund).toHaveBeenLastCalledWith('c1', true));
    expect(await screen.findByText(QUESTION)).toBeOnTheScreen();
  });

  it('More choices hands over to the full picker without saving', () => {
    ask();
    press('No');
    press('More choices');
    expect(onMoreChoices).toHaveBeenCalledTimes(1);
    expect(inflow.setChoice).not.toHaveBeenCalled();
  });

  it('keeps the question and says why when saving fails', async () => {
    txns.linkRefund.mockRejectedValue(new Error('offline'));
    ask();
    press('Yes, refund');
    expect(await screen.findByText("We couldn't save this choice. Please try again.")).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Yes, refund' })).toBeEnabled();
    expect(onChanged).not.toHaveBeenCalled();
    expectHaptics({ error: 1 });
  });

  it('keeps What was it? when saving fails, and the result when undo fails', async () => {
    inflow.setChoice.mockRejectedValueOnce(new Error('offline'));
    inflow.clearChoice.mockRejectedValueOnce(new Error('offline'));
    ask();
    press('No');
    press('Income');
    expect(await screen.findByText("We couldn't save this choice. Please try again.")).toBeOnTheScreen();
    press('Income');
    await screen.findByText('Saved as income.');
    press('Undo');
    expect(await screen.findByText("We couldn't undo that choice. Please try again.")).toBeOnTheScreen();
    expect(screen.getByText('Saved as income.')).toBeOnTheScreen();
  });
});
