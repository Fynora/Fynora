import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type TripEvent } from '../api/endpoints';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { EventScreen } from './EventScreen';

// Every name and amount here is invented.
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));
jest.mock('../api/endpoints', () => ({
  eventsApi: { get: jest.fn(), edit: jest.fn(), remove: jest.fn(), removeBill: jest.fn(), addBills: jest.fn() },
}));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
// The Split sheet has its own tests; here only what it is opened with matters.
jest.mock('../components/people/SplitBillSheet', () => {
  const { Text } = jest.requireActual('react-native');
  return { SplitBillSheet: ({ transaction }: { transaction: { id: string; amount: number } }) =>
    <Text testID="split-sheet">{`${transaction.id} ${transaction.amount}`}</Text> };
});
jest.mock('../components/people/EventBillPicker', () => {
  const { Text } = jest.requireActual('react-native');
  return { EventBillPicker: ({ event }: { event: { name: string } }) => <Text testID="bill-picker">{event.name}</Text> };
});
const get = eventsApi.get as jest.Mock;
const edit = eventsApi.edit as jest.Mock;
const remove = eventsApi.remove as jest.Mock;
const removeBill = eventsApi.removeBill as jest.Mock;

const GOA: TripEvent = {
  id: 'goa', name: 'Sample Goa trip', startDate: '2026-12-03', endDate: '2026-12-07', status: 'ACTIVE',
  figures: { total: 4200, youPaid: 4200, yourShare: 2600, owedToYou: 1600, youOwe: 0, net: 1600, office: null },
  people: [
    { personKey: 'vpa:sample.rahul', name: 'Sample Rahul', theirPart: 1000, paid: 400, letGo: 0, owedToYou: 600, youOwe: 0, family: false },
    { personKey: 'vpa:sample.meena', name: 'Sample Meena', theirPart: 1000, paid: 1000, letGo: 0, owedToYou: 0, youOwe: 0, family: true },
  ],
  bills: [
    { txnId: 'hotel', date: '2026-12-04', title: 'Sample Beach Shack', amount: 3000, yourShare: 1000, split: true,
      reimbursable: false, counted: true, paymentAmount: 4000, lent: false },
    { txnId: 'moved', date: '2026-12-03', title: 'Sample Cab', amount: 1100, yourShare: 0, split: false,
      reimbursable: false, counted: false, paymentAmount: 1100, lent: false },
  ],
};

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
      <EventScreen route={{ key: 'k', name: 'Event', params: { eventId: 'goa' } }} />
    </QueryClientProvider>,
  );
}
const figure = (label: string) => within(screen.getByTestId(`figure-${label}`)).getByTestId('figure-amount').props.children;

beforeEach(() => {
  get.mockReset().mockResolvedValue(GOA);
  edit.mockReset().mockResolvedValue(GOA);
  remove.mockReset().mockResolvedValue(undefined);
  removeBill.mockReset().mockResolvedValue(GOA);
  mockNavigate.mockReset();
  mockGoBack.mockReset();
  (usePreventScreenCapture as jest.Mock).mockClear();
});

