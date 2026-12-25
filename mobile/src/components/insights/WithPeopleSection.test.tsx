import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PersonBalance } from '../../api/endpoints';
import { WithPeopleSection } from './WithPeopleSection';

jest.mock('../../api/endpoints', () => ({ peopleApi: { list: jest.fn(), suggestions: jest.fn() } }));
const people = peopleApi as jest.Mocked<typeof peopleApi>;

// Every name and amount here is invented.
const person = (personKey: string, label: string, owedToUser: number, family = false): PersonBalance => ({
  personKey, label, owedToUser, since: '2026-09-03', family,
});
const k = person('vpa:friend.k', 'Friend K', 500);

function draw() {
  const onOpenPerson = jest.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><WithPeopleSection onOpenPerson={onOpenPerson} /></QueryClientProvider>);
  return onOpenPerson;
}

beforeEach(() => {
  people.list.mockReset().mockResolvedValue([]);
  people.suggestions.mockReset().mockResolvedValue({ items: [], expected: [] });
});

let dimensions: jest.SpyInstance | undefined;
function textSize(fontScale: number) {
  dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}
afterEach(() => { dimensions?.mockRestore(); dimensions = undefined; });

describe('WithPeopleSection', () => {
  it.each([[1, 'row'], [2, 'column']])('at text size %s puts the amounts in a %s, so no name breaks in the middle', async (size, direction) => {
    textSize(size);
    people.list.mockResolvedValue([k]);
    draw();
    await screen.findByText('Owed to you');
    expect(StyleSheet.flatten(screen.getByTestId('person-line').props.style).flexDirection).toBe(direction);
  });

  it('lists who owes the user and whom the user owes, never family, and opens a person', async () => {
    people.list.mockResolvedValue([
      k, person('vpa:friend.a', 'Friend A', 1200), person('vpa:friend.p', 'Friend P', -800), person('vpa:sibling.s', 'Sibling S', 3000, true),
    ]);
    const onOpenPerson = draw();
    await screen.findByText('Owed to you');
    expect(screen.getByText('You owe')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Friend A owes you ₹1,200' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'You owe Friend P ₹800' })).toBeOnTheScreen();
    expect(screen.queryByText('Sibling S')).toBeNull();
    expect(screen.queryByText('Expected in')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Friend K owes you ₹500' }));
    expect(onOpenPerson).toHaveBeenCalledWith(k);
  });

  it('lists the shares, split parts and reimbursements expected in, also with nobody owing anything', async () => {
    people.suggestions.mockResolvedValue({
      items: [],
      expected: [{ personKey: 'vpa:flatmate.a', label: 'Flatmate A', usualAmount: 9000, usualDay: 4, late: true, ruleId: 'r1' }],
      expectedParts: [{ partId: 'p1', billId: 'b1', personKey: 'vpa:flatmate.b', label: 'Flatmate B', billLabel: 'Rent', left: 1200, billDate: '2026-09-05', late: false }],
      waitingReimbursements: [{ partId: 'p9', billId: 'b9', employerLabel: 'Qzx Tech', billLabel: 'Travel', left: 2400, billDate: '2026-09-04' }],
    });
    draw();
    expect(await screen.findByText("Flatmate A's share")).toBeOnTheScreen();
    expect(screen.getByText('late, usually around the 4th')).toBeOnTheScreen();
    expect(screen.getByText('+₹9,000')).toBeOnTheScreen();
    expect(screen.getByText("Flatmate B's part of Rent")).toBeOnTheScreen();
    expect(screen.getByText('Reimbursement from Qzx Tech')).toBeOnTheScreen();
    expect(screen.queryByText('Owed to you')).toBeNull();
  });

  it('is not there with nobody on either side, or on a server without it', async () => {
    people.list.mockRejectedValue(new Error('404'));
    people.suggestions.mockRejectedValue(new Error('404'));
    draw();
    await waitFor(() => expect(people.suggestions).toHaveBeenCalled());
    expect(screen.queryByText('With people')).toBeNull();
  });
});
