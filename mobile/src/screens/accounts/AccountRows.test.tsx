import { AccessibilityInfo, Dimensions } from 'react-native';
import { act, fireEvent, render, screen as view, waitFor, within } from '@testing-library/react-native';
import { safeStorage } from '../../lib/safeStorage';
import { useWhichBankPrompt } from '../../lib/useWhichBankPrompt';
import { light } from '../../theme/palette';
import { aBank, aCard, anAccount, notKnown, TODAY } from '../../test/accountData';
import type { Account } from '../../types';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { AccountRows } from './AccountRows';

jest.mock('../../lib/safeStorage', () => {
  const kept = new Map<string, string>();
  return { safeStorage: {
    getItem: jest.fn(async (k: string) => kept.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { kept.set(k, v); }),
    removeItem: jest.fn(async (k: string) => { kept.delete(k); }),
  } };
});

const onOpen = jest.fn();
const onChooseBank = jest.fn();
const onDontAsk = jest.fn();
const dimensions = jest.spyOn(Dimensions, 'get');
const atTextScale = (fontScale: number) => dimensions.mockReturnValue({ width: 375, height: 667, scale: 2, fontScale });
beforeEach(() => { atTextScale(1); [onOpen, onChooseBank, onDontAsk].forEach((f) => f.mockReset()); });

async function show(accounts: Account[], asks: (a: Account) => boolean = () => false) {
  const screen = render(<AccountRows accounts={accounts} today={TODAY} asks={asks} onOpen={onOpen} onChooseBank={onChooseBank} onDontAsk={onDontAsk} />);
  await act(async () => {});
  return screen;
}
const row = (name: RegExp | string) => view.getByRole('button', { name });

describe('the groups', () => {
  it('are bank accounts and wallets, then cards, with how many are in each', async () => {
    await show([anAccount('a1', 'Salary'), anAccount('w1', 'Purse', { accountType: 'WALLET' }), aCard('c1', 'Sample card')]);
    expect(view.getAllByRole('header').map((h) => h.props.accessibilityLabel)).toEqual(['Bank accounts and wallets, 2', 'Credit cards, 1']);
    expect(within(view.getByTestId('group-money')).getAllByRole('button')).toHaveLength(2);
    expect(within(view.getByTestId('group-cards')).getAllByRole('button')).toHaveLength(1);
  });
  it('without an account are not shown', async () => {
    await show([aCard('c1', 'Sample card')]);
    expect(view.queryByText('Bank accounts and wallets')).toBeNull();
    expect(view.getByText('Credit cards')).toBeOnTheScreen();
  });
});

describe('a row', () => {
  it('is one button that says it all, with no dots, and opens the account', async () => {
    await show([anAccount('a1', 'Salary', { balance: 84216.4, accountNumberMasked: 'XXXXXX4821' })]);
    const it_ = row('Salary, Sample Bank ending 4821, ₹84,216.40, On 30 Nov');
    for (const text of ['Salary', 'Sample Bank ••4821', '₹84,216.40', 'On 30 Nov']) expect(within(it_).getByText(text)).toBeOnTheScreen();
    expect(view.queryAllByLabelText(/••/)).toHaveLength(0);
    fireEvent.press(it_);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0]).toBe('a1');
    // The row itself, for a screen reader to come back to.
    expect(onOpen.mock.calls[0][1].props.testID).toBe('account-a1');
  });

  it('turns an old date amber, and only that', async () => {
    await show([anAccount('a1', 'Joint', { balanceAsOf: '2026-08-31' }), anAccount('a2', 'Salary')]);
    expect(view.getByText('On 31 Aug')).toHaveStyle({ color: light.warningInk });
    expect(view.getByText('On 30 Nov')).toHaveStyle({ color: light.mutedInk });
  });

  it.each([
    [{ balanceSource: 'TYPED', balanceAsOf: '2026-12-12' }, 'You entered, 12 Dec'],
    [{ balanceSource: 'ADDED_UP' }, 'Worked out, 30 Nov'],
    [{ paymentsAfterBalance: 2 }, '30 Nov + 2 after'],
  ] as [Partial<Account>, string][])('says where its balance comes from %#', async (over, text) => {
    await show([anAccount('a1', 'Salary', over)]);
    expect(within(row(/^Salary/)).getByText(text)).toBeOnTheScreen();
  });

  it('shows no figure for one that is not known', async () => {
    await show([anAccount('a1', 'Old savings', { ...notKnown, balance: 730 }), aCard('c1', 'Travel card', { ...notKnown, creditLimit: 1000 })]);
    expect(row('Old savings, Sample Bank, Balance not known')).toBeOnTheScreen();
    expect(row('Travel card, Sample Bank, Amount owed not known')).toBeOnTheScreen();
    expect(view.queryByText(/₹/)).toBeNull();
  });

  it('never breaks an amount in the middle', async () => {
    await show([anAccount('a1', 'Salary')]);
    expect(view.getByText('₹5,000.00').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: AMOUNT_MAX_SCALE });
  });

  it('counts a typed 0 as a balance', async () => {
    await show([anAccount('a1', 'Empty', { balance: 0, balanceSource: 'TYPED', balanceAsOf: '2026-12-12' })]);
    expect(row('Empty, Sample Bank, ₹0.00, You entered, 12 Dec')).toBeOnTheScreen();
  });

  it('says a card in credit is in credit, and keeps the minus of an overdrawn account', async () => {
    await show([anAccount('a1', 'Overdrawn', { balance: -20.5 }), aCard('c1', 'Paid too much', { balance: -50, dueDate: '2027-01-04' })]);
    expect(row(/^Overdrawn/)).toHaveTextContent(/-₹20\.50/);
    expect(row('Paid too much, Sample Bank, ₹50.00 in credit, Pay by 4 Jan')).toBeOnTheScreen();
  });

  it('leaves out a line it does not have, for an older server', async () => {
    await show([anAccount('a1', 'Salary', { balanceSource: undefined, balanceAsOf: undefined })]);
    expect(row('Salary, Sample Bank, ₹5,000.00')).toBeOnTheScreen();
  });

  it('has the balance under the name in the largest text', async () => {
    await show([anAccount('a1', 'Salary')]);
    expect(view.getByTestId('row-words')).toHaveStyle({ flexDirection: 'row' });
    expect(view.getByTestId('row-figure')).toHaveStyle({ alignItems: 'flex-end' });
    view.unmount();
    atTextScale(1.6);
    await show([anAccount('a1', 'Salary')]);
    expect(view.getByTestId('row-words')).toHaveStyle({ flexDirection: 'column' });
    expect(view.getByTestId('row-figure')).toHaveStyle({ alignItems: 'flex-start' });
  });
});

