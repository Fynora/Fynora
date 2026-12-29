import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { eventsApi, peopleApi, type OtherBill, type TripEvent } from '../../api/endpoints';
import { FriendBillForm } from './FriendBillForm';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  eventsApi: { addOtherBill: vi.fn(), updateOtherBill: vi.fn(), deleteOtherBill: vi.fn() },
  peopleApi: { splitCandidates: vi.fn(), whose: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));
// The combobox has its own tests; here a plain list stands in for it.
vi.mock('../CategoryCombobox', () => ({
  CategoryCombobox: ({ value, onChange, onSelect, onBoxOpen }: {
    value: string; onChange: (name: string) => void; onSelect?: (c: { id: string; name: string }) => void;
    onBoxOpen?: (open: boolean) => void;
  }) => (
    <><button type="button" onClick={() => onBoxOpen?.(true)}>New category</button>
    <select aria-label="Category" value={value} onChange={(e) => {
      onChange(e.target.value);
      onSelect?.({ id: `id-${e.target.value}`, name: e.target.value });
    }}>
      <option value="">None</option>
      <option value="Dining">Dining</option>
    </select></>
  ),
}));

const addOtherBill = vi.mocked(eventsApi.addOtherBill);
const updateOtherBill = vi.mocked(eventsApi.updateOtherBill);
const deleteOtherBill = vi.mocked(eventsApi.deleteOtherBill);
const splitCandidates = vi.mocked(peopleApi.splitCandidates);

const trip = { id: 'e-1', otherBills: [] } as unknown as TripEvent;
const refused = (message: string) => Object.assign(new Error(message), { response: { status: 409, data: { message } } });

function show(bill?: OtherBill) {
  const handlers = { onClose: vi.fn(), onSaved: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <FriendBillForm eventId="e-1" bill={bill} {...handlers} />
    </QueryClientProvider>,
  );
  return handlers;
}

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const row = (label: string) => screen.getByRole('group', { name: label });

async function pickPayer(label: string) {
  await press('Who paid?');
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(label) }));
}
async function addSomeone(label: string) {
  await press('+ Add someone');
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(label) }));
}
async function fill(note: string, total: string, date = '2026-12-05') {
  await userEvent.type(screen.getByLabelText('What for'), note);
  await userEvent.type(screen.getByLabelText('Total'), total);
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: date } });
}

const saved = (over: Partial<OtherBill> = {}): OtherBill => ({
  id: 'ob-1', date: '2026-12-05', note: 'Sample dinner', payerKey: 'vpa:priya.sample', payerName: 'Sample Priya',
  total: 4000, yourPart: 2000, youOwe: 2000, categoryId: 'id-Dining', category: 'Dining', mode: 'PARTS', payerParts: 1,
  parts: [
    { personKey: null, name: 'You', amount: 2000, parts: 2 },
    { personKey: 'vpa:rahul.sample', name: 'Sample Rahul', amount: 1000, parts: 1 },
  ],
  editable: true, ...over,
});

beforeEach(() => {
  refreshed.mockReset();
  addOtherBill.mockReset().mockResolvedValue(trip);
  updateOtherBill.mockReset().mockResolvedValue(trip);
  deleteOtherBill.mockReset().mockResolvedValue(trip);
  splitCandidates.mockReset().mockResolvedValue([
    { personKey: 'vpa:priya.sample', label: 'Sample Priya', latest: null, typed: false },
    { personKey: 'vpa:rahul.sample', label: 'Sample Rahul', latest: null, typed: false },
  ]);
});

