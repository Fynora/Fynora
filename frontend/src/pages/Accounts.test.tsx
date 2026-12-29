import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';
import { accountsApi, banksApi, dashboardApi, entitlementsApi, statementImportsApi } from '../api/endpoints';
import { aBank, aCard, anAccount, aSummary, notKnown } from '../test/accountData';
import { mockMatchMedia } from '../test/mockMatchMedia';
import Accounts from './Accounts';
import { ROOM_FOR_BARS } from './accounts/NetWorthPanel';
import { WIDE } from './statementHistory/useStatementPage';

vi.mock('../api/endpoints', () => ({
  accountsApi: { list: vi.fn(), update: vi.fn(), create: vi.fn(), coverage: vi.fn() }, banksApi: { list: vi.fn() }, dashboardApi: { summary: vi.fn() },
  entitlementsApi: { mine: vi.fn() }, statementImportsApi: { listGroupedByAccount: vi.fn() },
}));

let restore = () => {};
let client: QueryClient;
function open(path = '/app/accounts', wide = true) {
  restore();
  restore = mockMatchMedia({ [WIDE]: wide, [ROOM_FOR_BARS]: wide });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const At = () => <output>{useLocation().pathname + useLocation().search}</output>;
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Accounts /><At /></MemoryRouter></QueryClientProvider>);
}
const salary = anAccount('a1', 'Salary', { balance: 6000 });
const card = aCard('c1', 'Sample card', { balance: 1000 });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(accountsApi.list).mockResolvedValue([salary, card, anAccount('i1', 'Fund', { accountType: 'INVESTMENT' })]);
  vi.mocked(banksApi.list).mockResolvedValue([aBank('SAMPLE', 'Sample Bank')]);
  vi.mocked(dashboardApi.summary).mockResolvedValue(aSummary({ netWorth: 4321, currentBalance: 6000, totalAssets: 7000, totalLiabilities: 1000 }) as never);
  vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'PLUS', planName: 'Plus', features: {} });
  vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([]);
});
afterEach(() => { restore(); restore = () => {}; localStorage.clear(); });

describe('Accounts', () => {
  it('shows the net worth and the accounts, and counts the investments', async () => {
    const { container } = open();
    expect(await screen.findByText('₹4,321')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Accounts' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Credit cards' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Investments, 1 holding' })).toBeInTheDocument();
    expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
  });

  it('opens the account pressed, in the list and in a bar alike', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Sample card, ₹1,000' }));
    expect(screen.getByRole('status')).toHaveTextContent('/app/accounts?account=c1');
    expect(within(screen.getByRole('region', { name: 'Credit cards' })).getByRole('button')).toHaveAttribute('aria-current', 'true');
  });

  it('marks nothing as open on a small screen until one is chosen', async () => {
    open('/app/accounts', false);
    await screen.findByText('₹4,321');
    expect(document.querySelector('[aria-current], [aria-pressed="true"]')).toBeNull();
  });

  it('ignores an address that names an account it does not have', async () => {
    open('/app/accounts?account=nobody');
    await screen.findByText('₹4,321');
    expect(screen.queryByText('This account is no longer here.')).toBeNull();
  });

  it('says when the open account has gone', async () => {
    open('/app/accounts?account=c1');
    await screen.findByText('₹4,321');
    vi.mocked(accountsApi.list).mockResolvedValue([salary]);
    void client.invalidateQueries({ queryKey: ['accounts'] });
    expect(await screen.findByText('This account is no longer here.')).toBeInTheDocument();
  });
});

