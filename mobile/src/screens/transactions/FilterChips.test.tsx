import { fireEvent, render, screen as view } from '@testing-library/react-native';
import type { CategoryOption } from '../../api/endpoints';
import type { LedgerView } from '../../lib/ledgerView';
import { theAccounts } from '../../test/ledgerData';
import { FilterChips } from './FilterChips';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));

const categories = [{ id: 'c-food', name: 'Dining', icon: 'utensils', color: 'orange', isSystem: true }] as CategoryOption[];
const shown = (over: Partial<LedgerView> = {}): LedgerView => ({ period: { kind: 'all' }, sortOpen: false, ...over });

function show(over: Partial<Parameters<typeof FilterChips>[0]> = {}) {
  const props = {
    view: shown(), categories, accounts: theAccounts, waiting: 0, payeeName: undefined,
    onFilter: jest.fn(), onClear: jest.fn(), onOpen: jest.fn(), onSort: jest.fn(), ...over,
  };
  render(<FilterChips {...props} />);
  return props;
}
const button = (name: string | RegExp) => view.getByRole('button', { name });
const isOn = (name: string | RegExp) => button(name).props.accessibilityState.selected;

describe('the row of filters', () => {
  it('turns a direction on, and off again', () => {
    const { onFilter } = show();
    expect(isOn('Money out')).toBe(false);
    fireEvent.press(button('Money out'));
    expect(onFilter).toHaveBeenCalledWith({ type: 'EXPENSE' });

    view.unmount();
    const again = show({ view: shown({ type: 'EXPENSE' }) });
    expect(isOn('Money out')).toBe(true);
    expect(isOn('Money in')).toBe(false);
    fireEvent.press(button('Money out'));
    expect(again.onFilter).toHaveBeenCalledWith({ type: undefined });
  });

  it('names the category and the account that are on', () => {
    show({ view: shown({ categoryId: 'c-food', accountId: 'a2' }) });
    expect(isOn('Category: Dining')).toBe(true);
    expect(isOn('Account: ICICI Card')).toBe(true);
  });

  it('opens what each button is for', () => {
    const { onOpen } = show();
    fireEvent.press(button('Category'));
    expect(onOpen).toHaveBeenLastCalledWith('category');
    fireEvent.press(button('Account'));
    expect(onOpen).toHaveBeenLastCalledWith('account');
    fireEvent.press(button('More filters'));
    expect(onOpen).toHaveBeenLastCalledWith('more');
  });

  it('has no Account with one account, unless one is on', () => {
    show({ accounts: theAccounts.slice(0, 1) });
    expect(view.queryByRole('button', { name: /^Account/ })).toBeNull();
    view.unmount();
    show({ accounts: theAccounts.slice(0, 1), view: shown({ accountId: 'gone' }) });
    expect(isOn('Account: One account')).toBe(true);
  });

  it('counts what is on behind More', () => {
    show({ view: shown({ status: 'TRANSFER', amountMin: 5, amountMax: 10 }) });
    expect(isOn('More filters, 2 on')).toBe(true);
  });
});

describe('payees to sort', () => {
  it('leads to Quick sort', () => {
    const { onSort } = show({ waiting: 3 });
    expect(view.getByText('3 to sort')).toBeOnTheScreen();
    fireEvent.press(button('3 payees to sort'));
    expect(onSort).toHaveBeenCalled();
  });

  it.each([['none wait', {}], ['one payee is shown', { waiting: 3, view: shown({ payeeOf: 't1' }) }], ['one person is shown', { waiting: 3, view: shown({ personOf: 't1' }) }]])(
    'is not there when %s', (_, over) => {
      show(over);
      expect(view.queryByText(/to sort/)).toBeNull();
    });
});

describe('filters with no button of their own', () => {
  it('shows an arrived payee by name, with a way to take it off', () => {
    const { onFilter } = show({ view: shown({ payeeOf: 't1' }), payeeName: 'Payments to Corner Cafe' });
    expect(view.getByText('Payments to Corner Cafe')).toBeOnTheScreen();
    fireEvent.press(button('Remove filter: Payments to Corner Cafe'));
    expect(onFilter).toHaveBeenCalledWith({ payeeOf: undefined, personOf: undefined });
  });

  it('names each one behind More', () => {
    const { onFilter } = show({ view: shown({ status: 'REFUND', needsReview: true, international: true, amountMin: 450 }) });
    for (const name of ['Refund', 'Check category', 'International', '₹450 or more']) expect(button(`Remove filter: ${name}`)).toBeOnTheScreen();
    fireEvent.press(button('Remove filter: ₹450 or more'));
    expect(onFilter).toHaveBeenCalledWith({ amountMin: undefined, amountMax: undefined });
  });

  it('does not repeat one that has a button in the row', () => {
    show({ view: shown({ type: 'EXPENSE', categoryId: 'c-food', accountId: 'a1' }) });
    expect(view.queryByRole('button', { name: /^Remove filter/ })).toBeNull();
  });
});

it('offers to clear them all once more than one is on', () => {
  show({ view: shown({ type: 'EXPENSE' }) });
  expect(view.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  view.unmount();
  const { onClear } = show({ view: shown({ type: 'EXPENSE', categoryId: 'c-food' }) });
  fireEvent.press(button('Clear filters'));
  expect(onClear).toHaveBeenCalled();
});
