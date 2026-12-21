import { Dimensions, Keyboard, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { trackNavigation } from '../lib/trackNavigation';
import { FLOW_TONES } from '../lib/heroTones';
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

// useWindowDimensions reads through Dimensions.get, as MenuGroup.test.tsx notes.
const dimensionsGetSpy = jest.spyOn(Dimensions, 'get');
const atTextScale = (fontScale: number) =>
  dimensionsGetSpy.mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
beforeEach(() => { atTextScale(1); });

function item(overrides: Partial<PeopleListItem>): PeopleListItem {
  return { personKey: 'vpa:x', label: 'X', latest: '2026-12-03', typed: false, relationship: null, family: false, owedToUser: 0, ...overrides };
}

// The server's order: latest payment first.
const LIST: PeopleListItem[] = [
  item({ personKey: 'vpa:sample.cook', label: 'Sample Ramesh', relationship: 'COOK' }),
  item({ personKey: 'vpa:sample.friend', label: 'Sample Priya', relationship: 'FRIEND', owedToUser: 700, latest: '2026-11-28' }),
  item({ personKey: 'vpa:sample.lender', label: 'Sample Arjun', owedToUser: -1200, latest: '2026-11-20' }),
  item({ personKey: 'vpa:sample.mother', label: 'Sample Meena', family: true, latest: '2026-11-10' }),
  item({ personKey: 'typed:abc', label: 'Sample Typed', typed: true, latest: null }),
];

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <PeopleScreen />
    </QueryClientProvider>,
  );
  return client;
}

const rowNames = () => screen.queryAllByTestId('people-row').map((r) => within(r).getByTestId('person-name').props.children);
const flatColour = (node: { props: { [name: string]: unknown } }) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)).color;

beforeEach(() => {
  all.mockReset().mockResolvedValue(LIST);
  mockNavigate.mockReset();
  (trackNavigation as jest.Mock).mockReset();
});