describe('FriendBillForm', () => {
  it('savesEqualSplit', async () => {
    const { onSaved } = show();
    await pickPayer('Sample Priya');
    await fill('Sample dinner', '1000');
    await addSomeone('Sample Rahul');
    // The payer keeps the leftover paisa, as the server divides it.
    expect(within(row('You')).getByText('₹333.33')).toBeInTheDocument();
    expect(within(row('Sample Rahul')).getByText('₹333.33')).toBeInTheDocument();
    expect(within(row('Sample Priya (paid)')).getByText('₹333.34')).toBeInTheDocument();
    await press('Save');
    expect(addOtherBill).toHaveBeenCalledWith('e-1', {
      payerKey: 'vpa:priya.sample', date: '2026-12-05', total: 1000, note: 'Sample dinner', mode: 'EQUAL',
      includeMe: true, parts: [{ personKey: 'vpa:rahul.sample' }],
    });
    expect(refreshed).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('leaveMeOut', async () => {
    show();
    await pickPayer('Sample Priya');
    await fill('Sample tickets', '600');
    await userEvent.click(screen.getByRole('checkbox', { name: 'I was on this bill' }));
    // Nobody but the payer is on it: nothing to save yet.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await addSomeone('Sample Rahul');
    expect(within(row('Sample Rahul')).getByText('₹300')).toBeInTheDocument();
    await press('Save');
    expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({
      includeMe: false, parts: [{ personKey: 'vpa:rahul.sample' }],
    }));
  });

  it('byAmountLeavesThePayerTheRest', async () => {
    show();
    await pickPayer('Sample Priya');
    await fill('Sample hotel', '5000');
    await userEvent.click(screen.getByRole('tab', { name: 'By amount' }));
    await userEvent.clear(screen.getByLabelText('Amount for You'));
    await userEvent.type(screen.getByLabelText('Amount for You'), '1,200');
    expect(within(row('Sample Priya (paid)')).getByText('₹3,800')).toBeInTheDocument();
    await press('Save');
    expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({ mode: 'AMOUNT', myAmount: 1200, parts: [] }));
  });

  it('overTheTotalCannotSave', async () => {
    show();
    await pickPayer('Sample Priya');
    await fill('Sample hotel', '500');
    await userEvent.click(screen.getByRole('tab', { name: 'By amount' }));
    await userEvent.clear(screen.getByLabelText('Amount for You'));
    await userEvent.type(screen.getByLabelText('Amount for You'), '600');
    expect(screen.getByText('₹100 over')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('someoneNewPays', async () => {
    show();
    splitCandidates.mockResolvedValue([]);
    await press('Who paid?');
    await press('Someone new');
    await userEvent.type(screen.getByLabelText('Their name'), 'Sample Meera');
    // The picker's own Save, while the form's Save is also on screen.
    const picker = screen.getByLabelText('Their name').closest('form') as HTMLElement;
    await userEvent.click(within(picker).getByRole('button', { name: 'Save' }));
    await screen.findByRole('group', { name: 'Sample Meera (paid)' });
    await fill('Sample cab', '300');
    await press('Save');
    expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({ payerNewName: 'Sample Meera' }));
  });

  it('paidRefusalShown', async () => {
    updateOtherBill.mockRejectedValue(refused("You've already paid Sample Priya ₹500.00 of this, so it can't be changed or deleted."));
    const { onSaved } = show(saved());
    await press('Save');
    expect(await screen.findByRole('alert')).toHaveTextContent("You've already paid Sample Priya ₹500.00 of this");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('paidBillSaysWhyItIsLocked', () => {
    show(saved({ editable: false }));
    expect(screen.getByText(/paid Sample Priya for this, so it can't be changed or deleted/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    // The category can't be changed either: shown as text, with no picker to open.
    expect(screen.queryByLabelText('Category')).not.toBeInTheDocument();
    expect(screen.getByText('Dining')).toBeInTheDocument();
  });

  it('editOpensWithSavedParts', async () => {
    const { onSaved } = show(saved());
    expect(screen.getByLabelText('What for')).toHaveValue('Sample dinner');
    expect(screen.getByLabelText('Total')).toHaveValue('4000');
    expect(screen.getByRole('tab', { name: 'By parts' })).toHaveAttribute('aria-selected', 'true');
    expect(within(row('You')).getByText('₹2,000')).toBeInTheDocument();
    expect(within(row('Sample Rahul')).getByText('₹1,000')).toBeInTheDocument();
    expect(within(row('Sample Priya (paid)')).getByText('₹1,000')).toBeInTheDocument();
    await press('Save');
    expect(updateOtherBill).toHaveBeenCalledWith('e-1', 'ob-1', {
      payerKey: 'vpa:priya.sample', date: '2026-12-05', total: 4000, note: 'Sample dinner', categoryId: 'id-Dining',
      mode: 'PARTS', includeMe: true, payerParts: 1, myParts: 2, parts: [{ personKey: 'vpa:rahul.sample', parts: 1 }],
    });
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('deleteAsksFirst', async () => {
    const { onSaved } = show(saved());
    await press('Delete');
    expect(deleteOtherBill).not.toHaveBeenCalled();
    await press('Yes, delete it');
    expect(deleteOtherBill).toHaveBeenCalledWith('e-1', 'ob-1');
    expect(onSaved).toHaveBeenCalledWith(trip);
  });

  it('waits for a new category to be saved', async () => {
    show();
    await pickPayer('Sample Priya');
    await fill('Sample dinner', '900');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await press('New category');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText('Save or cancel the category first.')).toBeInTheDocument();
  });

  it('categoryIsSent', async () => {
    show();
    await pickPayer('Sample Priya');
    await fill('Sample dinner', '900');
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'Dining');
    await press('Save');
    expect(addOtherBill).toHaveBeenCalledWith('e-1', expect.objectContaining({ categoryId: 'id-Dining' }));
  });
});
