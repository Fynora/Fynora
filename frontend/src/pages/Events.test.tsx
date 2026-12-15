import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type EventListItem, type TripEvent } from '../api/endpoints';
import Events from './Events';
import { trackNavigation } from '../lib/trackNavigation';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({ eventsApi: { list: vi.fn(), create: vi.fn() } }));
const list = vi.mocked(eventsApi.list);
const create = vi.mocked(eventsApi.create);
vi.mock('../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

const item = (over: Partial<EventListItem>): EventListItem => ({
  id: 'e', name: 'E', startDate: null, endDate: null, status: 'ACTIVE', billCount: 0, total: 0, ...over,
});

const LIST: EventListItem[] = [
  item({ id: 'old', name: 'Sample Pune weekend', status: 'FINISHED', billCount: 2, total: 1800 }),
  item({ id: 'goa', name: 'Sample Goa trip', startDate: '2026-12-03', endDate: '2026-12-07', billCount: 4, total: 12400 }),
  item({ id: 'gone', name: 'Sample Diwali', status: 'ARCHIVED', billCount: 1, total: 500 }),
];

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/events']}>
        <Routes>
          <Route path="/app/events" element={<Events />} />
          <Route path="/app/events/:eventId" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  list.mockReset().mockResolvedValue(LIST);
  create.mockReset();
});

describe('Events', () => {
  it('listsActiveThenFinished: archived hidden until asked for', async () => {
    show();
    const rows = await screen.findAllByTestId('event-row');
    expect(rows.map((r) => within(r).getByTestId('event-name').textContent)).toEqual(['Sample Goa trip', 'Sample Pune weekend']);
    expect(within(rows[0]).getByText('3 Dec – 7 Dec 2026')).toBeInTheDocument();
    expect(within(rows[0]).getByText('4 payments · ₹12,400')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Finished')).toBeInTheDocument();
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/app/events/goa');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(screen.getAllByTestId('event-name').map((n) => n.textContent)).toEqual(['Sample Goa trip', 'Sample Pune weekend', 'Sample Diwali']);
  });

  it('newEventOpensItsPage', async () => {
    create.mockResolvedValue({ id: 'new-1' } as TripEvent);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'New event' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Event name' }), 'Sample Goa trip');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(create).toHaveBeenCalledWith({ name: 'Sample Goa trip', startDate: null, endDate: null });
    expect(await screen.findByTestId('where')).toHaveTextContent('/app/events/new-1');
  });

  it('blankNameCannotSave', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'New event' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Event name' }), '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Event name' })).toHaveAttribute('maxLength', '60');
  });

  it('endBeforeStartCannotSave', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'New event' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Event name' }), 'Sample Goa trip');
    await userEvent.type(screen.getByLabelText('Starts'), '2026-12-07');
    await userEvent.type(screen.getByLabelText('Ends'), '2026-12-03');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Choose an end date on or after the start date.')).toBeInTheDocument();
  });

  it('emptyStateSaysWhatEventsAreFor', async () => {
    list.mockResolvedValue([]);
    show();
    expect(await screen.findByText("Group a trip's payments to see what it cost and who owes you.")).toBeInTheDocument();
  });

  it('allArchivedSaysSo: the list is not a blank card', async () => {
    list.mockResolvedValue([item({ id: 'old', name: 'Sample Diwali', status: 'ARCHIVED' })]);
    show();
    expect(await screen.findByText('All your events are archived.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Show archived' }));
    expect(await screen.findByText('Sample Diwali')).toBeInTheDocument();
    expect(screen.queryByText('All your events are archived.')).not.toBeInTheDocument();
  });

  it('backToPeopleIsTracked', async () => {
    show();
    await userEvent.click(await screen.findByRole('link', { name: 'People' }));
    expect(trackNavigation).toHaveBeenCalledWith('people', 'contextual');
  });

  it('failureWithoutDataShowsTryAgain', async () => {
    list.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(LIST);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByTestId('event-row')).toHaveLength(2);
  });
});
