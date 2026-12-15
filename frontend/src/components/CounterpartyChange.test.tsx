import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CounterpartyChange } from './CounterpartyChange';
import { transactionsApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  transactionsApi: { setCounterparty: vi.fn() },
}));

function renderChange(props: Partial<React.ComponentProps<typeof CounterpartyChange>> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CounterpartyChange transactionId="txn-1" direction="EXPENSE" counterpartyType="UNKNOWN"
        setByCustomer={false} {...props} />
    </QueryClientProvider>
  );
}

describe('CounterpartyChange', () => {
  beforeEach(() => {
    vi.mocked(transactionsApi.setCounterparty).mockReset().mockResolvedValue({ changed: 3, remembered: true });
  });

  it('says Paid to for money out and Received from for money in', () => {
    const { unmount } = renderChange({ counterpartyType: 'PERSON' });
    expect(screen.getByText('Paid to')).toBeInTheDocument();
    expect(screen.getByText('Person')).toBeInTheDocument();
    unmount();
    renderChange({ direction: 'INCOME', counterpartyType: 'BUSINESS' });
    expect(screen.getByText('Received from')).toBeInTheDocument();
    expect(screen.getByText('Business')).toBeInTheDocument();
  });

  it("adds the person's tag after Person (ideas 5)", () => {
    renderChange({ counterpartyType: 'PERSON', relationship: 'COOK' });
    expect(screen.getByText('Person · Cook')).toBeInTheDocument();
  });

  it('reads a payment said to be a tagged person as theirs, though its bank details name no one', () => {
    renderChange({ counterpartyType: 'UNKNOWN', relationship: 'MAID' });
    expect(screen.getByText('Person · Maid')).toBeInTheDocument();
  });

  it('drops the tag once the payee is changed to a business', async () => {
    vi.mocked(transactionsApi.setCounterparty).mockResolvedValue({ changed: 1, remembered: false, type: 'BUSINESS' });
    renderChange({ counterpartyType: 'PERSON', relationship: 'COOK' });
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: 'Business' }));
    expect(await screen.findByText('Changed for this payment only.')).toBeInTheDocument();
    expect(screen.getByText('Business')).toBeInTheDocument();
    expect(screen.queryByText(/Cook/)).not.toBeInTheDocument();
  });

  it('says Not known when nothing says who it was', () => {
    renderChange();
    expect(screen.getByText('Not known')).toBeInTheDocument();
  });

  it('sends the chosen type and confirms it', async () => {
    renderChange();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: 'Government' }));
    await waitFor(() => expect(transactionsApi.setCounterparty).toHaveBeenCalledWith('txn-1', 'GOVERNMENT'));
    expect(await screen.findByText('Changed for 3 payments to this person or business.')).toBeInTheDocument();
    expect(screen.getByText('Government')).toBeInTheDocument();
  });

  it("offers Use Fynora's choice only when the customer set it", async () => {
    const { unmount } = renderChange();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.queryByRole('button', { name: "Use Fynora's choice" })).not.toBeInTheDocument();
    unmount();
    renderChange({ counterpartyType: 'BUSINESS', setByCustomer: true });
    expect(screen.getByText('You said')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: "Use Fynora's choice" }));
    await waitFor(() => expect(transactionsApi.setCounterparty).toHaveBeenCalledWith('txn-1', null));
  });

  it("after Use Fynora's choice shows the type the server worked out and how many payments went back", async () => {
    vi.mocked(transactionsApi.setCounterparty).mockResolvedValue({ changed: 3, remembered: false, type: 'UNKNOWN' });
    renderChange({ counterpartyType: 'BUSINESS', setByCustomer: true });
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: "Use Fynora's choice" }));
    expect(await screen.findByText("Back to Fynora's own choice for 3 payments.")).toBeInTheDocument();
    expect(screen.getByText('Not known')).toBeInTheDocument();
    expect(screen.queryByText('Business')).not.toBeInTheDocument();
    expect(screen.queryByText('You said')).not.toBeInTheDocument();
  });

  it("after Use Fynora's choice on one payment says so without a count", async () => {
    vi.mocked(transactionsApi.setCounterparty).mockResolvedValue({ changed: 1, remembered: false, type: 'PERSON' });
    renderChange({ counterpartyType: 'BUSINESS', setByCustomer: true });
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: "Use Fynora's choice" }));
    expect(await screen.findByText("Back to Fynora's own choice.")).toBeInTheDocument();
    expect(screen.getByText('Person')).toBeInTheDocument();
  });

  it('says it changed this payment only when the payee could not be told apart', async () => {
    vi.mocked(transactionsApi.setCounterparty).mockResolvedValue({ changed: 1, remembered: false });
    renderChange();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: 'Person' }));
    expect(await screen.findByText('Changed for this payment only.')).toBeInTheDocument();
  });

  it('says so when saving fails', async () => {
    vi.mocked(transactionsApi.setCounterparty).mockRejectedValue(new Error('boom'));
    renderChange();
    await userEvent.click(screen.getByRole('button', { name: 'Change' }));
    await userEvent.click(screen.getByRole('button', { name: 'Bank' }));
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeInTheDocument();
  });
});
