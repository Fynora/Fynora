import { AccessibilityInfo } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefundDetails } from './RefundDetails';
import { inflowApi, transactionsApi } from '../api/endpoints';
import { expectHaptics } from '../test/haptics';
import type { RefundView } from '../types';

jest.mock('../api/endpoints', () => ({
  inflowApi: { kinds: jest.fn(), setChoice: jest.fn(), clearChoice: jest.fn() },
  transactionsApi: { linkRefund: jest.fn(), unlinkRefund: jest.fn() },
}));

const inflow = inflowApi as jest.Mocked<typeof inflowApi>;
const txns = transactionsApi as jest.Mocked<typeof transactionsApi>;
const nothing: RefundView = {
  purchase: null, refunds: [], youPaid: null, splitBill: false, reason: null, unlinkedByYou: false, lowersSpending: false,
};
const linked: RefundView = {
  ...nothing, purchase: { id: 'p1', label: 'Exampletrip', date: '2026-10-11', amount: 1346 }, reason: 'It came from the same shop.',
};
const unlinked: RefundView = { ...nothing, unlinkedByYou: true };
const undoneRow = { id: 'r1', reconciliationStatus: 'OK' };
const linkedRow = { id: 'r1', reconciliationStatus: 'REFUND' };

const onOpenPurchase = jest.fn();
const onChanged = jest.fn();
const onMoreChoices = jest.fn();
let client: QueryClient;
const view = (refund: RefundView, date = '2026-10-20') => (
  <QueryClientProvider client={client}>
    <RefundDetails transactionId="r1" date={date} refund={refund} onOpenPurchase={onOpenPurchase} onChanged={onChanged}
      onMoreChoices={onMoreChoices} />
  </QueryClientProvider>
);
const button = (name: string) => screen.getByRole('button', { name });

/** Renders a linked refund whose sheet shows `after` once "Not this purchase" is saved. */
async function undoLink(after: RefundView) {
  const { rerender } = render(view(linked));
  onChanged.mockImplementation(async () => { rerender(view(after)); });
  fireEvent.press(button('Not this purchase'));
  await screen.findByText('Not linked to a purchase');
  return rerender;
}

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  onOpenPurchase.mockReset().mockResolvedValue(undefined);
  onChanged.mockReset().mockResolvedValue(undefined);
  txns.linkRefund.mockReset().mockResolvedValue(linkedRow as never);
  txns.unlinkRefund.mockReset().mockResolvedValue(undoneRow as never);
  inflow.setChoice.mockReset().mockResolvedValue({} as never);
  inflow.clearChoice.mockReset().mockResolvedValue({} as never);
  inflow.kinds.mockReset().mockResolvedValue([
    { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' },
    { id: 'k2', name: 'Refund', countsAsIncome: false, builtIn: 'REFUND' },
  ]);
});

