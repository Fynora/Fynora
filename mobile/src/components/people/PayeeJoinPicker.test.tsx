import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { payeeJoinsApi, type JoinPreview, type JoinsView } from '../../api/endpoints';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { PayeeJoinPicker } from './PayeeJoinPicker';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  payeeJoinsApi: { view: jest.fn(), candidates: jest.fn(), preview: jest.fn(), join: jest.fn(), undoPreview: jest.fn(), undo: jest.fn() },
}));
jest.mock('../../lib/invalidateFinancialData', () => ({
  ...jest.requireActual('../../lib/invalidateFinancialData'),
  invalidateFinancialData: jest.fn(),
}));
jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const api = payeeJoinsApi as jest.Mocked<typeof payeeJoinsApi>;
const offered: JoinsView = { joinsOffered: true, canJoin: true, joined: [] };
const plainPreview: JoinPreview = {
  payments: 5, askWho: false, suggestedType: 'PERSON', notes: [], balancesNow: [], balanceJoined: 0,
};

function show(subject: 'person' | 'payee' = 'person', inSheet = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PayeeJoinPicker txnId="t-ravi" subject={subject} inSheet={inSheet} />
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
  (invalidateFinancialData as jest.Mock).mockReset();
});

describe('PayeeJoinPicker', () => {
  it('shows nothing while joining is not offered, or on an older server', async () => {
    api.view.mockResolvedValueOnce({ joinsOffered: false, canJoin: false, joined: [] });
    show();
    await waitFor(() => expect(api.view).toHaveBeenCalled());
    expect(screen.queryByText('Same person as…')).not.toBeOnTheScreen();
  });

  it('shows nothing when the server has no such endpoint', async () => {
    api.view.mockRejectedValueOnce({ response: { status: 404 } });
    show();
    await waitFor(() => expect(api.view).toHaveBeenCalled());
    expect(screen.queryByText('Same person as…')).not.toBeOnTheScreen();
  });

  it('finds a payee by name, shows what changes, and joins', async () => {
    api.preview.mockResolvedValueOnce({
      ...plainPreview, notes: ["They'll be called Ravi."], balancesNow: [{ label: 'Ravi K', owedToUser: 1000 }], balanceJoined: 600,
    });
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    fireEvent.changeText(screen.getByLabelText('Find a person or business'), 'kumar');
    await waitFor(() => expect(api.candidates).toHaveBeenLastCalledWith('t-ravi', 'kumar'));
    fireEvent.press(await screen.findByText('Ravi Kumar'));
    await waitFor(() => expect(api.preview).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-kumar' }));
    expect(await screen.findByText("• They'll be called Ravi.")).toBeOnTheScreen();
    expect(screen.getByText(/5 payments/)).toBeOnTheScreen();
    expect(screen.getByText(/Together: owes you ₹600/)).toBeOnTheScreen();
    expect(screen.queryByText('Who is this?')).not.toBeOnTheScreen();

    fireEvent.press(screen.getByText('Join'));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-kumar' }, null));
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(await screen.findByText('Joined.')).toBeOnTheScreen();
  });

  it('asks who they are when the two differ, with the main one chosen', async () => {
    api.preview.mockResolvedValueOnce({ ...plainPreview, askWho: true, suggestedType: 'BUSINESS' });
    show('payee');
    fireEvent.press(await screen.findByText('Same payee as…'));
    fireEvent.press(await screen.findByText('Asha Verma'));
    expect(await screen.findByRole('radio', { name: 'Business' })).toBeChecked();
    fireEvent.press(screen.getByRole('radio', { name: 'Not sure' }));
    fireEvent.press(screen.getByText('Join'));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-asha' }, null));
  });

  it('joins to a person typed in by name, by their key', async () => {
    api.candidates.mockResolvedValue([
      { anchorTxnId: null, label: 'Flatmate C', payments: 0, latest: null, mainKey: 'manual:0001' },
    ]);
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    expect(await screen.findByText('Typed in by you')).toBeOnTheScreen();
    fireEvent.press(screen.getByText('Flatmate C'));
    await waitFor(() => expect(api.preview).toHaveBeenCalledWith('t-ravi', { mainKey: 'manual:0001' }));
    fireEvent.press(await screen.findByText('Join'));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainKey: 'manual:0001' }, null));
  });

  it('saves nothing on Cancel', async () => {
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    fireEvent.press(await screen.findByText('Ravi Kumar'));
    fireEvent.press(await screen.findByText('Cancel'));
    await waitFor(() => expect(screen.queryByText('Join')).not.toBeOnTheScreen());
    expect(api.join).not.toHaveBeenCalled();
  });

  it("says the server's reason when it refuses, and reloads", async () => {
    api.join.mockRejectedValueOnce({ response: { data: { message: "That's the same payee." } } });
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    fireEvent.press(await screen.findByText('Ravi Kumar'));
    fireEvent.press(await screen.findByText('Join'));
    expect(await screen.findByText("That's the same payee.")).toBeOnTheScreen();
    await waitFor(() => expect(api.view.mock.calls.length).toBeGreaterThan(1));
  });

  it('sends one join for a double press', async () => {
    let finish: (v: { id: string; alreadyJoined: boolean }) => void = () => {};
    api.join.mockReturnValueOnce(new Promise((r) => { finish = r; }));
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    fireEvent.press(await screen.findByText('Ravi Kumar'));
    const join = await screen.findByText('Join');
    fireEvent.press(join);
    fireEvent.press(join);
    finish({ id: 'j1', alreadyJoined: false });
    await waitFor(() => expect(api.join).toHaveBeenCalledTimes(1));
  });

  it('says so when there is no one to join', async () => {
    api.candidates.mockResolvedValue([]);
    show();
    fireEvent.press(await screen.findByText('Same person as…'));
    expect(await screen.findByText('No one else to join.')).toBeOnTheScreen();
  });

  it('undoes a join after showing both balances', async () => {
    api.view.mockResolvedValue({ ...offered, joined: [{ id: 'j1', label: 'Ravi Kumar', payments: 3 }] });
    api.undoPreview.mockResolvedValueOnce({
      balancesAfter: [{ label: 'Ravi Kumar', owedToUser: 1000 }, { label: 'Ravi K', owedToUser: 0 }],
      balanceNow: 600, notes: ['What you settled in cash or let go while they were joined stays with Ravi K.'],
    });
    show();
    fireEvent.press(await screen.findByLabelText('Not the same person: Ravi Kumar'));
    expect(await screen.findByText(/Ravi Kumar: owes you ₹1,000/)).toBeOnTheScreen();
    expect(screen.getByText(/Ravi K: all settled/)).toBeOnTheScreen();
    expect(screen.getByText(/stays with Ravi K/)).toBeOnTheScreen();
    // The sheet's button, drawn after the list (whose link names the payee too).
    const buttons = screen.getAllByRole('button', { name: 'Not the same person' });
    fireEvent.press(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.undo).toHaveBeenCalledWith('j1'));
  });

  // Inside the transaction sheet, a second native sheet over it freezes touches on iOS: the confirm
  // step is drawn in the sheet instead.
  it('inside a sheet, confirms in place without opening another sheet', async () => {
    const modal = jest.spyOn(jest.requireActual('../AppModal'), 'AppModal');
    show('payee', true);
    fireEvent.press(await screen.findByText('Same payee as…'));
    fireEvent.press(await screen.findByText('Ravi Kumar'));
    expect(await screen.findByText('Same payee as Ravi Kumar?')).toBeOnTheScreen();
    expect(modal).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Join'));
    await waitFor(() => expect(api.join).toHaveBeenCalledWith('t-ravi', { mainTxnId: 't-kumar' }, null));
    modal.mockRestore();
  });
});
