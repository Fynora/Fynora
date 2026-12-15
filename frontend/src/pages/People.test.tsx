import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { trackNavigation } from '../lib/trackNavigation';
import People from './People';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({ peopleApi: { all: vi.fn() } }));
vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));
const all = vi.mocked(peopleApi.all);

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

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}|{JSON.stringify(loc.state)}</p>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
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
}

/** The person rows: every link but the one to Events (people spec Part 16). */
const personLinks = () => screen.queryAllByRole('link').filter((l) => l.getAttribute('href') !== '/app/events');
async function findPersonLinks() {
  await screen.findAllByTestId('person-name');
  return personLinks();
}

beforeEach(() => {
  all.mockReset().mockResolvedValue(LIST);
  vi.mocked(trackNavigation).mockReset();
});

describe('People', () => {
  it('lists everyone in the order the server sends, with tag and one line each', async () => {
    show();
    const rows = await findPersonLinks();
    expect(rows.map((r) => within(r).getByTestId('person-name').textContent)).toEqual([
      'Sample Ramesh', 'Sample Priya', 'Sample Arjun', 'Sample Meena', 'Sample Typed',
    ]);
    expect(within(rows[0]).getByText('Cook')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Latest payment 3 Dec')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Owes you ₹700')).toHaveClass('text-success');
    expect(within(rows[2]).getByText('You owe ₹1,200')).toHaveClass('text-danger');
    // An old family switch with no tag reads the way the person page shows it.
    expect(within(rows[3]).getByText('Relative')).toBeInTheDocument();
    expect(within(rows[4]).getByText('Typed in by you')).toBeInTheDocument();
  });

  it('narrows by name as you type, and says when no one matches', async () => {
    const user = userEvent.setup();
    show();
    await findPersonLinks();
    await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'pri');
    expect(personLinks()).toHaveLength(1);
    expect(screen.getByText('Sample Priya')).toBeInTheDocument();

    await user.clear(screen.getByRole('searchbox', { name: 'Search by name' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search by name' }), 'zz');
    expect(personLinks()).toHaveLength(0);
    expect(screen.getByText("No one called 'zz'.")).toBeInTheDocument();
  });

  it('opens the person page, saying it came from People', async () => {
    const user = userEvent.setup();
    show();
    await user.click((await findPersonLinks())[1]);
    expect(screen.getByTestId('where').textContent).toBe('/app/people/vpa%3Asample.friend|{"from":"people"}');
  });

  it('invites an import when there is no one yet, without a search box', async () => {
    all.mockResolvedValue([]);
    show();
    expect(await screen.findByText('People Fynora finds in your payments show up here after you import a statement.')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('says it could not load, and tries again', async () => {
    const user = userEvent.setup();
    all.mockRejectedValueOnce(new Error('down'));
    show();
    expect(await screen.findByText("We couldn't load your people.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(personLinks()).toHaveLength(5));
    expect(all).toHaveBeenCalledTimes(2);
  });

  it('linksToEvents: trips and other events are reached from People (people spec Part 16)', async () => {
    show();
    expect(await screen.findByRole('link', { name: /events/i })).toHaveAttribute('href', '/app/events');
  });
});
