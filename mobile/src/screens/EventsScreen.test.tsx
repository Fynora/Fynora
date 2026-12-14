import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type EventListItem, type TripEvent } from '../api/endpoints';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { EventsScreen } from './EventsScreen';
import { rowOf } from '../test/rowOf';

// Every name and amount here is invented.
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('../api/endpoints', () => ({ eventsApi: { list: jest.fn(), create: jest.fn() } }));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
const list = eventsApi.list as jest.Mock;
const create = eventsApi.create as jest.Mock;

const item = (over: Partial<EventListItem>): EventListItem => ({
  id: 'e', name: 'E', startDate: null, endDate: null, status: 'ACTIVE', billCount: 0, total: 0, ...over,
});
const LIST: EventListItem[] = [
  item({ id: 'old', name: 'Sample Pune weekend', status: 'FINISHED', billCount: 2, total: 1800 }),
  item({ id: 'goa', name: 'Sample Goa trip', startDate: '2026-12-03', endDate: '2026-12-07', billCount: 4, total: 12400 }),
  item({ id: 'gone', name: 'Sample Diwali', status: 'ARCHIVED', billCount: 1, total: 500 }),
];

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <EventsScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  list.mockReset().mockResolvedValue(LIST);
  create.mockReset();
  mockNavigate.mockReset();
  (usePreventScreenCapture as jest.Mock).mockClear();
});

describe('EventsScreen', () => {
  it('listsActiveThenFinished: archived hidden until asked for, each opens its trip', async () => {
    show();
    const rows = await screen.findAllByTestId('event-row');
    expect(rows.map((r) => within(r).getByTestId('event-name').props.children)).toEqual(['Sample Goa trip', 'Sample Pune weekend']);
    expect(within(rows[0]).getByText('3 Dec – 7 Dec 2026')).toBeOnTheScreen();
    expect(within(rows[0]).getByText('4 payments · ₹12,400')).toBeOnTheScreen();
    expect(within(rows[1]).getByText('Finished')).toBeOnTheScreen();
    fireEvent.press(rows[0]);
    expect(mockNavigate).toHaveBeenCalledWith('Event', { eventId: 'goa' });
    fireEvent(screen.getByRole('switch', { name: 'Show archived' }), 'valueChange', true);
    expect(screen.getAllByTestId('event-name').map((n) => n.props.children)).toEqual(['Sample Goa trip', 'Sample Pune weekend', 'Sample Diwali']);
  });

  it('newEventOpensItsPage', async () => {
    create.mockResolvedValue({ id: 'new-1' } as TripEvent);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'New event' }));
    fireEvent.changeText(screen.getByLabelText('Event name'), 'Sample Goa trip');
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('Event', { eventId: 'new-1' }));
    expect(create).toHaveBeenCalledWith({ name: 'Sample Goa trip', startDate: null, endDate: null });
  });

  it('dropsTheButtonBelowTheTitle: large text moves the button down rather than splitting the title mid-word', async () => {
    show();
    const button = await screen.findByRole('button', { name: 'New event' });
    expect(rowOf(button)).toHaveStyle({ flexWrap: 'wrap' });
    // A title with a zero basis (flex: 1) never asks for its own width, so the row would never wrap.
    expect(screen.getByRole('header', { name: 'Events' })).toHaveStyle({ flexGrow: 1 });
    expect(screen.getByRole('header', { name: 'Events' })).not.toHaveStyle({ flex: 1 });
  });

  it('blankNameCannotSave', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'New event' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Event name'), '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByLabelText('Event name').props.maxLength).toBe(60);
    // Larger text must move a button to the next line, not off the screen.
    expect(rowOf(screen.getByRole('button', { name: 'Save' }))).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('emptyStateSaysWhatEventsAreFor', async () => {
    list.mockResolvedValue([]);
    show();
    expect(await screen.findByText("Group a trip's payments to see what it cost and who owes you.")).toBeOnTheScreen();
  });

  it('allArchivedSaysSo: the list is not a blank card', async () => {
    list.mockResolvedValue([item({ id: 'old', name: 'Sample Diwali', status: 'ARCHIVED' })]);
    show();
    expect(await screen.findByText('All your events are archived.')).toBeOnTheScreen();
    fireEvent(screen.getByRole('switch', { name: 'Show archived' }), 'valueChange', true);
    expect(await screen.findByText('Sample Diwali')).toBeOnTheScreen();
    expect(screen.queryByText('All your events are archived.')).not.toBeOnTheScreen();
  });

  it('failureWithoutDataShowsTryAgain', async () => {
    list.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(LIST);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByTestId('event-row')).toHaveLength(2);
  });

  it('blocksScreenCapture', async () => {
    show();
    await screen.findAllByTestId('event-row');
    expect(usePreventScreenCapture).toHaveBeenCalled();
  });
});
