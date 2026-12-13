import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, transactionsApi, type TripEvent } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { EventBillPicker } from './EventBillPicker';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  eventsApi: { addBills: vi.fn() },
  transactionsApi: { search: vi.fn() },
}));
const search = vi.mocked(transactionsApi.search);
const addBills = vi.mocked(eventsApi.addBills);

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

const onClose = vi.fn();

function show(event: TripEvent = GOA) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><EventBillPicker event={event} onClose={onClose} /></QueryClientProvider>);
}

const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(name) });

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
    await userEvent.click(screen.getByRole('button', { name: 'All dates' }));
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
    expect(row('Sample Beach Shack')).toBeChecked();
    expect(row('Sample Beach Shack')).toBeDisabled();
  });

  it('addsTheChosen', async () => {
    show();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    await userEvent.click(row('Sample Fish Thali'));
    await userEvent.click(screen.getByRole('button', { name: 'Add 2' }));
    expect(addBills).toHaveBeenCalledWith('goa', ['cab', 'dinner'], false);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('addIsOffWithNothingChosen', async () => {
    show();
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  it('movesOnlyWhenAsked: Move resends with move, Cancel sends nothing more', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    await userEvent.click(await screen.findByRole('checkbox', { name: /Sample Cab/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask).toHaveTextContent('One of these is in another event. Move it here?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(addBills).toHaveBeenCalledTimes(1);

    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Move' }));
    expect(addBills).toHaveBeenLastCalledWith('goa', ['cab'], true);
  });

  it('namesWhereItIs: the question says which payment and which event, and Leave it out unticks it', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030',
      details: { taken: [{ billId: 'cab', eventId: 'pune', eventName: 'Sample Pune weekend' }] } } } });
    show();
    const cab = await screen.findByRole('checkbox', { name: /Sample Cab/ });
    await userEvent.click(cab);
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask).toHaveTextContent('Sample Cab is in Sample Pune weekend. Move it here?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Leave it out' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(cab).not.toBeChecked();
    expect(addBills).toHaveBeenCalledTimes(1);
  });

  it('aTickDropsTheQuestion: Move never moves a payment chosen after the question', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    const cab = await screen.findByRole('checkbox', { name: /Sample Cab/ });
    await userEvent.click(cab);
    await userEvent.click(screen.getByRole('button', { name: 'Add 1' }));
    await screen.findByRole('alertdialog');
    await userEvent.click(cab);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('searchByName', async () => {
    show();
    await screen.findByRole('checkbox', { name: /Sample Cab/ });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search payments' }), 'thali');
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ keyword: 'thali' })));
  });

  it('loadMorePagesTheSearch', async () => {
    search.mockResolvedValueOnce({ ...PAGE, totalPages: 2 })
      .mockResolvedValueOnce({ ...PAGE, page: 1, content: [txn('flight', 'Sample Air', 7000, '2026-09-10')] });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('checkbox', { name: /Sample Air/ })).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
  });

  it('stopsAt200AndSaysSo: the server takes 200 at once', async () => {
    const many = Array.from({ length: 201 }, (_, i) => txn(`t-${i}`, `Sample Shop ${i}`, 10 + i, '2026-12-04'));
    search.mockResolvedValue({ ...PAGE, content: many, totalElements: 201 });
    show({ ...GOA, bills: [] });
    await screen.findByRole('checkbox', { name: /Sample Shop 0,/ });
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(201);
    // Each tick renders on its own, so the 201st box is already disabled when clicked; the cap inside
    // the tick itself is pinned by toggleChosen's unit test.
    act(() => { for (const box of boxes) box.click(); });
    expect(screen.getByRole('button', { name: 'Add 200' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: /Sample Shop 200,/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Sample Shop 200,/ })).toBeDisabled();
    expect(screen.getByText('Up to 200 at a time.')).toBeInTheDocument();
  });
});
