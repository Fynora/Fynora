import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type EventPerson, type PersonDetail } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import type { TripScope } from '../../lib/personSummary';
import { TripSettleSheet } from './TripSettleSheet';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { person: jest.fn(), settle: jest.fn(), payCash: jest.fn(), preferences: jest.fn(), setOwnUpiId: jest.fn() },
}));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
jest.mock('../../lib/invalidateFinancialData', () => ({
  ...jest.requireActual('../../lib/invalidateFinancialData'),
  invalidateFinancialData: jest.fn(),
}));
// Capturing a view and the share sheet are native; shareCard.test.ts covers them.
jest.mock('../../lib/shareCard', () => ({ shareCard: jest.fn() }));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const person = peopleApi.person as jest.Mock;
const settle = peopleApi.settle as jest.Mock;
const payCash = peopleApi.payCash as jest.Mock;
const preferences = peopleApi.preferences as jest.Mock;

const TRIP: TripScope = { name: 'Sample Goa trip', billIds: new Set(['t-hotel']), otherBillIds: new Set(['ob-cab']) };

function row(overrides: Partial<EventPerson> = {}): EventPerson {
  return { personKey: 'vpa:priya.k', name: 'Sample Priya', theirPart: 2000, paid: 0, letGo: 0, owedToYou: 2000, youOwe: 0, family: false, ...overrides };
}

function detail(overrides: Partial<PersonDetail> = {}): PersonDetail {
  return {
    personKey: 'vpa:priya.k', label: 'Sample Priya', owedToUser: 2500, since: '2026-11-20', family: false,
    timeline: [], rules: [],
    openItems: [
      { date: '2026-11-20', left: 500, original: 500, kind: 'LENT', note: 'Sample lunch', txnId: 't-nov' },
      { date: '2026-12-05', left: 2000, original: 2000, kind: 'LENT', note: 'Sample hotel', txnId: 't-hotel' },
    ],
    ...overrides,
  };
}

const onClose = jest.fn();
function show(p: EventPerson = row()) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <TripSettleSheet person={p} trip={TRIP} onClose={onClose} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  person.mockReset().mockResolvedValue(detail());
  settle.mockReset().mockResolvedValue(undefined);
  payCash.mockReset().mockResolvedValue(undefined);
  preferences.mockReset().mockResolvedValue({ ownUpiId: null });
  (invalidateFinancialData as jest.Mock).mockReset();
  onClose.mockReset();
});

describe('TripSettleSheet (Part 16 PR 4)', () => {
  it('shows the trip line and the whole balance', async () => {
    show();
    expect(screen.getByRole('header', { name: 'Settle with Sample Priya' })).toBeOnTheScreen();
    expect(screen.getByText('On this trip: owes you ₹2,000')).toBeOnTheScreen();
    expect(await screen.findByText('Owes you ₹2,500 in all')).toBeOnTheScreen();
    expect(screen.getByText('This is everything with Sample Priya, not only this trip: ₹2,500.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Ask for ₹2,500' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Let it go' })).toBeOnTheScreen();
  });

  it('cancel-out shows the whole balance', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1000 }));
    show(row({ owedToYou: 3000, youOwe: 2000 }));
    expect(screen.getByText('On this trip: owes you ₹3,000, you owe ₹2,000')).toBeOnTheScreen();
    expect(await screen.findByText('Owes you ₹1,000 in all')).toBeOnTheScreen();
    expect(screen.queryByText(/^This is everything/)).not.toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Paid in cash' }));
    fireEvent.press(screen.getByRole('button', { name: 'All ₹1,000' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledTimes(1));
    expect(payCash).toHaveBeenCalledWith('vpa:priya.k', 1000, 1000);
  });

  it('user owes: no Ask, no Let it go', async () => {
    person.mockResolvedValue(detail({ owedToUser: -300, openItems: [] }));
    show(row({ owedToYou: 0, youOwe: 300 }));
    expect(screen.getByText('On this trip: you owe ₹300')).toBeOnTheScreen();
    expect(await screen.findByText('You owe ₹300 in all')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Paid them in cash' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Ask for/ })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Let it go' })).not.toBeOnTheScreen();
  });

  it('all settled offers nothing', async () => {
    person.mockResolvedValue(detail({ owedToUser: 0, openItems: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeOnTheScreen();
    for (const name of ['Ask for ₹2,500', 'Share summary', 'Paid in cash', 'Paid them in cash', 'Let it go']) {
      expect(screen.queryByRole('button', { name })).not.toBeOnTheScreen();
    }
  });

  it('cash with no answer from the server: says it may be saved, and reads what is owed again', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    (invalidateFinancialData as jest.Mock).mockClear();
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.press(await screen.findByRole('button', { name: 'All ₹2,500' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeTruthy();
    expect(invalidateFinancialData).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('settles once on a double tap', async () => {
    let finish: () => void = () => {};
    payCash.mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    const cash = screen.getByRole('button', { name: 'All ₹2,500' });
    fireEvent.press(cash);
    fireEvent.press(cash);
    finish();
    expect(await screen.findByText('Settled in cash.')).toBeOnTheScreen();
    expect(payCash).toHaveBeenCalledTimes(1);
  });

  it('read failure offers retry, no buttons', async () => {
    person.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't load this.")).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Paid in cash' })).not.toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Owes you ₹2,500 in all')).toBeOnTheScreen();
    expect(person).toHaveBeenCalledTimes(2);
  });

  it('cash refreshes people and money figures', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.press(screen.getByRole('button', { name: 'All ₹2,500' }));
    expect(await screen.findByText('Settled in cash.')).toBeOnTheScreen();
    // invalidateFinancialData covers 'people': the trip, the person screen and the list read again.
    expect(invalidateFinancialData).toHaveBeenCalledTimes(1);
  });

  it('Ask never settles', async () => {
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Ask for ₹2,500' }));
    expect(await screen.findByText('Ask Sample Priya')).toBeOnTheScreen();
    expect(settle).not.toHaveBeenCalled();
    expect(payCash).not.toHaveBeenCalled();
  });

  it("shares only the trip's lines", async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Share summary' }));
    expect(await screen.findByRole('header', { name: 'Share with Sample Priya' })).toBeOnTheScreen();
    expect(screen.getByText(/from Sample Goa trip: ₹2,000 Sample hotel on 5 Dec\. ₹2,000 for the trip, ₹2,500 in all\./)).toBeOnTheScreen();
    expect(screen.queryByText(/Sample lunch/)).not.toBeOnTheScreen();
  });
});
