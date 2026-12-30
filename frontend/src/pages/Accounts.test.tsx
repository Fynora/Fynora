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
  accountsApi: { list: vi.fn(), update: vi.fn(), create: vi.fn(), remove: vi.fn(), coverage: vi.fn() }, billingApi: { offers: vi.fn(() => Promise.resolve([])) }, banksApi: { list: vi.fn() }, dashboardApi: { summary: vi.fn() },
  entitlementsApi: { mine: vi.fn() }, statementImportsApi: { listGroupedByAccount: vi.fn() },
}));

let restore = () => {};
let client: QueryClient;
function open(path = '/app/accounts', wide = true) {
  restore();
  restore = mockMatchMedia({ [WIDE]: wide, [ROOM_FOR_BARS]: wide });
  // As in the app (AccountQueryProvider): an answer is kept for 30 seconds.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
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

describe('deleting an account', () => {
  it.each([true, false])('opens the next one, says so, and reads everything again (wide: %s)', async (wide) => {
    vi.mocked(accountsApi.remove).mockResolvedValue({} as never);
    open('/app/accounts?account=a1', wide);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    const ask = screen.getByRole('alertdialog', { name: 'Delete Salary from Fynora?' });
    expect(ask).toHaveTextContent('no longer counted in your net worth here');
    vi.mocked(accountsApi.list).mockResolvedValue([card]);
    vi.mocked(dashboardApi.summary).mockResolvedValue(aSummary({ netWorth: -1000 }) as never);
    fireEvent.click(within(ask).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByText('Salary was deleted from Fynora.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    const details = screen.getByRole(wide ? 'region' : 'dialog', { name: 'Account details' });
    expect(within(details).getByRole('heading', { level: 2, name: 'Sample card' })).toBeInTheDocument();
    expect(await screen.findByText('-₹1,000')).toBeInTheDocument();
    expect(screen.queryByText('This account is no longer here.')).toBeNull();
    if (wide) expect(screen.getByText('Salary was deleted from Fynora.')).toHaveFocus();
    else {
      expect(details).toContainElement(document.activeElement as HTMLElement);
      // The page is behind the drawer, so that is where it has to be said.
      expect(details).toContainElement(screen.getByText('Salary was deleted from Fynora.'));
    }
  });
  it('keeps the account when it could not be deleted', async () => {
    vi.mocked(accountsApi.remove).mockRejectedValue(new Error('offline'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete account' }));
    await screen.findByText("We couldn't delete this account. Please try again.");
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Salary, ₹6,000' })).toBeInTheDocument();
  });
  it('shows the first-time screen after the last one', async () => {
    vi.mocked(accountsApi.remove).mockResolvedValue({} as never);
    vi.mocked(accountsApi.list).mockResolvedValue([salary]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete account' }));
    expect(await screen.findByRole('heading', { name: 'Add your first account from a statement' })).toBeInTheDocument();
  });
});

describe('Plus', () => {
  const plan = (planCode: string | null) => vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode, planName: null, features: {} });
  const offered = () => screen.queryByRole('region', { name: 'Bring in the rest of your accounts' });
  const settle = async () => { await screen.findByText('₹4,321'); await waitFor(() => expect(entitlementsApi.mine).toHaveBeenCalled()); await new Promise((done) => { setTimeout(done, 30); }); };

  it('is offered on Free with both places used, under the accounts and in place of adding', async () => {
    plan('FREE');
    open();
    await waitFor(() => expect(offered()).toBeInTheDocument());
    expect(screen.getByText('2 of 2 accounts on the Free plan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a third account with Plus' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'See Plus' }));
    expect(screen.getByText('/app/billing')).toBeInTheDocument();
  });
  it.each([['PLUS'], [null]])('is not offered when the plan is %s', async (code) => {
    plan(code);
    open();
    await settle();
    expect(offered()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    expect(screen.getByRole('dialog', { name: 'Add an account' })).toBeInTheDocument();
  });
  it('is not offered on Free with one account, investments aside', async () => {
    plan('FREE');
    vi.mocked(accountsApi.list).mockResolvedValue([salary, anAccount('i1', 'Fund', { accountType: 'INVESTMENT' }), anAccount('i2', 'Fund 2', { accountType: 'INVESTMENT' })]);
    open();
    await settle();
    expect(offered()).toBeNull();
  });
  it('is not offered on the first-time screen', async () => {
    plan('FREE');
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    open();
    await screen.findByRole('heading', { name: 'Add your first account from a statement' });
    expect(offered()).toBeNull();
  });
  it('says how many there are to someone who has more', async () => {
    plan('FREE');
    vi.mocked(accountsApi.list).mockResolvedValue([salary, card, anAccount('a3', 'Third')]);
    open();
    await waitFor(() => expect(offered()).toHaveTextContent('3 accounts. Free adds up to 2.'));
    expect(screen.queryByText(/of 2 accounts on the Free plan/)).toBeNull();
  });
  it("opens the same window when the server's own limit refuses", async () => {
    plan(null);
    vi.mocked(accountsApi.create).mockRejectedValue({ response: { status: 403, data: { errorCode: 'ENTITLEMENT_002', message: 'x' } } });
    open();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Add account' }));
    fireEvent.click(screen.getByRole('button', { name: /^Add it by hand/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Wallet' }));
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'Purse' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add account' }));
    expect(await screen.findByRole('dialog', { name: 'Add a third account with Plus' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Add an account by hand' })).toBeNull();
  });
});

describe('when the page is behind the server', () => {
  const lost = new Error('offline');
  const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
  const inWindow = (name: string) => fireEvent.click(within([...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')].pop()!).getByRole('button', { name }));
  const changedTo = (over: object) => vi.mocked(accountsApi.list).mockResolvedValue([{ ...salary, ...over }, card]);

  it('reads an account changed elsewhere again, although it was read a moment ago', async () => {
    vi.mocked(accountsApi.list).mockResolvedValue([{ ...salary, version: 1 }, card]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    changedTo({ version: 2, branchName: 'New Road' });
    vi.mocked(accountsApi.update).mockRejectedValueOnce({ response: { status: 409, data: { errorCode: 'ACC_004', message: 'x' } } }).mockResolvedValue(salary);
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'Pay' } });
    press('Save');
    await screen.findByText(/This account changed while the window was open/);
    press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(accountsApi.update).toHaveBeenLastCalledWith('a1', expect.objectContaining({ name: 'Pay', version: 2 }));
  });

  it('shows a correction whose answer was lost, once the window is closed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Correct the balance' }));
    vi.mocked(accountsApi.update).mockRejectedValue(lost);
    fireEvent.change(screen.getByLabelText('Balance'), { target: { value: '750' } });
    press('Save');
    await screen.findByText("We couldn't save this. Please try again.");
    changedTo({ balance: 750 });
    vi.mocked(dashboardApi.summary).mockResolvedValue(aSummary({ netWorth: -250 }) as never);
    press('Cancel');
    expect(await screen.findByRole('button', { name: 'Salary, ₹750' })).toBeInTheDocument();
    expect(await screen.findByText('-₹250')).toBeInTheDocument();
  });

  it('shows an edit whose answer was lost, once the window is closed', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit details' }));
    vi.mocked(accountsApi.update).mockRejectedValue({ response: { status: 504, data: {} } });
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'Pay' } });
    press('Save');
    await screen.findByText("We couldn't save this account. Please try again.");
    changedTo({ name: 'Pay' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByRole('button', { name: 'Pay, ₹6,000' })).toBeInTheDocument();
  });

  it('shows an account that was added although its answer was lost', async () => {
    vi.mocked(accountsApi.create).mockRejectedValue(lost);
    open();
    await screen.findByText('₹4,321');
    press('Add account');
    press(/^Add it by hand/);
    press('Wallet');
    fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'Purse' } });
    inWindow('Add account');
    await screen.findByText("We couldn't add this account. Please try again.");
    vi.mocked(accountsApi.list).mockResolvedValue([salary, card, anAccount('w1', 'Purse', { accountType: 'WALLET', balance: 5 })]);
    press('Cancel');
    expect(await screen.findByRole('button', { name: 'Purse, ₹5' })).toBeInTheDocument();
  });

  it('does not keep showing an account that was deleted although the answer was lost', async () => {
    vi.mocked(accountsApi.remove).mockRejectedValue(lost);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    inWindow('Delete account');
    await screen.findByText("We couldn't delete this account. Please try again.");
    vi.mocked(accountsApi.list).mockResolvedValue([card]);
    press('Keep it');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Salary, ₹6,000' })).toBeNull());
    expect(screen.getByText('This account is no longer here.')).toBeInTheDocument();
  });

  it('asks nothing of the server when a window is closed without a try', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete account' }));
    vi.mocked(accountsApi.list).mockClear();
    press('Keep it');
    await new Promise((done) => { setTimeout(done, 20); });
    expect(accountsApi.list).not.toHaveBeenCalled();
  });

  it('asks nothing of the server when the Plus offer is put away', async () => {
    vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} });
    open();
    await screen.findByRole('region', { name: 'Bring in the rest of your accounts' });
    press('Add account');
    vi.mocked(accountsApi.list).mockClear();
    press('Not now');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await new Promise((done) => { setTimeout(done, 20); });
    expect(accountsApi.list).not.toHaveBeenCalled();
  });

  it('lets someone add who got Plus since the page was opened, on their phone or in another tab', async () => {
    vi.mocked(entitlementsApi.mine).mockResolvedValueOnce({ planCode: 'FREE', planName: 'Free', features: {} });
    open();
    await screen.findByRole('region', { name: 'Bring in the rest of your accounts' });
    press('Add account');
    expect(await screen.findByRole('dialog', { name: 'Add an account' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Bring in the rest of your accounts' })).toBeNull();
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
