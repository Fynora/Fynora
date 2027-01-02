import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type EventPerson, type PersonDetail } from '../../api/endpoints';
import { TripSettle } from './TripSettle';
import type { TripScope } from '../../lib/personSummary';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  peopleApi: { person: vi.fn(), settle: vi.fn(), payCash: vi.fn(), preferences: vi.fn(), setOwnUpiId: vi.fn() },
}));
// The QR card draws on a canvas, which jsdom has not got; PaymentCard.test.tsx covers it.
vi.mock('./PaymentCard', () => ({ PaymentCard: () => <div data-testid="card" /> }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const person = vi.mocked(peopleApi.person);
const settle = vi.mocked(peopleApi.settle);
const payCash = vi.mocked(peopleApi.payCash);
const preferences = vi.mocked(peopleApi.preferences);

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

const onClose = vi.fn();
function show(p: EventPerson = row()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <TripSettle person={p} trip={TRIP} onClose={onClose} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  person.mockReset().mockResolvedValue(detail());
  settle.mockReset().mockResolvedValue(undefined);
  payCash.mockReset().mockResolvedValue(undefined);
  preferences.mockReset().mockResolvedValue({ ownUpiId: null });
  refreshed.mockReset();
  onClose.mockReset();
});

describe('TripSettle (Part 16 PR 4)', () => {
  it('shows the trip line and the whole balance', async () => {
    show();
    const panel = screen.getByRole('dialog', { name: 'Settle with Sample Priya' });
    expect(within(panel).getByText('On this trip: owes you ₹2,000')).toBeInTheDocument();
    expect(await within(panel).findByText('Owes you ₹2,500 in all')).toBeInTheDocument();
    expect(within(panel).getByText('This is everything with Sample Priya, not only this trip: ₹2,500.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Ask for ₹2,500' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Let it go' })).toBeInTheDocument();
  });

  it('cancel-out shows the whole balance', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1000 }));
    show(row({ owedToYou: 3000, youOwe: 2000 }));
    expect(screen.getByText('On this trip: owes you ₹3,000, you owe ₹2,000')).toBeInTheDocument();
    expect(await screen.findByText('Owes you ₹1,000 in all')).toBeInTheDocument();
    // The trip's net is the whole balance here: nothing more to warn about.
    expect(screen.queryByText(/^This is everything/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(screen.getByRole('button', { name: 'All ₹1,000' }));
    expect(payCash).toHaveBeenCalledTimes(1);
    expect(payCash).toHaveBeenCalledWith('vpa:priya.k', 1000, 1000);
  });

  it('user owes: no Ask, no Let it go', async () => {
    person.mockResolvedValue(detail({ owedToUser: -300, openItems: [] }));
    show(row({ owedToYou: 0, youOwe: 300 }));
    expect(screen.getByText('On this trip: you owe ₹300')).toBeInTheDocument();
    expect(await screen.findByText('You owe ₹300 in all')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paid them in cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ask for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Let it go' })).not.toBeInTheDocument();
  });

  it('all settled offers nothing', async () => {
    person.mockResolvedValue(detail({ owedToUser: 0, openItems: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeInTheDocument();
    for (const name of ['Ask for ₹2,500', 'Share summary', 'Paid in cash', 'Paid them in cash', 'Let it go']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('cash with no answer from the server: says it may be saved, and reads what is owed again', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(await screen.findByRole('button', { name: 'All ₹2,500' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeInTheDocument();
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('settles once on a double tap', async () => {
    let finish: () => void = () => {};
    payCash.mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    const cash = screen.getByRole('button', { name: 'All ₹2,500' });
    await userEvent.click(cash);
    await userEvent.click(cash);
    finish();
    expect(await screen.findByText('Settled in cash.')).toBeInTheDocument();
    expect(payCash).toHaveBeenCalledTimes(1);
  });

  it('read failure offers retry, no buttons', async () => {
    person.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't load this.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Paid in cash' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Owes you ₹2,500 in all')).toBeInTheDocument();
    expect(person).toHaveBeenCalledTimes(2);
  });

  it('cash refreshes people and money figures', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(screen.getByRole('button', { name: 'All ₹2,500' }));
    expect(await screen.findByText('Settled in cash.')).toBeInTheDocument();
    // MONEY_FIGURE_KEYS includes 'people': the trip, the person page and the list read again.
    expect(refreshed).toHaveBeenCalledTimes(1);
  });

  it('Ask never settles', async () => {
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for ₹2,500' }));
    expect(await screen.findByRole('dialog', { name: 'Ask Sample Priya' })).toBeInTheDocument();
    expect(settle).not.toHaveBeenCalled();
    expect(payCash).not.toHaveBeenCalled();
  });

  it("shares only the trip's lines", async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Share summary' }));
    const preview = await screen.findByRole('dialog', { name: 'Share with Sample Priya' });
    expect(within(preview).getByText(/from Sample Goa trip: ₹2,000 Sample hotel on 5 Dec\. ₹2,000 for the trip, ₹2,500 in all\./)).toBeInTheDocument();
    expect(within(preview).queryByText(/Sample lunch/)).not.toBeInTheDocument();
  });

  it('keeps focus on Ask once its prompt closes', async () => {
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Ask for ₹2,500' }));
    await screen.findByRole('dialog', { name: 'Ask Sample Priya' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Ask Sample Priya' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask for ₹2,500' })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('cannot be closed while a settle is saving', async () => {
    let finish: () => void = () => {};
    payCash.mockImplementation(() => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Paid in cash' }));
    await userEvent.click(screen.getByRole('button', { name: 'All ₹2,500' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    finish();
    expect(await screen.findByText('Settled in cash.')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
