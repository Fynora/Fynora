import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { useNavigation } from '@react-navigation/native';
import { StyleSheet } from 'react-native';
import { light } from '../../theme/palette';
import type { Transaction } from '../../types';
import { MonthTransactions } from './MonthTransactions';

jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;

const txn = (id: string, over: object = {}) =>
  ({ id, date: '2026-11-28', type: 'EXPENSE', amount: 420, description: 'CORNER CAFE', merchant: 'Corner Cafe', categoryName: 'Dining', logoDomain: null, ...over }) as unknown as Transaction;
const show = (over: object = {}) => render(
  <MonthTransactions month="2026-11" rows={[txn('1'), txn('2', { type: 'INCOME', amount: 145000, merchant: 'Acme Pay', categoryName: 'Salary' })]}
    status="ready" retry={() => {}} {...over} />);

it('shows expenses in red with a minus and income in green with a plus', () => {
  show();
  expect(screen.getByRole('header', { name: "November's transactions" })).toBeOnTheScreen();
  const first = within(screen.getByTestId('month-txn-1'));
  expect(first.getByText('Dining, 28 Nov')).toBeOnTheScreen();
  expect(StyleSheet.flatten(first.getByText('-₹420').props.style).color).toBe(light.dangerInk);
  expect(StyleSheet.flatten(screen.getByText('+₹1,45,000').props.style).color).toBe(light.successInk);
});

it('opens the month in Transactions, and what is coming up', () => {
  show();
  fireEvent.press(screen.getByRole('button', { name: "See all November's transactions" }));
  expect(navigate).toHaveBeenLastCalledWith('Transactions', {
    filters: { dateFrom: '2026-11-01', dateTo: '2026-11-30', label: 'Nov 2026', nonce: expect.any(Number) },
  });
  fireEvent.press(screen.getByRole('button', { name: 'See upcoming payments' }));
  expect(navigate).toHaveBeenLastCalledWith('Insights');
});

it('says so when there are none, and when they could not be loaded', () => {
  const retry = jest.fn();
  show({ rows: [] });
  expect(screen.getByText('No transactions in November.')).toBeOnTheScreen();
  screen.unmount();
  show({ rows: undefined, status: 'failed', retry });
  fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledTimes(1);
  screen.unmount();
  show({ rows: undefined, status: 'loading' });
  expect(screen.getByLabelText('Loading transactions')).toBeOnTheScreen();
});

it('is read as one stop for each payment, its name once', () => {
  show();
  const row = screen.getByTestId('month-txn-1');
  expect(row.props.accessible).toBe(true);
  expect(within(row).queryByLabelText('Corner Cafe')).toBeNull();
  expect(within(row).getByText('Corner Cafe')).toBeOnTheScreen();
});
