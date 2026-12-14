import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { categoriesApi, eventsApi, peopleApi, type OtherBill, type TripEvent } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { todayLocal } from '../../lib/dueDate';
import { FriendBillSheet } from './FriendBillSheet';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  eventsApi: { addOtherBill: jest.fn(), updateOtherBill: jest.fn(), deleteOtherBill: jest.fn() },
  peopleApi: { splitCandidates: jest.fn(), whose: jest.fn() },
  categoriesApi: { list: jest.fn() },
}));
jest.mock('../../lib/invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const addOtherBill = eventsApi.addOtherBill as jest.Mock;
const updateOtherBill = eventsApi.updateOtherBill as jest.Mock;
const deleteOtherBill = eventsApi.deleteOtherBill as jest.Mock;
const splitCandidates = peopleApi.splitCandidates as jest.Mock;
const listCategories = categoriesApi.list as jest.Mock;
const refreshed = invalidateFinancialData as jest.Mock;

const trip = { id: 'e-1', otherBills: [] } as unknown as TripEvent;
const refused = (message: string) => Object.assign(new Error(message), {
  isAxiosError: true, response: { status: 409, data: { message, errorCode: 'TXN_034' } },
});

function show(bill?: OtherBill) {
  const handlers = { onClose: jest.fn(), onSaved: jest.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FriendBillSheet eventId="e-1" bill={bill} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const row = (label: string) => screen.getByTestId(`friend-row-${label}`);

async function pickPayer(label: string) {
  press('Who paid?');
  fireEvent.press(await screen.findByRole('button', { name: new RegExp(label) }));
}
async function addSomeone(label: string) {
  press('Add someone');
  fireEvent.press(await screen.findByRole('button', { name: new RegExp(label) }));
}
function fill(note: string, total: string) {
  fireEvent.changeText(screen.getByLabelText('What for'), note);
  fireEvent.changeText(screen.getByLabelText('Total'), total);
}

const saved = (over: Partial<OtherBill> = {}): OtherBill => ({
  id: 'ob-1', date: '2026-12-05', note: 'Sample dinner', payerKey: 'vpa:priya.sample', payerName: 'Sample Priya',
  total: 4000, yourPart: 2000, youOwe: 2000, categoryId: 'c-dining', category: 'Dining', mode: 'PARTS', payerParts: 1,
  parts: [
    { personKey: null, name: 'You', amount: 2000, parts: 2 },
    { personKey: 'vpa:rahul.sample', name: 'Sample Rahul', amount: 1000, parts: 1 },
  ],
  editable: true, ...over,
});

beforeEach(() => {
  refreshed.mockReset();
  addOtherBill.mockReset().mockResolvedValue(trip);
  updateOtherBill.mockReset().mockResolvedValue(trip);
  deleteOtherBill.mockReset().mockResolvedValue(trip);
  splitCandidates.mockReset().mockResolvedValue([
    { personKey: 'vpa:priya.sample', label: 'Sample Priya', latest: null, typed: false },
    { personKey: 'vpa:rahul.sample', label: 'Sample Rahul', latest: null, typed: false },
  ]);
  listCategories.mockReset().mockResolvedValue([{ id: 'c-dining', name: 'Dining' }, { id: 'c-travel', name: 'Travel' }]);
});

describe('FriendBillSheet', () => {
  it('savesEqualSplit', async () => {
    const { onSaved } = show();
    await pickPayer('Sample Priya');
    fill('Sample dinner', '1000');
    await addSomeone('Sample Rahul');
    expect(within(row('You')).getByText('₹333.33')).toBeTruthy();
    expect(within(row('Sample Rahul')).getByText('₹333.33')).toBeTruthy();
    expect(within(row('Sample Priya (paid)')).getByText('₹333.34')).toBeTruthy();
    press('Save');
    await waitFor(() => expect(addOtherBill).toHaveBeenCalledWith('e-1', {
      payerKey: 'vpa:priya.sample', date: todayLocal(), total: 1000, note: 'Sample dinner', mode: 'EQUAL',
      includeMe: true, parts: [{ personKey: 'vpa:rahul.sample' }],
    }));
    expect(refreshed).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('leaveMeOut', async () => {
    show();
    await pickPayer('Sample Priya');
    fill('Sample tickets', '600');
    fireEvent(screen.getByRole('switch', { name: 'I was on this bill' }), 'valueChange', false);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await addSomeone('Sample Rahul');
    expect(within(row('Sample Rahul')).getByText('₹300')).toBeTruthy();
    press('Save');
    await waitFor(() => expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({
      includeMe: false, parts: [{ personKey: 'vpa:rahul.sample' }],
    })));
  });

  it('byAmountLeavesThePayerTheRest', async () => {
    show();
    await pickPayer('Sample Priya');
    fill('Sample hotel', '5000');
    fireEvent.press(screen.getByRole('tab', { name: 'By amount' }));
    fireEvent.changeText(screen.getByLabelText('Amount for You'), '1,200');
    expect(within(row('Sample Priya (paid)')).getByText('₹3,800')).toBeTruthy();
    press('Save');
    await waitFor(() => expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({ mode: 'AMOUNT', myAmount: 1200, parts: [] })));
  });

  it('overTheTotalCannotSave', async () => {
    show();
    await pickPayer('Sample Priya');
    fill('Sample hotel', '500');
    fireEvent.press(screen.getByRole('tab', { name: 'By amount' }));
    fireEvent.changeText(screen.getByLabelText('Amount for You'), '600');
    expect(screen.getByText('₹100 over')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('paidRefusalShown', async () => {
    updateOtherBill.mockRejectedValue(refused("You've already paid Sample Priya ₹500.00 of this, so it can't be changed or deleted."));
    const { onSaved } = show(saved());
    press('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent(/You've already paid Sample Priya ₹500.00 of this/);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('paidBillSaysWhyItIsLocked', () => {
    show(saved({ editable: false }));
    expect(screen.getByText(/paid Sample Priya for this, so it can't be changed or deleted/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    // Nor can its category or split be changed.
    expect(screen.getByRole('button', { name: 'Category, Dining' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'More parts for you' })).toBeDisabled();
    expect(screen.getByLabelText('What for').props.editable).toBe(false);
  });

  it('editOpensWithSavedParts', async () => {
    const { onSaved } = show(saved());
    expect(screen.getByLabelText('What for').props.value).toBe('Sample dinner');
    expect(screen.getByLabelText('Total').props.value).toBe('4000');
    expect(screen.getByRole('tab', { name: 'By parts' })).toBeSelected();
    expect(within(row('You')).getByText('₹2,000')).toBeTruthy();
    expect(within(row('Sample Rahul')).getByText('₹1,000')).toBeTruthy();
    expect(within(row('Sample Priya (paid)')).getByText('₹1,000')).toBeTruthy();
    press('Save');
    await waitFor(() => expect(updateOtherBill).toHaveBeenCalledWith('e-1', 'ob-1', {
      payerKey: 'vpa:priya.sample', date: '2026-12-05', total: 4000, note: 'Sample dinner', categoryId: 'c-dining',
      mode: 'PARTS', includeMe: true, payerParts: 1, myParts: 2, parts: [{ personKey: 'vpa:rahul.sample', parts: 1 }],
    }));
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('deleteAsksFirst', async () => {
    const { onSaved } = show(saved());
    press('Delete');
    expect(deleteOtherBill).not.toHaveBeenCalled();
    press('Yes, delete it');
    await waitFor(() => expect(deleteOtherBill).toHaveBeenCalledWith('e-1', 'ob-1'));
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('categoryPickedInsideTheSheet', async () => {
    show();
    await pickPayer('Sample Priya');
    fill('Sample dinner', '900');
    press('Category, none');
    fireEvent.press(await screen.findByRole('button', { name: 'Travel' }));
    expect(screen.getByRole('button', { name: 'Category, Travel' })).toBeTruthy();
    press('Save');
    await waitFor(() => expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({ categoryId: 'c-travel' })));
  });
});
