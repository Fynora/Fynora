import { render, screen as view } from '@testing-library/react-native';
import type { SummaryBucket } from '../../api/endpoints';
import { buildDayPieces } from '../../lib/ledgerRows';
import { aPayment } from '../../test/ledgerData';
import { PaymentDay } from './PaymentDay';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
jest.useFakeTimers({ now: new Date(2026, 11, 31, 12) });

const totalOf = (spending: number, received: number): SummaryBucket => ({ period: '2026-12-25', spending, received, count: 1, categories: [] });
const bill = aPayment({ id: 't1', amount: 3000 });

function show(over: Partial<Parameters<typeof PaymentDay>[0]> = {}) {
  const props = {
    piece: buildDayPieces([bill])[0], total: totalOf(379, 92000), type: undefined, categories: new Map(), accounts: new Map([['a1', 'HDFC Savings']]),
    others: {}, deletingId: null, onOpen: jest.fn(), onCategory: jest.fn(), onDelete: jest.fn(), ...over,
  };
  render(<PaymentDay {...props} />);
}

describe('the heading', () => {
  it('says the day and what it adds up to', () => {
    show();
    expect(view.getByText('Friday, 25 December')).toBeOnTheScreen();
    expect(view.getByText('₹379 spent, ₹92,000 received')).toBeOnTheScreen();
  });

  it.each<[string, SummaryBucket, 'INCOME' | 'EXPENSE' | undefined, string]>([
    ['nothing received', totalOf(379, 0), undefined, '₹379 spent'],
    ['nothing spent', totalOf(0, 92000), undefined, '₹92,000 received'],
    ['more refunded than spent', totalOf(-500, 0), undefined, '-₹500 spent'],
    ['money out only', totalOf(379, 92000), 'EXPENSE', '₹379 spent'],
    ['money in only', totalOf(379, 92000), 'INCOME', '₹92,000 received'],
  ])('%s', (_, total, type, words) => {
    show({ total, type });
    expect(view.getByText(words)).toBeOnTheScreen();
  });

  it('is the date alone while the totals wait, or count nothing', () => {
    show({ total: undefined });
    expect(view.queryByText(/spent|received/)).toBeNull();
    view.unmount();
    show({ total: totalOf(0, 0) });
    expect(view.queryByText(/spent|received/)).toBeNull();
  });
});

describe('your share of a bill', () => {
  it('is the amount less the part of the others', () => {
    show({ others: { t1: 2000 } });
    expect(view.getByText(/^Your share ₹1,000/)).toBeOnTheScreen();
  });

  it('is never below zero', () => {
    show({ others: { t1: 3500 } });
    expect(view.getByText(/^Your share ₹0/)).toBeOnTheScreen();
  });

  it('is not mentioned when it is not known', () => {
    show();
    expect(view.queryByText(/share/)).toBeNull();
    expect(view.getByText('-₹3,000')).toBeOnTheScreen();
  });
});

it('has one heading for a long day in two pieces', () => {
  const [first, second] = buildDayPieces(Array.from({ length: 26 }, (_, i) => aPayment({ id: `t${i}` })));
  show({ piece: first });
  expect(view.getByRole('header')).toBeOnTheScreen();
  view.unmount();
  show({ piece: second });
  expect(view.queryByRole('header')).toBeNull();
  expect(view.getAllByText('Sample Shop')).toHaveLength(1);
});
