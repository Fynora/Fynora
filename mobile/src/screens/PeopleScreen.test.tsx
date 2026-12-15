import { Keyboard } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { trackNavigation } from '../lib/trackNavigation';
import { PeopleScreen } from './PeopleScreen';

// Every name and amount here is invented.
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('../api/endpoints', () => ({ peopleApi: { all: jest.fn() } }));
jest.mock('../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));
const all = peopleApi.all as jest.Mock;

function item(overrides: Partial<PeopleListItem>): PeopleListItem {
  return { personKey: 'vpa:x', label: 'X', latest: '2026-12-03', typed: false, relationship: null, family: false, owedToUser: 0, ...overrides };
}

const LIST: PeopleListItem[] = [
  item({ personKey: 'vpa:sample.cook', label: 'Sample Ramesh', relationship: 'COOK' }),
  item({ personKey: 'vpa:sample.friend', label: 'Sample Priya', relationship: 'FRIEND', owedToUser: 700, latest: '2026-11-28' }),
  item({ personKey: 'vpa:sample.lender', label: 'Sample Arjun', owedToUser: -1200, latest: '2026-11-20' }),
  item({ personKey: 'vpa:sample.mother', label: 'Sample Meena', family: true, latest: '2026-11-10' }),
  item({ personKey: 'typed:abc', label: 'Sample Typed', typed: true, latest: null }),
];

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <PeopleScreen />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  all.mockReset().mockResolvedValue(LIST);
  mockNavigate.mockReset();
  (trackNavigation as jest.Mock).mockReset();
});

describe('PeopleScreen', () => {
  it('lists everyone in the order the server sends, with tag and one line each', async () => {
    show();
    const rows = await screen.findAllByTestId('people-row');
    expect(rows.map((r) => within(r).getByTestId('person-name').props.children)).toEqual([
      'Sample Ramesh', 'Sample Priya', 'Sample Arjun', 'Sample Meena', 'Sample Typed',
    ]);
    expect(within(rows[0]).getByText('Cook')).toBeOnTheScreen();
    expect(within(rows[0]).getByText('Latest payment 3 Dec')).toBeOnTheScreen();
    expect(within(rows[1]).getByText('Owes you ₹700')).toBeOnTheScreen();
    expect(within(rows[2]).getByText('You owe ₹1,200')).toBeOnTheScreen();
    expect(within(rows[3]).getByText('Relative')).toBeOnTheScreen();
    expect(within(rows[4]).getByText('Typed in by you')).toBeOnTheScreen();
  });

  it('reads each row out as one sentence', async () => {
    show();
    expect(await screen.findByLabelText('Sample Priya, Friend, Owes you ₹700')).toBeOnTheScreen();
    expect(screen.getByLabelText('Sample Ramesh, Cook, Latest payment 3 Dec')).toBeOnTheScreen();
  });

  it('narrows by name as you type, and says when no one matches', async () => {
    show();
    await screen.findAllByTestId('people-row');
    fireEvent.changeText(screen.getByLabelText('Search by name'), 'pri');
    expect(screen.getAllByTestId('people-row')).toHaveLength(1);
    fireEvent.changeText(screen.getByLabelText('Search by name'), 'zz');
    expect(screen.queryAllByTestId('people-row')).toHaveLength(0);
    expect(screen.getByText("No one called 'zz'.")).toBeOnTheScreen();
  });

  it('opens the person page on tap', async () => {
    show();
    fireEvent.press((await screen.findAllByTestId('people-row'))[1]);
    expect(mockNavigate).toHaveBeenCalledWith('Person', { personKey: 'vpa:sample.friend' });
  });

  it('puts the keyboard away when a row opens, so it is not back up on return', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    show();
    await screen.findAllByTestId('people-row');
    fireEvent.changeText(screen.getByLabelText('Search by name'), 'pri');
    fireEvent.press(screen.getAllByTestId('people-row')[0]);
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
  });

  it('invites an import when there is no one yet, without a search box', async () => {
    all.mockResolvedValue([]);
    show();
    expect(await screen.findByText('People Fynora finds in your payments show up here after you import a statement.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Search by name')).toBeNull();
  });

  it('says it could not load, and tries again', async () => {
    all.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your people.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getAllByTestId('people-row')).toHaveLength(5));
    expect(all).toHaveBeenCalledTimes(2);
  });

  it('opensEvents: trips and other events are reached from People (people spec Part 16)', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Events, trips and shared outings' }));
    expect(mockNavigate).toHaveBeenCalledWith('Events');
  });
});