describe('the details of an account', () => {
  it('are beside the list on a wide screen, and follow the account chosen', async () => {
    open();
    const beside = await screen.findByRole('region', { name: 'Account details' });
    expect(within(beside).getByRole('heading', { level: 2, name: 'Salary' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sample card, ₹1,000' }));
    expect(within(beside).getByRole('heading', { level: 2, name: 'Sample card' })).toBeInTheDocument();
    expect(within(beside).getByText('₹1,000.00')).toHaveTextContent('₹1,000.00 owed');
  });

  it('open over a small screen, close with Escape and give focus back to the row', async () => {
    open('/app/accounts', false);
    const row = within(await screen.findByRole('region', { name: 'Credit cards' })).getByRole('button');
    expect(screen.queryByRole('dialog')).toBeNull();
    row.focus();
    fireEvent.click(row);
    expect(within(screen.getByRole('dialog', { name: 'Account details' })).getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(row).toHaveFocus();
  });

  it('enter a balance that is not known, and read everything again', async () => {
    const unknown = anAccount('a1', 'Old', notKnown);
    vi.mocked(accountsApi.list).mockResolvedValue([unknown]);
    vi.mocked(accountsApi.update).mockResolvedValue(unknown);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Enter the balance' }));
    fireEvent.change(screen.getByLabelText('Balance'), { target: { value: '750' } });
    const before = vi.mocked(dashboardApi.summary).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(accountsApi.update).toHaveBeenCalledExactlyOnceWith('a1', expect.objectContaining({ balance: 750 }));
    await waitFor(() => expect(vi.mocked(dashboardApi.summary).mock.calls.length).toBeGreaterThan(before));
  });

  it('edit the name without answering "Which bank is this?"', async () => {
    const travel = anAccount('a1', 'Travel', { bank: aBank('OTHER', null), statementsCount: 1 });
    vi.mocked(accountsApi.list).mockResolvedValue([travel]);
    vi.mocked(accountsApi.update).mockResolvedValue(travel);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByRole('textbox', { name: /name/i }), { target: { value: 'Trips' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('note', { name: 'Which bank is Travel from?' })).toBeInTheDocument();
  });
});

describe('adding an account', () => {
  const added = anAccount('n1', 'New savings', { balance: 70 });
  it.each([true, false])('opens the one just added (wide: %s)', async (wide) => {
    vi.mocked(accountsApi.create).mockResolvedValue(added);
    open('/app/accounts', wide);
    const button = await screen.findByRole('button', { name: 'Add account' });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: /^Add it by hand/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Wallet' }));
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'New savings' } });
    vi.mocked(accountsApi.list).mockResolvedValue([salary, card, added]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add account' }));
    const details = await screen.findByRole(wide ? 'region' : 'dialog', { name: 'Account details' });
    await waitFor(() => expect(within(details).getByRole('heading', { level: 2, name: 'New savings' })).toBeInTheDocument());
    expect(screen.queryByText('This account is no longer here.')).toBeNull();
    if (!wide) {
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(button).toHaveFocus());
    }
  });
  it('leads to the import', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Import a statement/ }));
    expect(screen.getByText('/app/import')).toBeInTheDocument();
  });
});

describe('with no accounts', () => {
  it('can start by hand', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Add an account by hand' }));
    expect(screen.getByRole('dialog', { name: 'Add an account by hand' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add account', hidden: false })).toBe(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add account' }));
  });
  it('starts with a statement', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    open();
    expect(await screen.findByRole('heading', { name: 'Add your first account from a statement' })).toBeInTheDocument();
    expect(screen.queryByText('Net worth')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Import a statement' }));
    expect(screen.getByRole('status')).toHaveTextContent('/app/import');
  });
  it('does not say so before the answer', () => {
    vi.mocked(accountsApi.list).mockReturnValue(new Promise(() => {}));
    open();
    expect(screen.queryByText(/first account/)).toBeNull();
  });
});

describe('when something fails', () => {
  it('a list that does not load offers another try, never the first-time screen', async () => {
    vi.mocked(accountsApi.list).mockRejectedValueOnce(new Error('offline'));
    open();
    expect(await screen.findByText("We couldn't load your accounts.")).toBeInTheDocument();
    expect(screen.queryByText(/first account/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Credit cards' })).toBeInTheDocument();
  });
  it('a total that does not load leaves the list working', async () => {
    vi.mocked(dashboardApi.summary).mockRejectedValue(new Error('offline'));
    open();
    expect(await screen.findByText("We couldn't load your net worth.")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Credit cards' })).getByRole('button'));
    expect(screen.getByRole('status')).toHaveTextContent('?account=c1');
  });
});

describe('"Which bank is this?"', () => {
  const travel = anAccount('a1', 'Travel', { ...notKnown, bank: aBank('OTHER', null), statementsCount: 1 });
  beforeEach(() => { vi.mocked(accountsApi.list).mockResolvedValue([travel]); });

  it('saves the bank, stops asking and reads the accounts again', async () => {
    vi.mocked(accountsApi.update).mockResolvedValue(travel);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose bank for Travel' }));
    const dialog = screen.getByRole('dialog', { name: 'Which bank is this?' });
    const before = vi.mocked(accountsApi.list).mock.calls.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('note')).toBeNull();
    await waitFor(() => expect(vi.mocked(accountsApi.list).mock.calls.length).toBeGreaterThan(before));
  });
  it('is still asked after the window is closed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose bank for Travel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('note')).toBeInTheDocument();
  });
});