describe('EventScreen', () => {
  it('showsTheFigures: four, and no You owe at zero', async () => {
    show();
    expect(await screen.findByText('Sample Goa trip')).toBeOnTheScreen();
    expect(screen.getByText('3 Dec – 7 Dec 2026 · 2 payments · Active')).toBeOnTheScreen();
    expect(figure('Trip total')).toBe('₹4,200');
    expect(figure('You paid')).toBe('₹4,200');
    expect(figure('Your share')).toBe('₹2,600');
    expect(figure('Owed to you')).toBe('₹1,600');
    expect(screen.queryByTestId('figure-You owe')).toBeNull();
  });

  it('showsYouOweAndNetWhenOwing', async () => {
    get.mockResolvedValue({ ...GOA, figures: { ...GOA.figures, youOwe: 250, net: 1350 } });
    show();
    await screen.findByText('Sample Goa trip');
    expect(figure('You owe')).toBe('₹250');
    expect(figure('Net')).toBe('₹1,350');
  });

  it('officeShownApart', async () => {
    get.mockResolvedValue({ ...GOA, figures: { ...GOA.figures, office: { total: 2400, received: 0, waiting: 2400 } } });
    show();
    const office = await screen.findByTestId('office');
    expect(within(office).getByText('Office will pay back')).toBeOnTheScreen();
    expect(within(office).getByText('₹2,400')).toBeOnTheScreen();
    expect(within(office).getByText('received ₹0 · waiting ₹2,400')).toBeOnTheScreen();
  });

  it('peopleOpenTheirPage, family tagged', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Sample Rahul, owes you ₹600' }));
    expect(mockNavigate).toHaveBeenCalledWith('Person', { personKey: 'vpa:sample.rahul' });
    expect(screen.getByRole('button', { name: 'Sample Meena, Family, settled' })).toBeOnTheScreen();
  });

  it('notCountedBillIsGreyed', async () => {
    show();
    const row = await screen.findByTestId('bill-moved');
    expect(within(row).getByText('Not counted')).toBeOnTheScreen();
    expect(within(row).getByText('₹1,100').props.style).toEqual(expect.arrayContaining([expect.objectContaining({ textDecorationLine: 'line-through' })]));
  });

  it('lentBillSaysLent: a row adding nothing to Your share says why', async () => {
    get.mockResolvedValue({ ...GOA, bills: [{ txnId: 'cash', date: '2026-12-05', title: 'Sample Rahul', amount: 2000,
      yourShare: 0, split: false, reimbursable: false, counted: true, paymentAmount: 2000, lent: true }, ...GOA.bills] });
    show();
    expect(within(await screen.findByTestId('bill-cash')).getByText('5 Dec · Lent')).toBeOnTheScreen();
    expect(within(screen.getByTestId('bill-hotel')).queryByText(/Lent/)).toBeNull();
  });

  it('billOpensTheSplitScreen with the payment’s own amount', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: /^Sample Beach Shack/ }));
    expect(screen.getByTestId('split-sheet').props.children).toBe('hotel 4000');
  });

  it('removeABill', async () => {
    show();
    const row = await screen.findByTestId('bill-hotel');
    fireEvent.press(within(row).getByRole('button', { name: 'Remove Sample Beach Shack from event' }));
    await waitFor(() => expect(removeBill).toHaveBeenCalledWith('goa', 'hotel'));
  });

  it('editNameAndDates', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.changeText(screen.getByLabelText('Event name'), 'Sample Goa and Gokarna');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith('goa', { name: 'Sample Goa and Gokarna', startDate: '2026-12-03', endDate: '2026-12-07' }));
  });

  it('markFinishedAndArchive', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Mark finished' }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith('goa', expect.objectContaining({ status: 'FINISHED' })));
    fireEvent.press(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(edit).toHaveBeenLastCalledWith('goa', expect.objectContaining({ status: 'ARCHIVED' })));
  });

  it('deleteAsksFirst', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Delete Sample Goa trip? Its payments and splits stay as they are.')).toBeOnTheScreen();
    expect(remove).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('goa'));
    await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
  });

  it('deleteDoesNotRefetchTheDeletedEvent: no "isn\'t there" flash while the screen slides away', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));
    fireEvent.press(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(mockGoBack).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('keepsFiguresWhenARefetchFails', async () => {
    show();
    await screen.findByText('Sample Goa trip');
    get.mockRejectedValue(new Error('offline'));
    fireEvent.press(screen.getByRole('button', { name: 'Mark finished' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(figure('Trip total')).toBe('₹4,200');
    expect(screen.queryByText(/Couldn.t load/)).toBeNull();
  });

  it('unknownEventSaysSo', async () => {
    get.mockRejectedValue({ response: { status: 404, data: { errorCode: 'TXN_002' } } });
    show();
    expect(await screen.findByText("This event isn't there any more.")).toBeOnTheScreen();
  });

  it('blocksScreenCapture', async () => {
    show();
    await screen.findByText('Sample Goa trip');
    expect(usePreventScreenCapture).toHaveBeenCalled();
  });

  it('addPaymentsOpensThePicker', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Add payments' }));
    expect(screen.getByTestId('bill-picker').props.children).toBe('Sample Goa trip');
  });
});