describe('PeopleScreen', () => {
  it('shows the totals on the dark band, read out as one summary', async () => {
    show();
    const band = await screen.findByTestId('people-totals');
    expect(band.props.accessibilityLabel).toBe('Open with 2 people, Owed to you ₹700, You owe ₹1,200');
    expect(flatColour(within(band).getByText('₹700'))).toBe(FLOW_TONES.in);
    expect(flatColour(within(band).getByText('₹1,200'))).toBe(FLOW_TONES.over);
  });

  it('says nothing is open, in the plain colour, when no money is open', async () => {
    all.mockResolvedValue([LIST[0], LIST[3]]);
    show();
    const band = await screen.findByTestId('people-totals');
    expect(within(band).getByText('Nothing open right now')).toBeOnTheScreen();
    expect(within(band).getAllByText('₹0').map(flatColour)).toEqual([FLOW_TONES.text, FLOW_TONES.text]);
    expect(screen.getByText('Everyone')).toBeOnTheScreen();
    expect(screen.queryByText('Open balances')).toBeNull();
  });

  it('puts open balances first, largest first, then everyone else in the server order', async () => {
    show();
    await screen.findAllByTestId('people-row');
    expect(screen.getByText('Open balances')).toBeOnTheScreen();
    expect(screen.getByText('Everyone else')).toBeOnTheScreen();
    expect(rowNames()).toEqual(['Sample Arjun', 'Sample Priya', 'Sample Ramesh', 'Sample Meena', 'Sample Typed']);
  });

  it('gives each row its initials, tag, latest payment and any open amount', async () => {
    show();
    const [arjun, priya, ramesh, meena, typed] = await screen.findAllByTestId('people-row');
    expect(within(arjun).getByText('₹1,200')).toBeOnTheScreen();
    expect(within(arjun).getByText('you owe')).toBeOnTheScreen();
    expect(within(priya).getByText('Friend')).toBeOnTheScreen();
    expect(within(priya).getByText('owes you')).toBeOnTheScreen();
    expect(within(ramesh).getByText('SR')).toBeOnTheScreen();
    expect(within(ramesh).getByText('Cook')).toBeOnTheScreen();
    expect(within(ramesh).getByText('Latest payment 3 Dec')).toBeOnTheScreen();
    expect(within(meena).getByText('Relative')).toBeOnTheScreen();
    expect(within(typed).getByText('Typed in by you')).toBeOnTheScreen();
  });

  it('reads each row out as one sentence', async () => {
    show();
    expect(await screen.findByLabelText('Sample Priya, Friend, Owes you ₹700, Latest payment 28 Nov')).toBeOnTheScreen();
    expect(screen.getByLabelText('Sample Ramesh, Cook, Latest payment 3 Dec')).toBeOnTheScreen();
    expect(screen.getByLabelText('Sample Typed, Typed in by you')).toBeOnTheScreen();
  });

  it('keeps name, tag and amount on one line at normal text sizes', async () => {
    all.mockResolvedValue(LIST);
    show();
    const [name] = await screen.findAllByTestId('person-name');
    expect(name.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(screen.getAllByTestId('people-row-amount')[0].props.style).alignItems).toBe('flex-end');
  });

  it('stacks a row at accessibility text sizes, so the whole name still shows', async () => {
    atTextScale(1.65);
    all.mockResolvedValue(LIST);
    show();
    const [name] = await screen.findAllByTestId('person-name');
    expect(name.props.numberOfLines).toBe(2);
    // The amount sits under the name and detail, one line of figure and words.
    const amount = StyleSheet.flatten(screen.getAllByTestId('people-row-amount')[0].props.style);
    expect(amount.flexDirection).toBe('row');
    expect(within(screen.getAllByTestId('people-row')[0]).getByText('₹1,200')).toBeTruthy();
  });

  it('offers only the filters someone is in, and narrows to the one chosen', async () => {
    show();
    await screen.findAllByTestId('people-row');
    expect(screen.getAllByTestId(/^people-filter-/).map((b) => b.props.testID)).toEqual([
      'people-filter-all', 'people-filter-owesYou', 'people-filter-youOwe', 'people-filter-family', 'people-filter-shared', 'people-filter-service',
    ]);
    expect(screen.getByTestId('people-filter-all').props.accessibilityState).toEqual({ selected: true });

    fireEvent.press(screen.getByRole('button', { name: 'Service' }));
    expect(rowNames()).toEqual(['Sample Ramesh']);
    expect(screen.getByTestId('people-filter-service').props.accessibilityState).toEqual({ selected: true });
    expect(screen.queryByText('Open balances')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'You owe' }));
    expect(rowNames()).toEqual(['Sample Arjun']);
  });

  it('goes back to All when no one is left in the chosen filter', async () => {
    const client = show();
    await screen.findAllByTestId('people-row');
    fireEvent.press(screen.getByRole('button', { name: 'You owe' }));
    expect(rowNames()).toEqual(['Sample Arjun']);
    all.mockResolvedValue(LIST.map((p) => (p.personKey === 'vpa:sample.lender' ? { ...p, owedToUser: 0 } : p)));
    await act(() => client.invalidateQueries({ queryKey: ['people', 'all'] }));
    await waitFor(() => expect(rowNames()).toHaveLength(5));
    expect(screen.queryByTestId('people-filter-youOwe')).toBeNull();
    expect(screen.getByTestId('people-filter-all').props.accessibilityState).toEqual({ selected: true });

    // Arjun lends again: All stays chosen rather than You owe coming back by itself.
    all.mockResolvedValue(LIST);
    await act(() => client.invalidateQueries({ queryKey: ['people', 'all'] }));
    await screen.findByTestId('people-filter-youOwe');
    expect(screen.getByTestId('people-filter-all').props.accessibilityState).toEqual({ selected: true });
    expect(rowNames()).toHaveLength(5);
  });

  it('narrows by name as you type, with the filter, and says when no one matches', async () => {
    show();
    await screen.findAllByTestId('people-row');
    fireEvent.changeText(screen.getByLabelText('Search by name'), 'pri');
    expect(rowNames()).toEqual(['Sample Priya']);
    fireEvent.press(screen.getByRole('button', { name: 'Service' }));
    expect(screen.queryAllByTestId('people-row')).toHaveLength(0);
    // Priya exists, just not in Service: the message says so and offers everyone.
    expect(screen.getByText("No one called 'pri' in Service.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Show everyone' }));
    expect(screen.getByTestId('people-filter-all').props.accessibilityState).toEqual({ selected: true });
    expect(rowNames()).toEqual(['Sample Priya']);
    fireEvent.changeText(screen.getByLabelText('Search by name'), 'zz');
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

  it('invites an import when there is no one yet, without a search box or totals', async () => {
    all.mockResolvedValue([]);
    show();
    expect(await screen.findByText('People Fynora finds in your payments show up here after you import a statement.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Search by name')).toBeNull();
    expect(screen.queryByTestId('people-totals')).toBeNull();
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
