import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RefundDetails } from './RefundDetails';
import { inflowApi, transactionsApi, type RefundView } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  inflowApi: { kinds: vi.fn(), setChoice: vi.fn(), clearChoice: vi.fn() },
  transactionsApi: { linkRefund: vi.fn(), unlinkRefund: vi.fn() },
}));

const nothing: RefundView = {
  purchase: null, refunds: [], youPaid: null, splitBill: false, reason: null, unlinkedByYou: false, lowersSpending: false,
};
const linked: RefundView = {
  ...nothing, purchase: { id: 'p1', label: 'Exampletrip', date: '2026-10-11', amount: 1346 }, reason: 'It came from the same shop.',
};
const unlinked: RefundView = { ...nothing, unlinkedByYou: true };

const onOpenPurchase = vi.fn();
const onChanged = vi.fn();
const onMoreChoices = vi.fn();
const view = (refund: RefundView, date = '2026-10-20') => (
  <RefundDetails transactionId="r1" date={date} refund={refund} onOpenPurchase={onOpenPurchase} onChanged={onChanged}
    onMoreChoices={onMoreChoices} />
);
const button = (name: string) => screen.getByRole('button', { name });

/** Renders a linked refund whose panel shows `after` once "Not this purchase" is saved. */
async function undoLink(after: RefundView) {
  const { rerender } = render(view(linked));
  onChanged.mockImplementation(async () => { rerender(view(after)); });
  await userEvent.click(button('Not this purchase'));
  await screen.findByText('Not linked to a purchase');
  return rerender;
}

describe('RefundDetails', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    onChanged.mockResolvedValue(undefined);
    vi.mocked(transactionsApi.linkRefund).mockResolvedValue({} as never);
    vi.mocked(transactionsApi.unlinkRefund).mockResolvedValue({} as never);
    vi.mocked(inflowApi.kinds).mockResolvedValue([
      { id: 'k1', name: 'Income', countsAsIncome: true, builtIn: 'INCOME' },
      { id: 'k2', name: 'Refund', countsAsIncome: false, builtIn: 'REFUND' },
    ]);
  });

  it('lists each refund of a purchase and what it cost in the end', () => {
    render(view({ ...nothing, refunds: [
      { id: 'a', date: '2026-10-20', amount: 1000 }, { id: 'b', date: '2027-01-02', amount: 205.5 },
    ], youPaid: 140.5 }, '2026-10-11'));
    expect(screen.getByText('Refunded on 20 Oct: −₹1,000')).toBeInTheDocument();
    expect(screen.getByText('Refunded on 2 Jan 2027: −₹205.50')).toBeInTheDocument();
    expect(screen.getByText('You paid: ₹140.50')).toBeInTheDocument();
  });

  it('says "After refund" on a split bill, where the user paid only their share', () => {
    render(view({ ...nothing, refunds: [{ id: 'a', date: '2026-10-20', amount: 1205 }], youPaid: 141, splitBill: true }));
    expect(screen.getByText('After refund: ₹141')).toBeInTheDocument();
    expect(screen.queryByText(/You paid/)).not.toBeInTheDocument();
  });

  it('shows ₹0 for a purchase paid back in full', () => {
    render(view({ ...nothing, refunds: [{ id: 'a', date: '2026-10-20', amount: 1346 }], youPaid: 0 }));
    expect(screen.getByText('You paid: ₹0')).toBeInTheDocument();
  });

  it('names the purchase of a refund, says why, and opens it', async () => {
    render(view(linked));
    expect(screen.getByText('It came from the same shop.')).toBeInTheDocument();
    await userEvent.click(button('Refund for Exampletrip, 11 Oct'));
    expect(onOpenPurchase).toHaveBeenCalledWith(linked.purchase);
  });

  it('writes the shop as the list does', () => {
    render(view({ ...linked, purchase: { ...linked.purchase!, label: 'EXAMPLETRIP PRIVATE LIMITED' } }));
    expect(button('Refund for Exampletrip Private Limited, 11 Oct')).toBeInTheDocument();
  });

  it('gives the year of a purchase from another year', () => {
    render(view(linked, '2027-01-05'));
    expect(button('Refund for Exampletrip, 11 Oct 2026')).toBeInTheDocument();
  });

  it('undoes the link, says it still lowers spending, and links it again', async () => {
    const rerender = await undoLink({ ...unlinked, lowersSpending: true });
    expect(transactionsApi.unlinkRefund).toHaveBeenCalledWith('r1');
    expect(screen.getByText('It still lowers your October spending.')).toBeInTheDocument();
    expect(screen.queryByText('What was it?')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveFocus();

    onChanged.mockImplementation(async () => { rerender(view(linked)); });
    await userEvent.click(button('Undo'));
    expect(transactionsApi.linkRefund).toHaveBeenCalledWith('r1', 'p1');
    expect(await screen.findByRole('button', { name: 'Refund for Exampletrip, 11 Oct' })).toBeInTheDocument();
  });

  it('asks what it was when it lowers nothing, and the answer has its own Undo', async () => {
    await undoLink(unlinked);
    await userEvent.click(await screen.findByRole('button', { name: 'Income' }));
    expect(inflowApi.setChoice).toHaveBeenCalledWith('r1', 'k1', 'ROW');
    expect(await screen.findByText('Saved as income.')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Undo']);

    await userEvent.click(button('Undo'));
    expect(inflowApi.clearChoice).toHaveBeenCalledWith('r1', 'ROW');
    expect(await screen.findByText('What was it?')).toBeInTheDocument();
    expect(transactionsApi.linkRefund).not.toHaveBeenCalled();
  });

  // It is already marked as no refund of that purchase. Saving that again, then undoing it, would let
  // the automatic pass link the same purchase straight back.
  it('Not sure saves nothing more here', async () => {
    await undoLink(unlinked);
    await userEvent.click(await screen.findByRole('button', { name: 'Not sure' }));
    expect(screen.queryByText('What was it?')).not.toBeInTheDocument();
    expect(transactionsApi.unlinkRefund).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveFocus();
    expect(button('Undo')).toBeInTheDocument();
  });

  it('More choices opens the full picker and stops asking', async () => {
    await undoLink(unlinked);
    await userEvent.click(await screen.findByRole('button', { name: 'More choices' }));
    expect(onMoreChoices).toHaveBeenCalled();
    expect(screen.queryByText('What was it?')).not.toBeInTheDocument();
  });

  // Opened again later: it may have been answered since, and "Counts as" below shows and changes that.
  it('says it is not linked, without asking or offering Undo, when opened later', () => {
    render(view({ ...unlinked, lowersSpending: true }));
    expect(screen.getByText('Not linked to a purchase')).toBeInTheDocument();
    expect(screen.getByText('It still lowers your October spending.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps the link on screen when the undo is refused, with the reason', async () => {
    vi.mocked(transactionsApi.unlinkRefund).mockRejectedValue({ response: { data: { message: 'Try later.' } } });
    render(view(linked));
    await userEvent.click(button('Not this purchase'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try later.');
    expect(button('Refund for Exampletrip, 11 Oct')).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('saves once on a fast double click', async () => {
    render(view(linked));
    act(() => { const b = button('Not this purchase'); b.click(); b.click(); });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(transactionsApi.unlinkRefund).toHaveBeenCalledTimes(1);
  });
});
