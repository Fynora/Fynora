import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, transactionsApi, type TripEvent } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { EventBillPicker } from './EventBillPicker';
import { rowOf } from '../../test/rowOf';

// Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  eventsApi: { addBills: jest.fn() },
  transactionsApi: { search: jest.fn() },
}));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
const search = transactionsApi.search as jest.Mock;
const addBills = eventsApi.addBills as jest.Mock;

const txn = (id: string, merchant: string, amount: number, date: string) =>
  ({ id, merchant, description: merchant, amount, date, type: 'EXPENSE', reconciliationStatus: 'OK' }) as unknown as Transaction;
const PAGE = {
  content: [txn('hotel', 'Sample Beach Shack', 3000, '2026-12-04'), txn('cab', 'Sample Cab', 600, '2026-12-05'),
    txn('dinner', 'Sample Fish Thali', 900, '2026-12-05')],
  page: 0, size: 50, totalElements: 3, totalPages: 1,
};
const GOA: TripEvent = {
  id: 'goa', name: 'Sample Goa trip', startDate: '2026-12-03', endDate: '2026-12-07', status: 'ACTIVE',
  figures: { total: 3000, youPaid: 3000, yourShare: 3000, owedToYou: 0, youOwe: 0, net: 0, office: null },
  people: [],
  bills: [{ txnId: 'hotel', date: '2026-12-04', title: 'Sample Beach Shack', amount: 3000, yourShare: 3000, split: false,
    reimbursable: false, counted: true, paymentAmount: 3000, lent: false }],
};
const onClose = jest.fn();

function show(event: TripEvent = GOA) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <EventBillPicker event={event} onClose={onClose} />
    </QueryClientProvider>,
  );
}
const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) });

beforeEach(() => {
  search.mockReset().mockResolvedValue(PAGE);
  addBills.mockReset().mockResolvedValue(GOA);
  onClose.mockReset();
});

describe('EventBillPicker', () => {
  it('opensOnTheEventDates, and All dates drops them', async () => {
    show();
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'EXPENSE', status: 'OK', dateFrom: '2026-12-03', dateTo: '2026-12-07', page: 0,
    }));
    fireEvent.press(screen.getByRole('button', { name: 'All dates' }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ dateFrom: undefined, dateTo: undefined })));
  });

  it('anEventWithoutDatesStartsOnAllDates', async () => {
    show({ ...GOA, startDate: null, endDate: null });
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ dateFrom: undefined, dateTo: undefined }));
    expect(screen.queryByRole('button', { name: 'Trip dates' })).toBeNull();
  });

  it('alreadyInThisEventIsTicked', async () => {
    show();
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    expect(box('Sample Beach Shack')).toBeChecked();
    expect(box('Sample Beach Shack')).toBeDisabled();
  });

  it('addsTheChosen', async () => {
    show();
    fireEvent.press(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    fireEvent.press(box('Sample Fish Thali'));
    fireEvent.press(screen.getByRole('button', { name: 'Add 2' }));
    await waitFor(() => expect(addBills).toHaveBeenCalledWith('goa', ['cab', 'dinner'], false));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('addIsOffWithNothingChosen', async () => {
    show();
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  it('movesOnlyWhenAsked', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    fireEvent.press(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    fireEvent.press(screen.getByRole('button', { name: 'Add 1' }));
    expect(await screen.findByText('One of these is in another event. Move it here?')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel move' }));
    expect(addBills).toHaveBeenCalledTimes(1);
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    fireEvent.press(screen.getByRole('button', { name: 'Add 1' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Move' }));
    await waitFor(() => expect(addBills).toHaveBeenLastCalledWith('goa', ['cab'], true));
  });

  it('namesWhereItIs: says which payment and event; Leave it out unticks it', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030',
      details: { taken: [{ billId: 'cab', eventId: 'pune', eventName: 'Sample Pune weekend' }] } } } });
    show();
    fireEvent.press(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    fireEvent.press(screen.getByRole('button', { name: 'Add 1' }));
    expect(await screen.findByText('Sample Cab is in Sample Pune weekend. Move it here?')).toBeOnTheScreen();
    // Larger text must move a button to the next line, not off the screen.
    expect(rowOf(screen.getByRole('button', { name: 'Move' }))).toHaveStyle({ flexWrap: 'wrap' });
    fireEvent.press(screen.getByRole('button', { name: 'Leave it out' }));
    expect(screen.queryByText('Sample Cab is in Sample Pune weekend. Move it here?')).not.toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { name: /Sample Cab/ })).not.toBeChecked();
    expect(addBills).toHaveBeenCalledTimes(1);
  });

  it('aTickDropsTheQuestion', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    fireEvent.press(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    fireEvent.press(screen.getByRole('button', { name: 'Add 1' }));
    expect(await screen.findByText('One of these is in another event. Move it here?')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('checkbox', { name: /Sample Cab/ }));
    expect(screen.queryByText('One of these is in another event. Move it here?')).not.toBeOnTheScreen();
  });

  it('searchByName', async () => {
    jest.useFakeTimers();
    try {
      show();
      await screen.findByRole('checkbox', { name: /Sample Cab/ });
      fireEvent.changeText(screen.getByLabelText('Search payments'), 'thali');
      await act(async () => { jest.advanceTimersByTime(400); });
      await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: 'thali' })));
    } finally {
      jest.useRealTimers();
    }
  });

  it('loadMorePagesTheSearch', async () => {
    search.mockResolvedValueOnce({ ...PAGE, totalPages: 2 })
      .mockResolvedValueOnce({ ...PAGE, page: 1, content: [txn('flight', 'Sample Air', 7000, '2026-09-10')] });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('checkbox', { name: /Sample Air/ })).toBeOnTheScreen();
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(within(screen.getByRole('checkbox', { name: /Sample Air/ })).getByText('₹7,000')).toBeOnTheScreen();
  });
});
