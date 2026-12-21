import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { trackNavigation } from '../lib/trackNavigation';
import People from './People';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({ peopleApi: { all: vi.fn() } }));
vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));
const mockAsk = vi.fn();
vi.mock('../components/people/AskForMoney', () => ({ useAskForMoney: () => ({ ask: mockAsk, prompt: null }) }));
const all = vi.mocked(peopleApi.all);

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

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}|{JSON.stringify(loc.state)}</p>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/people']}>
        <Routes>
          <Route path="/app/people" element={<People />} />
          <Route path="/app/people/:personKey" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/** Each person row's link, found by the name inside it. */
const rowLinks = () => screen.queryAllByTestId('person-name').map((n) => n.closest('a') as HTMLElement);
const names = (within_: HTMLElement) => within(within_).queryAllByTestId('person-name').map((n) => n.textContent);
async function findRows() {
  await screen.findAllByTestId('person-name');
  return rowLinks();
}
const section = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  all.mockReset().mockResolvedValue(LIST);
  mockAsk.mockReset();
  vi.mocked(trackNavigation).mockReset();
});

describe('People', () => {
  it('shows the totals: owed to you, what you owe, and how many people', async () => {
    show();
    const band = await screen.findByRole('region', { name: 'Totals' });
    expect(within(band).getByText('₹700')).toHaveClass('text-[#8ED3AE]');
    expect(within(band).getByText('₹1,200')).toHaveClass('text-[#f87171]');
    expect(within(band).getAllByText('1 person')).toHaveLength(2);
    expect(within(band).getByText('5')).toBeInTheDocument();
    expect(within(band).getByText('1 family · 1 service')).toBeInTheDocument();
    // Figures this short sit side by side on a phone, at full size.
    expect(band.querySelector('dl')).not.toHaveClass('people-stack');
    expect(within(band).getByText('₹700')).toHaveClass('text-2xl');
  });

  it('stacks the band and steps the figures down a size once an amount reaches ₹10,00,000', async () => {
    all.mockResolvedValue([
      item({ personKey: 'vpa:big', label: 'Sample Big', owedToUser: 1_000_000 }),
      item({ personKey: 'vpa:small', label: 'Sample Small', owedToUser: -999_999 }),
    ]);
    show();
    const band = await screen.findByRole('region', { name: 'Totals' });
    expect(band.querySelector('dl')).toHaveClass('people-stack', 'grid-cols-1');
    expect(within(band).getByText('₹10,00,000')).toHaveClass('text-xl');
    expect(within(band).getByText('₹9,99,999')).toHaveClass('text-2xl');
  });

  it('puts open balances first, largest first, then everyone else in the server order', async () => {
    show();
    await findRows();
    expect(names(section('Open balances'))).toEqual(['Sample Arjun', 'Sample Priya']);
    expect(names(section('Everyone else'))).toEqual(['Sample Ramesh', 'Sample Meena', 'Sample Typed']);
  });

  it('gives each row its tag, its latest payment, and any open amount in colour', async () => {
    show();
    const [arjun, priya, ramesh, meena, typed] = await findRows();
    expect(within(arjun).getByText('₹1,200')).toHaveClass('text-danger');
    expect(within(arjun).getByText('you owe')).toBeInTheDocument();
    expect(within(priya).getByText('Friend')).toBeInTheDocument();
    expect(within(priya).getByText('₹700')).toHaveClass('text-success');
    expect(within(priya).getByText('owes you')).toBeInTheDocument();
    expect(within(priya).getByText('Latest payment 28 Nov')).toBeInTheDocument();
    expect(within(ramesh).getByText('Cook')).toBeInTheDocument();
    expect(within(ramesh).getByText('Latest payment 3 Dec')).toBeInTheDocument();
    expect(within(ramesh).getByText('SR')).toBeInTheDocument();
    // An old family switch with no tag reads the way the person page shows it.
    expect(within(meena).getByText('Relative')).toBeInTheDocument();
    expect(within(typed).getByText('Typed in by you')).toBeInTheDocument();
  });

  it('calls the rest just Everyone when nothing is open', async () => {
    all.mockResolvedValue([LIST[0], LIST[3]]);
    show();
    await findRows();
    expect(screen.queryByRole('region', { name: 'Open balances' })).toBeNull();
    expect(names(section('Everyone'))).toEqual(['Sample Ramesh', 'Sample Meena']);
    // Nothing open: the band shows nothing owed, in the plain colour.
    const band = screen.getByRole('region', { name: 'Totals' });
    expect(within(band).getAllByText('₹0')[0]).toHaveClass('text-[#F4F1EC]');
    expect(within(band).getAllByText('0 people')).toHaveLength(2);
  });

  it('offers only the filters someone is in, and narrows to the one chosen', async () => {
    const user = userEvent.setup();
    show();
    await findRows();
    const group = screen.getByRole('group', { name: 'Show' });
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Owes you', 'You owe', 'Family', 'Shared money', 'Service']);
    expect(within(group).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(group).getByRole('button', { name: 'Service' }));
    expect(within(group).getByRole('button', { name: 'Service' })).toHaveAttribute('aria-pressed', 'true');
    expect(rowLinks().map((r) => within(r).getByTestId('person-name').textContent)).toEqual(['Sample Ramesh']);
    expect(screen.queryByRole('region', { name: 'Open balances' })).toBeNull();

    await user.click(within(group).getByRole('button', { name: 'Owes you' }));
    expect(rowLinks().map((r) => within(r).getByTestId('person-name').textContent)).toEqual(['Sample Priya']);
  });

  it('goes back to All when no one is left in the chosen filter', async () => {
    const user = userEvent.setup();
    const client = show();
    await findRows();
    await user.click(screen.getByRole('button', { name: 'You owe' }));
    expect(rowLinks()).toHaveLength(1);
    // Arjun is settled up elsewhere and the list is read again.
    all.mockResolvedValue(LIST.map((p) => (p.personKey === 'vpa:sample.lender' ? { ...p, owedToUser: 0 } : p)));
    await act(() => client.invalidateQueries({ queryKey: ['people', 'all'] }));
    await waitFor(() => expect(rowLinks()).toHaveLength(5));
    expect(screen.queryByRole('button', { name: 'You owe' })).toBeNull();
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');

    // Arjun lends again: All stays chosen rather than You owe coming back by itself.
    all.mockResolvedValue(LIST);
    await act(() => client.invalidateQueries({ queryKey: ['people', 'all'] }));
    await screen.findByRole('button', { name: 'You owe' });
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(rowLinks()).toHaveLength(5);
  });

  it('shows no filters when everyone falls in no group and nothing is open', async () => {
    all.mockResolvedValue([item({ personKey: 'vpa:a', label: 'Sample A' })]);
    show();
    await findRows();
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull();
  });

  it('narrows by name as you type, with the filter, and says when no one matches', async () => {
    const user = userEvent.setup();
    show();
    await findRows();
    await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'pri');
    expect(rowLinks()).toHaveLength(1);
    expect(screen.getByText('Sample Priya')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Service' }));
    expect(rowLinks()).toHaveLength(0);
    // Priya exists, just not in Service: the message says so and offers everyone.
    expect(screen.getByText("No one called 'pri' in Service.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show everyone' }));
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(rowLinks()).toHaveLength(1);

    await user.clear(screen.getByRole('searchbox', { name: 'Search by name' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'zz');
    expect(rowLinks()).toHaveLength(0);
    expect(screen.getByText("No one called 'zz'.")).toBeInTheDocument();
  });

  it('opens the person page, saying it came from People', async () => {
    const user = userEvent.setup();
    show();
    await user.click((await findRows())[1]);
    expect(screen.getByTestId('where').textContent).toBe('/app/people/vpa%3Asample.friend|{"from":"people"}');
  });

  it('asks for money from someone who owes you, with the exact amount open', async () => {
    const user = userEvent.setup();
    all.mockResolvedValue([item({ personKey: 'vpa:p', label: 'Sample Priya', owedToUser: 700.4 })]);
    show();
    await user.click(await screen.findByRole('button', { name: 'Ask Sample Priya for ₹700' }));
    expect(mockAsk).toHaveBeenCalledWith({ label: 'Sample Priya', owed: 700.4 });
  });

  it('sends you to the person page to settle what you owe', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('link', { name: 'Settle up with Sample Arjun' }));
    expect(screen.getByTestId('where').textContent).toBe('/app/people/vpa%3Asample.lender|{"from":"people"}');
    expect(screen.queryByRole('button', { name: /^Ask Sample Arjun/ })).toBeNull();
  });

  it('invites an import when there is no one yet, without a search box or totals', async () => {
    all.mockResolvedValue([]);
    show();
    expect(await screen.findByText('People Fynora finds in your payments show up here after you import a statement.')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Totals' })).toBeNull();
  });

  it('says it could not load, and tries again', async () => {
    const user = userEvent.setup();
    all.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your people.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rowLinks()).toHaveLength(5));
    expect(all).toHaveBeenCalledTimes(2);
  });

  it('linksToEvents: trips and other events are reached from People (people spec Part 16)', async () => {
    show();
    expect(await screen.findByRole('link', { name: /events/i })).toHaveAttribute('href', '/app/events');
  });
});
