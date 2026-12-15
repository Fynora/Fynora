import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { payeeJoinsApi, type JoinPreview, type JoinsView } from '../../api/endpoints';
import PayeeJoin from './PayeeJoin';

// Every name and amount here is invented.
vi.mock('../../api/endpoints', () => ({
  payeeJoinsApi: { view: vi.fn(), candidates: vi.fn(), preview: vi.fn(), join: vi.fn(), undoPreview: vi.fn(), undo: vi.fn() },
}));
const refreshed = vi.fn();
vi.mock('../../lib/invalidateMoneyFigures', () => ({ useInvalidateMoneyFigures: () => refreshed }));

const api = vi.mocked(payeeJoinsApi);

const offered: JoinsView = { joinsOffered: true, canJoin: true, joined: [] };
const plainPreview: JoinPreview = {
  payments: 5, askWho: false, suggestedType: 'PERSON', notes: [], balancesNow: [], balanceJoined: 0,
};

function show(subject: 'person' | 'payee' = 'person', inDialog = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PayeeJoin txnId="t-ravi" subject={subject} inDialog={inDialog} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.view.mockReset().mockResolvedValue(offered);
  api.candidates.mockReset().mockResolvedValue([
    { anchorTxnId: 't-kumar', label: 'Ravi Kumar', payments: 3, latest: '2026-11-20' },
    { anchorTxnId: 't-asha', label: 'Asha Verma', payments: 1, latest: '2026-11-02' },
  ]);
  api.preview.mockReset().mockResolvedValue(plainPreview);
  api.join.mockReset().mockResolvedValue({ id: 'j1', alreadyJoined: false });
  api.undoPreview.mockReset();
  api.undo.mockReset().mockResolvedValue(undefined);
  refreshed.mockReset();
});

describe('PayeeJoin', () => {
  it('shows nothing while joining is not offered, or on an older server', async () => {
    api.view.mockResolvedValueOnce({ joinsOffered: false, canJoin: false, joined: [] });
    show();
    await waitFor(() => expect(api.view).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /same person as/i })).not.toBeInTheDocument();
  });

  it('shows nothing when the server has no such endpoint', async () => {
    api.view.mockRejectedValueOnce({ response: { status: 404 } });
    show();
    await waitFor(() => expect(api.view).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /same person as/i })).not.toBeInTheDocument();
  });

  it('joins to a person typed in by name (people spec Part 5)', async () => {
    api.candidates.mockResolvedValue([{ anchorTxnId: null, label: 'Asha', payments: 0, latest: null, mainKey: 'manual:1' }]);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    const asha = await screen.findByRole('button', { name: /Asha/ });
    expect(asha).toHaveTextContent('Typed in by you');
    await userEvent.click(asha);
    await waitFor(() => expect(api.preview).toHaveBeenCalledWith('t-ravi', { mainKey: 'manual:1' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainKey: 'manual:1' }, null));
  });

  it('finds a payee by name, shows what changes, and joins on Join', async () => {
    api.preview.mockResolvedValueOnce({
      ...plainPreview, notes: ["They'll be called Ravi."],
      balancesNow: [{ label: 'Ravi K', owedToUser: 1000 }], balanceJoined: 600,
    });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find a person or business' }), 'kumar');
    await waitFor(() => expect(api.candidates).toHaveBeenLastCalledWith('t-ravi', 'kumar'));
    await userEvent.click(await screen.findByRole('button', { name: /Ravi Kumar/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText("They'll be called Ravi.")).toBeInTheDocument();
    expect(within(dialog).getByText(/5 payments/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Together: owes you ₹600/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('radiogroup')).not.toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-kumar' }, null));
    expect(refreshed).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Joined.');
  });

  it('asks who they are when the two differ, with the main one chosen', async () => {
    api.preview.mockResolvedValueOnce({ ...plainPreview, askWho: true, suggestedType: 'BUSINESS' });
    show('payee');
    await userEvent.click(await screen.findByRole('button', { name: 'Same payee as…' }));
    await userEvent.click(await screen.findByRole('button', { name: /Asha Verma/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'Business' })).toBeChecked();

    await userEvent.click(within(dialog).getByRole('radio', { name: 'Not sure' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-asha' }, null));
  });

  it('saves nothing on Cancel', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    await userEvent.click(await screen.findByRole('button', { name: /Ravi Kumar/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(api.join).not.toHaveBeenCalled();
  });

  it("says the server's reason when it refuses, and reloads", async () => {
    api.join.mockRejectedValueOnce({ response: { data: { message: "That's the same payee." } } });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    await userEvent.click(await screen.findByRole('button', { name: /Ravi Kumar/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That's the same payee.");
    await waitFor(() => expect(api.view.mock.calls.length).toBeGreaterThan(1));
  });

  it('sends one join for a double press', async () => {
    let finish: (v: { id: string; alreadyJoined: boolean }) => void = () => {};
    api.join.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    await userEvent.click(await screen.findByRole('button', { name: /Ravi Kumar/ }));
    const join = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Join' });
    await userEvent.dblClick(join);
    finish({ id: 'j1', alreadyJoined: false });
    await waitFor(() => expect(api.join).toHaveBeenCalledTimes(1));
  });

  it('says so when there is no one to join', async () => {
    api.candidates.mockResolvedValue([]);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Same person as…' }));
    expect(await screen.findByText('No one else to join.')).toBeInTheDocument();
  });

  it('undoes a join after showing both balances', async () => {
    api.view.mockResolvedValue({ ...offered, joined: [{ id: 'j1', label: 'Ravi Kumar', payments: 3 }] });
    api.undoPreview.mockResolvedValueOnce({
      balancesAfter: [{ label: 'Ravi Kumar', owedToUser: 1000 }, { label: 'Ravi K', owedToUser: 0 }],
      balanceNow: 600, notes: ['What you settled in cash or let go while they were joined stays with Ravi K.'],
    });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Not the same person: Ravi Kumar' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Ravi Kumar: owes you ₹1,000/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Ravi K: all settled/)).toBeInTheDocument();
    expect(within(dialog).getByText(/stays with Ravi K/)).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not the same person' }));
    await waitFor(() => expect(api.undo).toHaveBeenCalledWith('j1'));
  });

  it('inside the edit window, confirms in place rather than over it', async () => {
    show('payee', true);
    await userEvent.click(await screen.findByRole('button', { name: 'Same payee as…' }));
    await userEvent.click(await screen.findByRole('button', { name: /Ravi Kumar/ }));
    expect(await screen.findByRole('group', { name: 'Same payee as Ravi Kumar?' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-kumar' }, null));
  });
});
