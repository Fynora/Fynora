import { act, fireEvent, render, screen as view } from '@testing-library/react-native';
import type { CategoryOption } from '../../api/endpoints';
import type { LedgerView } from '../../lib/ledgerView';
import { someTotals, theAccounts } from '../../test/ledgerData';
import { FilterSheet } from './FilterSheet';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));
// The system's modal empties at once in tests; what this sheet is given while it slides away has to be seen.
jest.mock('../../components/AppModal', () => ({ AppModal: ({ children }: { children: React.ReactNode }) => children }));
let mockDates: { label: string; maximumDate?: Date; onChange: (v: string | null) => void }[] = [];
jest.mock('../../components/DateField', () => ({
  DateField: (props: (typeof mockDates)[number]) => { mockDates.push(props); return null; },
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const categories = ['Food', 'Travel', 'Bills', 'Salary'].map((name) => ({ id: name.toLowerCase(), name, icon: 'tag', color: 'blue', isSystem: true })) as CategoryOption[];
const categoryCounts = [
  { categoryId: 'food', spending: 900, count: 3 }, { categoryId: 'travel', spending: 5000, count: 1 }, { categoryId: 'salary', spending: 0, count: 2 },
];
const shown = (over: Partial<LedgerView> = {}): LedgerView => ({ period: { kind: 'all' }, sortOpen: false, ...over });
type Props = Parameters<typeof FilterSheet>[0];

function show(over: Partial<Props> = {}) {
  const props: Props = {
    open: 'category', view: shown(), categories, accounts: theAccounts,
    totals: { figures: someTotals({ count: 42 }), bars: someTotals(), categoryCounts, months: ['2026-12', '2026-11', '2025-09'] },
    onClose: jest.fn(), onFilter: jest.fn(), onPeriod: jest.fn(), ...over,
  };
  const { rerender } = render(<FilterSheet {...props} />);
  return { ...props, again: (next: Partial<Props>) => rerender(<FilterSheet {...props} {...next} />) };
}
const button = (name: string | RegExp) => view.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const names = (pattern: RegExp) => view.getAllByRole('button', { name: pattern }).map((b) => b.props.accessibilityLabel);
const date = (label: string) => mockDates.filter((d) => d.label === label).pop()!;

beforeEach(() => { mockDates = []; });

describe('Category', () => {
  it('lists those with payments, the most spent first, with amount and count', () => {
    show();
    expect(names(/payments?$/)).toEqual(['Travel, ₹5,000, 1 payment', 'Food, ₹900, 3 payments', 'Salary, 2 payments', 'Show 42 payments']);
    expect(view.queryByText('Bills')).toBeNull();
  });

  it('keeps the chosen one when it has no payments', () => {
    show({ view: shown({ categoryId: 'bills' }) });
    expect(button('Bills, no payments').props.accessibilityState.selected).toBe(true);
  });

  it('applies at once and stays open', () => {
    const { onFilter, onClose } = show();
    press(/^Food/);
    expect(onFilter).toHaveBeenCalledWith({ categoryId: 'food' });
    press('All categories');
    expect(onFilter).toHaveBeenLastCalledWith({ categoryId: undefined });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lists every category while it is not known which have payments', () => {
    show({ totals: { figures: undefined, bars: undefined, categoryCounts: undefined, months: [] } });
    expect(names(/^(Food|Travel|Bills|Salary)/)).toEqual(['Bills', 'Food', 'Salary', 'Travel']);
  });
});

describe('the button at the bottom', () => {
  it.each([[42, 'Show 42 payments'], [1, 'Show 1 payment'], [1234, 'Show 1,234 payments'], [0, 'Show 0 payments']])('says how many there are: %s', (count, label) => {
    const { onClose } = show({ totals: { figures: someTotals({ count }), bars: undefined, categoryCounts, months: [] } });
    press(label);
    expect(onClose).toHaveBeenCalled();
  });

  it('says Done while they are counted, or when that failed', () => {
    show({ totals: { figures: undefined, bars: undefined, categoryCounts, months: [] } });
    expect(button('Done')).toBeOnTheScreen();
  });
});

it('Account lists the accounts', () => {
  const { onFilter } = show({ open: 'account', view: shown({ accountId: 'a1' }) });
  expect(button('HDFC Savings').props.accessibilityState.selected).toBe(true);
  press('ICICI Card');
  expect(onFilter).toHaveBeenCalledWith({ accountId: 'a2' });
  press('All accounts');
  expect(onFilter).toHaveBeenLastCalledWith({ accountId: undefined });
});

describe('More', () => {
  const more = (over: Partial<Props> = {}) => show({ open: 'more', ...over });

  it('has the seven kinds and Any', () => {
    const { onFilter } = more({ view: shown({ status: 'REFUND' }) });
    for (const name of ['Ordinary', 'Transfer', 'Investment', 'Refund', 'Reversed', 'Duplicate', 'Replaced']) expect(button(name)).toBeOnTheScreen();
    expect(button('Refund').props.accessibilityState.selected).toBe(true);
    press('Transfer');
    expect(onFilter).toHaveBeenCalledWith({ status: 'TRANSFER' });
    press('Any');
    expect(onFilter).toHaveBeenLastCalledWith({ status: undefined });
  });

  it('turns each of the others on and off', () => {
    const { onFilter, again } = more();
    press('Check category');
    expect(onFilter).toHaveBeenLastCalledWith({ needsReview: true });
    press('International');
    expect(onFilter).toHaveBeenLastCalledWith({ international: true });
    press('Domestic');
    expect(onFilter).toHaveBeenLastCalledWith({ international: false });
    again({ view: shown({ international: false, needsReview: true }) });
    press('Domestic');
    expect(onFilter).toHaveBeenLastCalledWith({ international: undefined });
    press('Check category');
    expect(onFilter).toHaveBeenLastCalledWith({ needsReview: undefined });
  });

  const type = (label: string, text: string) => fireEvent.changeText(view.getByLabelText(label), text);

  it('shows the amounts typed', () => {
    const { onFilter, onClose } = more();
    type('Lowest amount', '₹1,000');
    type('Highest amount', ' 2500.50 ');
    press('Show these amounts');
    expect(onFilter).toHaveBeenCalledWith({ amountMin: 1000, amountMax: 2500.5 });
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    ['500', '100', 'The lowest amount is above the highest.'],
    ['abc', '', 'Type an amount like 450 or 450.50.'],
    ['', '1.234', 'Type an amount like 450 or 450.50.'],
    ['-5', '', 'Type an amount like 450 or 450.50.'],
  ])('refuses %s to %s and changes nothing', (min, max, words) => {
    const { onFilter, onClose } = more();
    type('Lowest amount', min);
    type('Highest amount', max);
    press('Show these amounts');
    expect(view.getByText(words)).toBeOnTheScreen();
    expect(onFilter).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    type('Lowest amount', '1');
    expect(view.queryByText(words)).toBeNull();
  });

  it('takes the amounts off when they are emptied', () => {
    const { onFilter } = more({ view: shown({ amountMin: 450 }) });
    expect(view.getByLabelText('Lowest amount').props.value).toBe('450');
    expect(button('Show 42 payments')).toBeOnTheScreen();
    type('Lowest amount', '');
    press('Show these amounts');
    expect(onFilter).toHaveBeenCalledWith({ amountMin: undefined, amountMax: undefined });
  });
});

describe('Dates', () => {
  const dates = (over: Partial<Props> = {}) => show({ open: 'dates', ...over });

  it('has all dates, and the months with payments by year', () => {
    const { onPeriod, onClose } = dates({ view: shown({ period: { kind: 'month', month: '2026-11' } }) });
    expect(view.getByText('2026')).toBeOnTheScreen();
    expect(view.getByText('2025')).toBeOnTheScreen();
    expect(view.getByText('Sep')).toBeOnTheScreen();
    expect(button('November 2026').props.accessibilityState.selected).toBe(true);
    press('December 2026');
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'month', month: '2026-12' });
    expect(onClose).toHaveBeenCalled();
    press('All dates');
    expect(onPeriod).toHaveBeenLastCalledWith({ kind: 'all' });
  });

  it('shows two chosen dates', () => {
    const { onPeriod } = dates();
    act(() => date('From').onChange('2026-12-05'));
    act(() => date('To').onChange('2026-12-20'));
    press('Show these dates');
    expect(onPeriod).toHaveBeenCalledWith({ kind: 'range', from: '2026-12-05', to: '2026-12-20' });
  });

  it('refuses a last date before the first', () => {
    const { onPeriod, onClose } = dates();
    act(() => date('From').onChange('2026-12-20'));
    act(() => date('To').onChange('2026-12-05'));
    press('Show these dates');
    expect(view.getByText('The end date is before the start date.')).toBeOnTheScreen();
    expect(onPeriod).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers no date after tomorrow', () => {
    jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
    dates();
    for (const label of ['From', 'To']) expect(date(label).maximumDate).toEqual(new Date(2027, 0, 1));
    jest.useRealTimers();
  });
});

it('explains what is counted', () => {
  show({ open: 'counted' });
  expect(view.getByText('What is counted?')).toBeOnTheScreen();
  expect(view.getByText(/A refund comes off the purchase/)).toBeOnTheScreen();
});

it('keeps what it shows while it slides away, and starts afresh the next time', () => {
  const { again } = show({ open: 'more' });
  fireEvent.changeText(view.getByLabelText('Lowest amount'), '77');
  again({ open: null });
  expect(view.getByLabelText('Lowest amount').props.value).toBe('77');
  again({ open: 'more' });
  expect(view.getByLabelText('Lowest amount').props.value).toBe('');
});
