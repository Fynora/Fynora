import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as endpoints from '../../api/endpoints';
import { expectHaptics } from '../../test/haptics';
import { aPage, aPayment } from '../../test/ledgerData';
import { answerPlainly, button, openRow, press, showRows, unmountAll } from '../../test/paymentSheet';
import type { Transaction } from '../../types';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => false }));

const api = jest.mocked(endpoints.transactionsApi);
const t = aPayment({ id: 't', amount: 5000, merchant: 'to savings', version: 1 });
const other = (id: string, over: Partial<Transaction> = {}) => aPayment({ id, amount: 5000, type: 'INCOME', accountId: 'a2', merchant: `from ${id}`, description: id, ...over });
/** The first search is for the likely ones; a typed one has a keyword. */
const answer = (likely: Transaction[], typed: Record<string, Transaction[]> = {}) => api.search.mockImplementation(async (f) => aPage(f?.keyword ? typed[f.keyword] ?? [] : likely) as never);
const open = () => { showRows([t]); openRow('t'); press('Transfer'); };

beforeEach(() => { jest.clearAllMocks(); answerPlainly(endpoints); });
afterEach(unmountAll);

it('finds the other side itself, and joins nothing before the yes', async () => {
  answer([other('x')]);
  api.markTransfer.mockResolvedValue({ ...t, reconciliationStatus: 'TRANSFER', version: 2 });
  open();
  expect(await screen.findByText('This looks like it')).toBeTruthy();
  fireEvent.press(screen.getByTestId('transfer-candidate-x'));
  expect(screen.getByText('From HDFC Savings')).toBeTruthy();
  expect(screen.getByText('To ICICI Card')).toBeTruthy();
  expect(api.markTransfer).not.toHaveBeenCalled();
  press('Yes, join them');
  expect(await screen.findByTestId('payment-card')).toBeTruthy();
  expect(api.markTransfer).toHaveBeenCalledWith('t', 'x');
  expect(button('Not a transfer')).toBeTruthy();
  expectHaptics({ success: 1 });
});

it('shows both when two match', async () => {
  answer([other('x'), other('y')]);
  open();
  expect(await screen.findByText('One of these looks like it')).toBeTruthy();
  expect(screen.getAllByTestId(/^transfer-candidate-/)).toHaveLength(2);
});

it('says so when none does, and leaves the search', async () => {
  answer([], { rent: [other('r')] });
  open();
  expect(await screen.findByText('No payment on your other accounts matches this one.')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Search transactions to pair with'), 'rent');
  expect(await screen.findByTestId('transfer-candidate-r')).toBeTruthy();
});

it('leaves out of a search what cannot be joined', async () => {
  answer([], { all: [t, other('mine', { accountId: 'a1' }), other('out', { type: 'EXPENSE' }), other('joined', { reconciliationStatus: 'TRANSFER' })] });
  open();
  fireEvent.changeText(screen.getByLabelText('Search transactions to pair with'), 'all');
  expect(await screen.findByText('No matching transactions found.')).toBeTruthy();
});

it('does not show a late answer over a newer one', async () => {
  const late: ((v: never) => void)[] = [];
  api.search.mockImplementation((f) => (f?.keyword ? new Promise((r) => { late.push(r as never); }) : Promise.resolve(aPage([]))) as never);
  open();
  const box = screen.getByLabelText('Search transactions to pair with');
  fireEvent.changeText(box, 'old');
  await waitFor(() => expect(late).toHaveLength(1));
  fireEvent.changeText(box, 'new');
  await waitFor(() => expect(late).toHaveLength(2));
  await act(async () => late[1](aPage([other('new')]) as never));
  await act(async () => late[0](aPage([other('old')]) as never));
  expect(await screen.findByTestId('transfer-candidate-new')).toBeTruthy();
  expect(screen.queryByTestId('transfer-candidate-old')).toBeNull();
});

it('says when looking failed, and looks again', async () => {
  api.search.mockRejectedValueOnce(new Error('down'));
  open();
  expect(await screen.findByText("We couldn't search your transactions.")).toBeTruthy();
  answer([other('x')]);
  press('Try again');
  expect(await screen.findByText('This looks like it')).toBeTruthy();
});

it('stays where it is when joining failed, and another can be chosen', async () => {
  answer([other('x')]);
  api.markTransfer.mockRejectedValue(new Error('down'));
  open();
  fireEvent.press(await screen.findByTestId('transfer-candidate-x'));
  press('Yes, join them');
  expect(await screen.findByText("We couldn't mark these as a transfer. Please try again.")).toBeTruthy();
  expect(button('Yes, join them')).toBeEnabled();
  press('Choose another');
  expect(screen.getByText('This looks like it')).toBeTruthy();
});
