import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type EventListItem, type TripEvent } from '../../api/endpoints';
import { EventChooser } from './EventChooser';

// Every name here is invented.
vi.mock('../../api/endpoints', () => ({
  eventsApi: { ofBill: vi.fn(), list: vi.fn(), create: vi.fn(), addBills: vi.fn(), removeBill: vi.fn() },
}));
const ofBill = vi.mocked(eventsApi.ofBill);
const list = vi.mocked(eventsApi.list);
const create = vi.mocked(eventsApi.create);
const addBills = vi.mocked(eventsApi.addBills);
const removeBill = vi.mocked(eventsApi.removeBill);

const item = (id: string, name: string, status: EventListItem['status'] = 'ACTIVE'): EventListItem => ({
  id, name, startDate: null, endDate: null, status, billCount: 0, total: 0,
});

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter><EventChooser billId="bill-1" /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  ofBill.mockReset().mockResolvedValue(null);
  list.mockReset().mockResolvedValue([item('goa', 'Sample Goa trip'), item('pune', 'Sample Pune weekend'),
    item('old', 'Sample Diwali', 'FINISHED')]);
  create.mockReset().mockResolvedValue({ id: 'new-1' } as TripEvent);
  addBills.mockReset().mockResolvedValue({} as TripEvent);
  removeBill.mockReset().mockResolvedValue({} as TripEvent);
});

describe('EventChooser', () => {
  it('showsTheCurrentEvent with a link to the trip', async () => {
    ofBill.mockResolvedValue({ id: 'goa', name: 'Sample Goa trip', status: 'ACTIVE' });
    show();
    const link = await screen.findByRole('link', { name: 'In Sample Goa trip' });
    expect(link).toHaveAttribute('href', '/app/events/goa');
  });

  it('addsToAnEvent: only active events are offered', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to event' }));
    expect(screen.queryByRole('button', { name: 'Sample Diwali' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Sample Goa trip' }));
    expect(addBills).toHaveBeenCalledWith('goa', ['bill-1'], false);
  });

  it('newEventFromHere', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to event' }));
    await userEvent.click(await screen.findByRole('button', { name: 'New event' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Event name' }), 'Sample Office offsite');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(create).toHaveBeenCalledWith({ name: 'Sample Office offsite', startDate: null, endDate: null });
    await waitFor(() => expect(addBills).toHaveBeenCalledWith('new-1', ['bill-1'], false));
  });

  it('movesOnlyWhenAsked: another event while in one asks first', async () => {
    ofBill.mockResolvedValue({ id: 'goa', name: 'Sample Goa trip', status: 'ACTIVE' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sample Pune weekend' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Move it from Sample Goa trip to Sample Pune weekend?');
    expect(addBills).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Move' }));
    expect(addBills).toHaveBeenCalledWith('pune', ['bill-1'], true);
  });

  it('takenElsewhereAsksBeforeMoving: the server says it is in another event', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to event' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Sample Goa trip' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask).toHaveTextContent('This payment is in another event. Move it to Sample Goa trip?');
    await userEvent.click(within(ask).getByRole('button', { name: 'Move' }));
    expect(addBills).toHaveBeenLastCalledWith('goa', ['bill-1'], true);
  });

  it('takeItOut', async () => {
    ofBill.mockResolvedValue({ id: 'goa', name: 'Sample Goa trip', status: 'ACTIVE' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Change' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Not in an event' }));
    expect(removeBill).toHaveBeenCalledWith('goa', 'bill-1');
  });

  it('lookupFailedSaysSo: never claims "Not in an event" when it could not check', async () => {
    ofBill.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't check which event this is in.")).toBeInTheDocument();
    expect(screen.queryByText('Not in an event')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to event' })).toBeNull();
  });
});