describe('RefundDetails', () => {
  it('lists each refund of a purchase and what it cost in the end', () => {
    render(view({ ...nothing, refunds: [
      { id: 'a', date: '2026-10-20', amount: 1000 }, { id: 'b', date: '2027-01-02', amount: 205.5 },
    ], youPaid: 140.5 }, '2026-10-11'));
    expect(screen.getByText('Refunded on 20 Oct: −₹1,000')).toBeOnTheScreen();
    expect(screen.getByText('Refunded on 2 Jan 2027: −₹205.50')).toBeOnTheScreen();
    expect(screen.getByText('You paid: ₹140.50')).toBeOnTheScreen();
  });

  it('says "After refund" on a split bill, where the user paid only their share', () => {
    render(view({ ...nothing, refunds: [{ id: 'a', date: '2026-10-20', amount: 1205 }], youPaid: 141, splitBill: true }));
    expect(screen.getByText('After refund: ₹141')).toBeOnTheScreen();
    expect(screen.queryByText(/You paid/)).not.toBeOnTheScreen();
  });

  it('shows ₹0 for a purchase paid back in full', () => {
    render(view({ ...nothing, refunds: [{ id: 'a', date: '2026-10-20', amount: 1346 }], youPaid: 0 }));
    expect(screen.getByText('You paid: ₹0')).toBeOnTheScreen();
  });

  it('names the purchase of a refund as the list does, says why, and opens it once', async () => {
    const purchase = { ...linked.purchase!, label: 'EXAMPLETRIP PRIVATE LIMITED' };
    render(view({ ...linked, purchase }));
    expect(screen.getByText('It came from the same shop.')).toBeOnTheScreen();
    const open = button('Refund for Exampletrip Private Limited, 11 Oct');
    await act(async () => { fireEvent.press(open); fireEvent.press(open); });
    expect(onOpenPurchase).toHaveBeenCalledTimes(1);
    expect(onOpenPurchase).toHaveBeenCalledWith(purchase);
    expectHaptics({}); // nothing was saved
  });

  it('says so when the purchase cannot be opened', async () => {
    onOpenPurchase.mockRejectedValue(new Error('offline'));
    render(view(linked));
    fireEvent.press(button('Refund for Exampletrip, 11 Oct'));
    expect(await screen.findByText("We couldn't open that purchase. Please try again.")).toBeOnTheScreen();
    expect(button('Not this purchase')).toBeEnabled();
  });

  it('gives the year of a purchase from another year', () => {
    render(view(linked, '2027-01-05'));
    expect(button('Refund for Exampletrip, 11 Oct 2026')).toBeOnTheScreen();
  });

  it('undoes the link, says it still lowers spending, and links it again', async () => {
    const rerender = await undoLink({ ...unlinked, lowersSpending: true });
    expect(txns.unlinkRefund).toHaveBeenCalledWith('r1');
    expect(onChanged).toHaveBeenLastCalledWith(undoneRow);
    expect(screen.getByText('It still lowers your October spending.')).toBeOnTheScreen();
    expect(screen.queryByText('What was it?')).not.toBeOnTheScreen();
    expect(announce).toHaveBeenLastCalledWith('Not linked to a purchase');
    expectHaptics({ success: 1 });

    onChanged.mockImplementation(async () => { rerender(view(linked)); });
    fireEvent.press(button('Undo'));
    expect(await screen.findByRole('button', { name: 'Refund for Exampletrip, 11 Oct' })).toBeOnTheScreen();
    expect(txns.linkRefund).toHaveBeenCalledWith('r1', 'p1');
    expect(onChanged).toHaveBeenLastCalledWith(linkedRow);
  });

  it('asks what it was when it lowers nothing, and the answer has its own Undo', async () => {
    await undoLink(unlinked);
    fireEvent.press(await screen.findByRole('button', { name: 'Income' }));
    expect(await screen.findByText('Saved as income.')).toBeOnTheScreen();
    expect(inflow.setChoice).toHaveBeenCalledWith('r1', 'k1', 'ROW');
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.press(button('Undo'));
    expect(await screen.findByText('What was it?')).toBeOnTheScreen();
    expect(inflow.clearChoice).toHaveBeenCalledWith('r1', 'ROW');
    expect(txns.linkRefund).not.toHaveBeenCalled();
  });

  // It is already marked as no refund of that purchase. Saving that again, then undoing it, would let
  // the automatic pass link the same purchase straight back.
  it('Not sure saves nothing more here', async () => {
    await undoLink(unlinked);
    fireEvent.press(await screen.findByRole('button', { name: 'Not sure' }));
    expect(screen.queryByText('What was it?')).not.toBeOnTheScreen();
    expect(txns.unlinkRefund).toHaveBeenCalledTimes(1);
    expect(button('Undo')).toBeOnTheScreen();
  });

  it('More choices opens the full picker and stops asking', async () => {
    await undoLink(unlinked);
    fireEvent.press(await screen.findByRole('button', { name: 'More choices' }));
    expect(onMoreChoices).toHaveBeenCalled();
    expect(screen.queryByText('What was it?')).not.toBeOnTheScreen();
  });

  it('still offers More choices and Not sure when the choices cannot be read', async () => {
    inflow.kinds.mockRejectedValue(new Error('offline'));
    await undoLink(unlinked);
    expect(await screen.findByRole('button', { name: 'More choices' })).toBeOnTheScreen();
    expect(button('Not sure')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Income' })).not.toBeOnTheScreen();
  });

  // Opened again later: it may have been answered since, and "Counts as" shows and changes that.
  it('says it is not linked, without asking or offering Undo, when opened later', () => {
    render(view({ ...unlinked, lowersSpending: true }));
    expect(screen.getByText('Not linked to a purchase')).toBeOnTheScreen();
    expect(screen.getByText('It still lowers your October spending.')).toBeOnTheScreen();
    expect(screen.queryByRole('button')).not.toBeOnTheScreen();
  });

  it('keeps the link on screen when the undo fails, with the reason', async () => {
    txns.unlinkRefund.mockRejectedValue(new Error('offline'));
    render(view(linked));
    fireEvent.press(button('Not this purchase'));
    expect(await screen.findByText("We couldn't undo that link. Please try again.")).toBeOnTheScreen();
    expect(button('Refund for Exampletrip, 11 Oct')).toBeOnTheScreen();
    expect(onChanged).not.toHaveBeenCalled();
    expectHaptics({ error: 1 });
  });

  it('saves once on a fast double tap', async () => {
    render(view(linked));
    const b = button('Not this purchase');
    act(() => { fireEvent.press(b); fireEvent.press(b); });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(txns.unlinkRefund).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for an answer with nothing in it', () => {
    render(view(nothing));
    expect(screen.queryByText(/.+/)).not.toBeOnTheScreen();
  });
});
