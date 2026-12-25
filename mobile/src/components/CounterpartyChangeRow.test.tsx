import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CounterpartyChangeRow } from './CounterpartyChangeRow';
import { transactionsApi } from '../api/endpoints';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';

jest.mock('../api/endpoints', () => ({ transactionsApi: { setCounterparty: jest.fn() } }));
jest.mock('../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../lib/haptics');

const tx = transactionsApi as jest.Mocked<typeof transactionsApi>;

function renderRow(over: Partial<Parameters<typeof CounterpartyChangeRow>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CounterpartyChangeRow transactionId="txn-1" direction="EXPENSE" counterpartyType="UNKNOWN"
        setByCustomer={false} {...over} />
    </QueryClientProvider>
  );
}

describe('CounterpartyChangeRow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    tx.setCounterparty.mockResolvedValue({ changed: 3, remembered: true });
  });

  it('says Paid to for money out and Received from for money in', () => {
    renderRow({ counterpartyType: 'PERSON' });
    expect(screen.getByText('Paid to')).toBeOnTheScreen();
    expect(screen.getByText('Person')).toBeOnTheScreen();
  });

  it('says Received from for money in', () => {
    renderRow({ direction: 'INCOME', counterpartyType: 'BUSINESS' });
    expect(screen.getByText('Received from')).toBeOnTheScreen();
    expect(screen.getByText('Business')).toBeOnTheScreen();
  });

  it("adds the person's tag after Person (ideas 5)", () => {
    renderRow({ counterpartyType: 'PERSON', relationship: 'COOK' });
    expect(screen.getByText('Person · Cook')).toBeOnTheScreen();
  });

  it('reads a payment said to be a tagged person as theirs, though its bank details name no one', () => {
    renderRow({ counterpartyType: 'UNKNOWN', relationship: 'MAID' });
    expect(screen.getByText('Person · Maid')).toBeOnTheScreen();
  });

  it('says Not known when nothing says who it was', () => {
    renderRow();
    expect(screen.getByText('Not known')).toBeOnTheScreen();
  });

  it('drops to a second line at large text, so Change is never cut off', () => {
    renderRow();
    expect(screen.getByTestId('counterparty-row')).toHaveStyle({ flexWrap: 'wrap' });
    expect(screen.getByTestId('counterparty-value')).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('opens the choices inside the sheet and saves the one tapped', async () => {
    renderRow();
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: 'Government' }));
    await waitFor(() => expect(tx.setCounterparty).toHaveBeenCalledWith('txn-1', 'GOVERNMENT'));
    expect(await screen.findByText('Changed for 3 payments to this person or business.')).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it("offers Use Fynora's choice only when the customer set it", async () => {
    renderRow({ counterpartyType: 'BUSINESS', setByCustomer: true });
    expect(screen.getByText('You said')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: "Use Fynora's choice" }));
    await waitFor(() => expect(tx.setCounterparty).toHaveBeenCalledWith('txn-1', null));
  });

  it("after Use Fynora's choice shows the type the server worked out and how many payments went back", async () => {
    tx.setCounterparty.mockResolvedValue({ changed: 3, remembered: false, type: 'UNKNOWN' });
    renderRow({ counterpartyType: 'BUSINESS', setByCustomer: true });
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: "Use Fynora's choice" }));
    expect(await screen.findByText("Back to Fynora's own choice for 3 payments.")).toBeOnTheScreen();
    expect(screen.getByText('Not known')).toBeOnTheScreen();
    expect(screen.queryByText('Business')).not.toBeOnTheScreen();
    expect(screen.queryByText('You said')).not.toBeOnTheScreen();
  });

  it("after Use Fynora's choice on one payment says so without a count", async () => {
    tx.setCounterparty.mockResolvedValue({ changed: 1, remembered: false, type: 'PERSON' });
    renderRow({ counterpartyType: 'BUSINESS', setByCustomer: true });
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: "Use Fynora's choice" }));
    expect(await screen.findByText("Back to Fynora's own choice.")).toBeOnTheScreen();
    expect(screen.getByText('Person')).toBeOnTheScreen();
  });

  it("has no Use Fynora's choice when the type is the automatic one", () => {
    renderRow();
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    expect(screen.queryByRole('button', { name: "Use Fynora's choice" })).not.toBeOnTheScreen();
  });

  it('says it changed this payment only when the payee could not be told apart', async () => {
    tx.setCounterparty.mockResolvedValue({ changed: 1, remembered: false });
    renderRow();
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: 'Person' }));
    expect(await screen.findByText('Changed for this payment only.')).toBeOnTheScreen();
  });

  it('says so when saving fails', async () => {
    tx.setCounterparty.mockRejectedValue(new Error('down'));
    renderRow();
    fireEvent.press(screen.getByRole('button', { name: 'Change who this is' }));
    fireEvent.press(screen.getByRole('button', { name: 'Bank' }));
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeOnTheScreen();
  });
});
