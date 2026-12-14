import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, type TripEvent } from '../api/endpoints';
import EventPage from './Event';

// Every name and amount here is invented.
vi.mock('../api/endpoints', () => ({
  eventsApi: { get: vi.fn(), edit: vi.fn(), remove: vi.fn(), removeBill: vi.fn(), addBills: vi.fn(), deleteOtherBill: vi.fn() },
  transactionsApi: { search: vi.fn() },
}));
// The Split screen has its own tests; here only what it is opened with matters.
vi.mock('../components/people/SplitBillModal', () => ({
  SplitBillModal: ({ transaction }: { transaction: { id: string; amount: number } }) => (
    <div role="dialog" aria-label="Split this bill">{`${transaction.id} ${transaction.amount}`}</div>
  ),
}));
vi.mock('../components/people/EventBillPicker', () => ({
  EventBillPicker: ({ event }: { event: { name: string } }) => <div role="dialog" aria-label="Add payments">{event.name}</div>,
}));
const refreshed = vi.fn();
vi.mock('../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));
// The form has its own tests; here only what it is opened with, and what it hands back.
let savedTrip: TripEvent | null = null;
vi.mock('../components/people/FriendBillForm', () => ({
  FriendBillForm: ({ bill, onSaved, onClose }: { bill?: { id: string }; onSaved: (t: TripEvent) => void; onClose: () => void }) => (
    <div role="dialog" aria-label="Someone else paid">
      <p>{bill ? `editing ${bill.id}` : 'new'}</p>
      <button type="button" onClick={() => savedTrip && onSaved(savedTrip)}>Fake save</button>
      <button type="button" onClick={onClose}>Fake close</button>
    </div>
  ),
}));
// The settle panel has its own tests; here only whom and which trip it is opened with.
vi.mock('../components/people/TripSettle', () => ({
  TripSettle: ({ person, trip, onClose }: { person: { name: string; owedToYou: number }; trip: { name: string; billIds: Set<string>; otherBillIds: Set<string> }; onClose: () => void }) => (
    <div role="dialog" aria-label={`Settle with ${person.name}`}>
      <p>{`${trip.name}: ${[...trip.billIds].join(',')} / ${[...trip.otherBillIds].join(',') || 'none'}`}</p>
      <p>{`trip owes ${person.owedToYou}`}</p>
      <button type="button" onClick={onClose}>Fake close</button>
    </div>
  ),
}));
const get = vi.mocked(eventsApi.get);
const deleteOtherBill = vi.mocked(eventsApi.deleteOtherBill);
const edit = vi.mocked(eventsApi.edit);
const remove = vi.mocked(eventsApi.remove);
const removeBill = vi.mocked(eventsApi.removeBill);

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

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app/events/goa']}>
        <Routes>
          <Route path="/app/events/:eventId" element={<EventPage />} />
          <Route path="/app/events" element={<Where />} />
          <Route path="/app/people/:personKey" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

const figure = (label: string) => screen.getByTestId(`figure-${label}`).textContent;

beforeEach(() => {
  get.mockReset().mockResolvedValue(GOA);
  edit.mockReset().mockResolvedValue(GOA);
  remove.mockReset().mockResolvedValue(undefined);
  removeBill.mockReset().mockResolvedValue(GOA);
  deleteOtherBill.mockReset().mockResolvedValue(GOA);
  savedTrip = null;
  refreshed.mockReset();
});

const DINNER = {
  id: 'ob-1', date: '2026-12-05', note: 'Sample dinner', payerKey: 'vpa:sample.priya', payerName: 'Sample Priya',
  total: 3000, yourPart: 1000, youOwe: 1000, categoryId: null, category: null, mode: 'EQUAL' as const, payerParts: null,
  parts: [{ personKey: null, name: 'You', amount: 1000, parts: null }], editable: true,
};

describe('Event page', () => {
  it('showsTheFigures: the four figures, and You owe and Net only once the user owes', async () => {
    show();
    await screen.findByRole('heading', { name: 'Sample Goa trip' });
    expect(screen.getByText('3 Dec – 7 Dec 2026 · 2 payments · Active')).toBeInTheDocument();
    expect(figure('Trip total')).toBe('Trip total₹4,200');
    expect(figure('You paid')).toBe('You paid₹4,200');
    expect(figure('Your share')).toBe('Your share₹2,600');
    expect(figure('Owed to you')).toBe('Owed to you₹1,600');
    expect(screen.queryByTestId('figure-You owe')).toBeNull();
  });

  it('showsYouOweAndNetWhenOwing', async () => {
    get.mockResolvedValue({ ...GOA, figures: { ...GOA.figures, youOwe: 250, net: 1350 } });
    show();
    await screen.findByRole('heading', { name: 'Sample Goa trip' });
    expect(figure('You owe')).toBe('You owe₹250');
    expect(figure('Net')).toBe('Net₹1,350');
  });

  it('officeShownApart', async () => {
    get.mockResolvedValue({ ...GOA, figures: { ...GOA.figures, office: { total: 2400, received: 0, waiting: 2400 } } });
    show();
    const office = await screen.findByRole('region', { name: 'Office will pay back' });
    expect(within(office).getByText('₹2,400')).toBeInTheDocument();
    expect(within(office).getByText('received ₹0 · waiting ₹2,400')).toBeInTheDocument();
  });

  it('noOfficeBlockWithoutOfficeBills', async () => {
    show();
    await screen.findByRole('heading', { name: 'Sample Goa trip' });
    expect(screen.queryByRole('region', { name: 'Office will pay back' })).toBeNull();
  });

  it('peopleOpenTheirPage, family tagged as on the People list', async () => {
    show();
    const rahul = await screen.findByRole('link', { name: /Sample Rahul/ });
    expect(rahul).toHaveAttribute('href', '/app/people/vpa%3Asample.rahul');
    expect(within(rahul).getByText('owes you ₹600')).toBeInTheDocument();
    const meena = screen.getByRole('link', { name: /Sample Meena/ });
    expect(within(meena).getByText('Family')).toBeInTheDocument();
    expect(within(meena).getByText('settled')).toBeInTheDocument();
  });

  it('notCountedBillIsGreyed: shown, but in no figure the app works out', async () => {
    show();
    const row = await screen.findByTestId('bill-moved');
    expect(within(row).getByText('Not counted')).toBeInTheDocument();
    expect(within(row).getByText('₹1,100')).toHaveClass('line-through');
    expect(figure('Trip total')).toBe('Trip total₹4,200');
  });

  it('lentBillSaysLent: a row adding nothing to Your share says why', async () => {
    get.mockResolvedValue({ ...GOA, bills: [{ txnId: 'cash', date: '2026-12-05', title: 'Sample Rahul', amount: 2000,
      yourShare: 0, split: false, reimbursable: false, counted: true, paymentAmount: 2000, lent: true }, ...GOA.bills] });
    show();
    expect(await screen.findByTestId('bill-cash')).toHaveTextContent('5 Dec · Lent');
    expect(screen.getByTestId('bill-hotel')).not.toHaveTextContent('Lent');
  });

  it('billOpensTheSplitScreen with the payment’s own amount', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: /Sample Beach Shack/ }));
    expect(screen.getByRole('dialog', { name: 'Split this bill' })).toHaveTextContent('hotel 4000');
  });

  it('removeABill', async () => {
    show();
    const row = await screen.findByTestId('bill-hotel');
    await userEvent.click(within(row).getByRole('button', { name: 'Remove from event' }));
    expect(removeBill).toHaveBeenCalledWith('goa', 'hotel');
  });

  it('editNameAndDates', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const name = screen.getByRole('textbox', { name: 'Event name' });
    await userEvent.clear(name);
    await userEvent.type(name, 'Sample Goa and Gokarna');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(edit).toHaveBeenCalledWith('goa', { name: 'Sample Goa and Gokarna', startDate: '2026-12-03', endDate: '2026-12-07' });
  });

  it('markFinishedAndActive', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Mark finished' }));
    expect(edit).toHaveBeenCalledWith('goa', { name: 'Sample Goa trip', startDate: '2026-12-03', endDate: '2026-12-07', status: 'FINISHED' });
  });

  it('archive', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    expect(edit).toHaveBeenCalledWith('goa', expect.objectContaining({ status: 'ARCHIVED' }));
  });

  it('deleteAsksFirst, and says payments and splits stay', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Delete Sample Goa trip? Its payments and splits stay as they are.');
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Delete' }));
    expect(remove).toHaveBeenCalledWith('goa');
    expect(await screen.findByTestId('where')).toHaveTextContent('/app/events');
  });

  it('deleteDoesNotRefetchTheDeletedEvent', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await screen.findByTestId('where');
    await new Promise((r) => setTimeout(r, 50));
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('keepsFiguresWhenARefetchFails', async () => {
    show();
    await screen.findByRole('heading', { name: 'Sample Goa trip' });
    get.mockRejectedValue(new Error('offline'));
    await userEvent.click(screen.getByRole('button', { name: 'Mark finished' }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(figure('Trip total')).toBe('Trip total₹4,200');
    expect(screen.queryByText(/Couldn.t load/)).toBeNull();
  });

  it('unknownEventSaysSo', async () => {
    get.mockRejectedValue({ response: { status: 404, data: { errorCode: 'TXN_002' } } });
    show();
    expect(await screen.findByText("This event isn't there any more.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/app/events');
  });

  it('addPaymentsOpensThePicker', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Add payments' }));
    expect(screen.getByRole('dialog', { name: 'Add payments' })).toHaveTextContent('Sample Goa trip');
  });

  it('someoneElsePaidOpensTheForm', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Someone else paid' }));
    expect(within(screen.getByRole('dialog', { name: 'Someone else paid' })).getByText('new')).toBeInTheDocument();
  });

  it('undoDeletes: a bill just added can be taken back', async () => {
    show();
    savedTrip = { ...GOA, otherBills: [DINNER] };
    await userEvent.click(await screen.findByRole('button', { name: 'Someone else paid' }));
    await userEvent.click(screen.getByRole('button', { name: 'Fake save' }));
    expect(screen.queryByRole('dialog', { name: 'Someone else paid' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Added Sample dinner.');
    await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' }));
    expect(deleteOtherBill).toHaveBeenCalledWith('goa', 'ob-1');
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    // Balances and Reports move with it, not only this page.
    expect(refreshed).toHaveBeenCalled();
  });

  it('editSaveShowsNoUndo', async () => {
    get.mockResolvedValue({ ...GOA, otherBills: [DINNER] });
    show();
    savedTrip = { ...GOA, otherBills: [DINNER] };
    await userEvent.click(await screen.findByRole('button', { name: /Sample dinner/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Fake save' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('friendBillRowOpensForm, and the header counts it as a payment, as the Events list does', async () => {
    get.mockResolvedValue({ ...GOA, otherBills: [DINNER] });
    show();
    await screen.findByRole('heading', { name: 'Sample Goa trip' });
    expect(screen.getByText('3 Dec – 7 Dec 2026 · 3 payments · Active')).toBeInTheDocument();
    const row = screen.getByTestId('other-bill-ob-1');
    expect(row).toHaveTextContent('Sample dinner');
    expect(row).toHaveTextContent('5 Dec · Paid by Sample Priya · your part ₹1,000');
    expect(row).toHaveTextContent('₹3,000');
    await userEvent.click(within(row).getByRole('button'));
    expect(within(screen.getByRole('dialog', { name: 'Someone else paid' })).getByText('editing ob-1')).toBeInTheDocument();
  });

  it('friendBillLeftOutSaysSo: a bill the user was not on has no part of theirs', async () => {
    get.mockResolvedValue({ ...GOA, otherBills: [{ ...DINNER, yourPart: 0, youOwe: 0, parts: [] }] });
    show();
    expect(await screen.findByTestId('other-bill-ob-1')).toHaveTextContent('Paid by Sample Priya · not your part');
  });

  it('deleteRefusedSaysWhy', async () => {
    const message = 'This event has bills friends paid. Remove those first, or archive it.';
    remove.mockRejectedValue(Object.assign(new Error(message), { response: { status: 409, data: { errorCode: 'TXN_035', message } } }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('payingBackIsGreyed: a repayment says so instead of Not counted', async () => {
    get.mockResolvedValue({ ...GOA, bills: [{ ...GOA.bills[1], txnId: 'back', title: 'Sample Priya', payingBack: true }] });
    show();
    const row = await screen.findByTestId('bill-back');
    expect(row).toHaveTextContent('Paying back');
    expect(row).not.toHaveTextContent('Not counted');
  });

  it('personRowShowsBothSides: owes you and you owe, as R3 sets out', async () => {
    get.mockResolvedValue({ ...GOA, people: [{ ...GOA.people[0], owedToYou: 600, youOwe: 1000 }] });
    show();
    expect(await screen.findByText('owes you ₹600 · you owe ₹1,000')).toBeInTheDocument();
  });
});

describe('EventPage: settle from the trip (Part 16 PR 4)', () => {
  it('a person with something open has Settle, opening the panel for this trip', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Settle with Sample Rahul' }));
    const panel = screen.getByRole('dialog', { name: 'Settle with Sample Rahul' });
    expect(within(panel).getByText('Sample Goa trip: hotel,moved / none')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Fake close' }));
    expect(screen.queryByRole('dialog', { name: 'Settle with Sample Rahul' })).not.toBeInTheDocument();
  });

  it('a settled person has none, and the row still opens their page', async () => {
    show();
    await screen.findByRole('button', { name: 'Settle with Sample Rahul' });
    expect(screen.queryByRole('button', { name: 'Settle with Sample Meena' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: /Sample Meena/ }));
    expect(screen.getByTestId('where').textContent).toBe('/app/people/vpa%3Asample.meena');
  });

  it('follows the trip once it is read again (after a settle)', async () => {
    const client = show();
    await userEvent.click(await screen.findByRole('button', { name: 'Settle with Sample Rahul' }));
    expect(screen.getByText('trip owes 600')).toBeInTheDocument();
    get.mockResolvedValue({ ...GOA, people: [{ ...GOA.people[0], paid: 1000, owedToYou: 0 }, GOA.people[1]] });
    await client.invalidateQueries({ queryKey: ['people', 'events'] });
    expect(await screen.findByText('trip owes 0')).toBeInTheDocument();
  });
});
