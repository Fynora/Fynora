import { Modal, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type EventListItem, type TripEvent } from '../../api/endpoints';
import { EventChooser } from './EventChooser';

// Every name here is invented.
jest.mock('../../api/endpoints', () => ({
  eventsApi: { ofBill: jest.fn(), list: jest.fn(), create: jest.fn(), addBills: jest.fn(), removeBill: jest.fn() },
}));
const ofBill = eventsApi.ofBill as jest.Mock;
const list = eventsApi.list as jest.Mock;
const create = eventsApi.create as jest.Mock;
const addBills = eventsApi.addBills as jest.Mock;
const removeBill = eventsApi.removeBill as jest.Mock;

const item = (id: string, name: string, status: EventListItem['status'] = 'ACTIVE'): EventListItem => ({
  id, name, startDate: null, endDate: null, status, billCount: 0, total: 0,
});
const onOpen = jest.fn();

function show(withOpen = true) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <EventChooser billId="bill-1" onOpen={withOpen ? onOpen : undefined} />
    </QueryClientProvider>,
  );
}
const IN_GOA = { id: 'goa', name: 'Sample Goa trip', status: 'ACTIVE' };

beforeEach(() => {
  ofBill.mockReset().mockResolvedValue(null);
  list.mockReset().mockResolvedValue([item('goa', 'Sample Goa trip'), item('pune', 'Sample Pune weekend'), item('old', 'Sample Diwali', 'FINISHED')]);
  create.mockReset().mockResolvedValue({ id: 'new-1', name: 'Sample Office offsite' } as TripEvent);
  addBills.mockReset().mockResolvedValue({} as TripEvent);
  removeBill.mockReset().mockResolvedValue({} as TripEvent);
  onOpen.mockReset();
});

describe('EventChooser', () => {
  it('showsTheCurrentEvent, which opens the trip', async () => {
    ofBill.mockResolvedValue(IN_GOA);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'In Sample Goa trip' }));
    expect(onOpen).toHaveBeenCalledWith('goa');
  });

  it('showsTheCurrentEventAsTextWhereItCannotOpen', async () => {
    ofBill.mockResolvedValue(IN_GOA);
    show(false);
    expect(await screen.findByText('In Sample Goa trip')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'In Sample Goa trip' })).toBeNull();
  });

  it('saysItWhole: never cut short beside its button, which goes below it with very large text', async () => {
    show();
    const words = await screen.findByText('Not in an event');
    expect(words.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByTestId('event-line').props.style).flexDirection).toBe('column');
  });

  it('addsToAnEvent: only active events offered', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add to event' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Sample Goa trip' }));
    expect(screen.queryByRole('button', { name: 'Sample Diwali' })).toBeNull();
    await waitFor(() => expect(addBills).toHaveBeenCalledWith('goa', ['bill-1'], false));
  });

  it('newEventFromHere', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add to event' }));
    fireEvent.press(await screen.findByRole('button', { name: 'New event' }));
    fireEvent.changeText(screen.getByLabelText('Event name'), 'Sample Office offsite');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(addBills).toHaveBeenCalledWith('new-1', ['bill-1'], false));
    expect(create).toHaveBeenCalledWith({ name: 'Sample Office offsite', startDate: null, endDate: null });
  });

  it('movesOnlyWhenAsked', async () => {
    ofBill.mockResolvedValue(IN_GOA);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Change' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Sample Pune weekend' }));
    expect(screen.getByText('Move it from Sample Goa trip to Sample Pune weekend?')).toBeOnTheScreen();
    expect(addBills).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(addBills).toHaveBeenCalledWith('pune', ['bill-1'], true));
  });

  it('takenElsewhereAsksBeforeMoving', async () => {
    addBills.mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'TXN_030' } } });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add to event' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Sample Goa trip' }));
    expect(await screen.findByText('This payment is in another event. Move it to Sample Goa trip?')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(addBills).toHaveBeenLastCalledWith('goa', ['bill-1'], true));
  });

  it('takeItOut', async () => {
    ofBill.mockResolvedValue(IN_GOA);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Change' }));
    fireEvent.press(await screen.findByRole('button', { name: 'Not in an event' }));
    await waitFor(() => expect(removeBill).toHaveBeenCalledWith('goa', 'bill-1'));
  });

  it('lookupFailedSaysSo: never claims "Not in an event" when it could not check', async () => {
    ofBill.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't check which event this is in.")).toBeOnTheScreen();
    expect(screen.queryByText('Not in an event')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add to event' })).toBeNull();
  });

  it('chooserDrawsInsideTheSheet: no modal of its own', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add to event' }));
    fireEvent.press(await screen.findByRole('button', { name: 'New event' }));
    expect(screen.UNSAFE_queryAllByType(Modal)).toHaveLength(0);
  });
});