describe('"Which bank is this?"', () => {
  const imported = anAccount('a1', 'Travel savings', { bank: aBank('OTHER', null), statementsCount: 1 });
  const other = { ...imported, id: 'a2', name: 'Named' };

  it('is asked under its own row, and can be answered', async () => {
    await show([imported, other], (a) => a.id === 'a1');
    expect(row(/^Travel savings, Bank not known/)).toBeOnTheScreen();
    expect(row(/^Named, Other bank/)).toBeOnTheScreen();
    const asked = view.getByTestId('which-bank-a1');
    expect(within(asked).getByText('Which bank is this?')).toBeOnTheScreen();
    expect(within(asked).getByText("The statement didn't say.")).toBeOnTheScreen();
    expect(view.queryByTestId('which-bank-a2')).toBeNull();
    fireEvent.press(within(asked).getByRole('button', { name: 'Choose bank for Travel savings' }));
    expect(onChooseBank).toHaveBeenCalledWith(imported, expect.anything());
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('goes back to its row for a screen reader when it is dismissed', async () => {
    const find = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'findNodeHandle').mockReturnValue(7);
    const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
    await show([imported], () => true);
    fireEvent.press(row("Don't ask again about Travel savings"));
    expect(onDontAsk).toHaveBeenCalledWith(imported);
    expect(focus).toHaveBeenCalledWith(7);
    expect((find.mock.calls.at(-1)![0] as unknown as { props: { testID: string } }).props.testID).toBe('account-a1');
    focus.mockRestore();
    find.mockRestore();
  });

  it('has buttons that are tall enough to press', async () => {
    await show([imported], () => true);
    within(view.getByTestId('which-bank-a1')).getAllByRole('button').forEach((b) => expect(b).toHaveStyle({ minHeight: 44 }));
  });

  it("stays answered after 'Don't ask again', also when the screen is opened again", async () => {
    function Screen() {
      const bank = useWhichBankPrompt([imported]);
      return <AccountRows accounts={[imported]} today={TODAY} asks={bank.shouldShow} onOpen={onOpen} onChooseBank={onChooseBank} onDontAsk={(a) => bank.markDone(a.id)} />;
    }
    const first = render(<Screen />);
    fireEvent.press(await view.findByRole('button', { name: "Don't ask again about Travel savings" }));
    await waitFor(() => expect(view.queryByTestId('which-bank-a1')).not.toBeOnTheScreen());
    expect(row(/^Travel savings, Other bank/)).toBeOnTheScreen();
    first.unmount();

    jest.mocked(safeStorage.getItem).mockClear();
    render(<Screen />);
    await waitFor(() => expect(safeStorage.getItem).toHaveBeenCalled());
    await act(async () => {});
    expect(view.queryByTestId('which-bank-a1')).toBeNull();
  });
});
