import { act, renderHook } from '@testing-library/react-native';
import { aPayment } from '../../test/ledgerData';
import type { Transaction } from '../../types';
import { useOpenPayment } from './useOpenPayment';

const a = aPayment({ id: 'a', version: 2, categoryName: 'Dining' });
const b = aPayment({ id: 'b', version: 1 });
const c = aPayment({ id: 'c', version: 1 });

const start = (rows: Transaction[] = [a, b, c]) => renderHook(({ rows: now }: { rows: Transaction[] }) => useOpenPayment(now), { initialProps: { rows } });

it('has nothing open until one is', () => {
  const { result } = start();
  expect(result.current.payment).toBeNull();
  expect(result.current.canStep(1)).toBe(false);
  act(() => result.current.open(a));
  expect(result.current.payment).toBe(a);
  act(() => result.current.close());
  expect(result.current.payment).toBeNull();
});

it("takes the list's row when it is as new, and keeps its own when that is newer", () => {
  const { result, rerender } = start();
  act(() => result.current.open(a));
  act(() => result.current.update({ ...a, version: 4, categoryName: 'Travel' }));
  expect(result.current.payment?.categoryName).toBe('Travel');
  rerender({ rows: [{ ...a, version: 3, categoryName: 'Dining' }, b] });
  expect(result.current.payment?.categoryName).toBe('Travel');
  rerender({ rows: [{ ...a, version: 5, categoryName: 'Rent' }, b] });
  expect(result.current.payment?.categoryName).toBe('Rent');
});

it('drops an answer that is older than what is open, or about another payment', () => {
  const { result } = start();
  act(() => result.current.open(a));
  act(() => result.current.update({ ...a, version: 1, categoryName: 'Old' }));
  act(() => result.current.update({ ...b, version: 9, categoryName: 'Other' }));
  expect(result.current.payment?.categoryName).toBe('Dining');
});

it('stays open when it leaves the list, with nothing to step to', () => {
  const { result, rerender } = start();
  act(() => result.current.open(a));
  rerender({ rows: [b, c] });
  expect(result.current.payment).toBe(a);
  expect(result.current.canStep(1)).toBe(false);
  act(() => result.current.step(1));
  expect(result.current.payment).toBe(a);
});

it("follows the list's order and stops at its ends", () => {
  const { result } = start();
  act(() => result.current.open(b));
  expect(result.current.place).toBe(1);
  act(() => result.current.step(1));
  expect(result.current.payment).toBe(c);
  expect(result.current.canStep(1)).toBe(false);
  act(() => result.current.step(1));
  expect(result.current.payment).toBe(c);
  act(() => result.current.step(-1));
  act(() => result.current.step(-1));
  expect(result.current.payment).toBe(a);
  expect(result.current.canStep(-1)).toBe(false);
});

it('closes for a deleted payment only while that one is open', () => {
  const { result } = start();
  act(() => result.current.open(a));
  const { removed } = result.current;
  act(() => result.current.open(b));
  act(() => removed('a'));
  expect(result.current.payment).toBe(b);
  act(() => removed('b'));
  expect(result.current.payment).toBeNull();
});

it('keeps what the rows are given the same between renders', () => {
  const { result, rerender } = start();
  const { open, close, update, removed } = result.current;
  rerender({ rows: [b] });
  expect(result.current).toMatchObject({ open, close, update, removed });
  expect(result.current.open).toBe(open);
});

it('opens one in the place of another only while that one is still open', () => {
  const { result } = start();
  act(() => result.current.open(a));
  act(() => result.current.open(c, 'b'));
  expect(result.current.payment).toBe(a);
  act(() => result.current.open(c, 'a'));
  expect(result.current.payment).toBe(c);
  act(() => result.current.close());
  act(() => result.current.open(a, 'c'));
  expect(result.current.payment).toBeNull();
});
