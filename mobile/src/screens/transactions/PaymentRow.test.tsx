import { fireEvent, render, screen as view, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { CategoryOption } from '../../api/endpoints';
import { aPayment } from '../../test/ledgerData';
import { light } from '../../theme/palette';
import type { Transaction } from '../../types';
import { PaymentRow } from './PaymentRow';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true, default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockFontScale }),
}));
let mockLogos: { merchant: string; domain?: string | null }[] = [];
jest.mock('../../components/MerchantLogo', () => ({ MerchantLogo: (props: (typeof mockLogos)[number]) => { mockLogos.push(props); return null; } }));

const dining = { id: 'c-food', name: 'Dining', icon: 'utensils', color: 'orange', isSystem: true } as CategoryOption;

function show(over: Partial<Transaction> = {}, more: Partial<Parameters<typeof PaymentRow>[0]> = {}) {
  const props = {
    transaction: aPayment({ id: 't1', ...over }), category: dining, accountName: 'HDFC Savings', share: undefined,
    onOpen: jest.fn(), onCategory: jest.fn(), onDelete: jest.fn(), ...more,
  };
  render(<PaymentRow {...props} />);
  return props;
}
const row = () => view.getByTestId('payment-t1');
const spoken = () => row().props.accessibilityLabel as string;
beforeEach(() => { mockFontScale = 1; mockLogos = []; });

it('shows the title, then the category and account', () => {
  show();
  expect(view.getByText('Sample Shop')).toBeOnTheScreen();
  expect(view.getByText('Dining, HDFC Savings')).toBeOnTheScreen();
});

it('says No category, and leaves out an account it does not know', () => {
  show({ categoryName: '' }, { category: undefined, accountName: undefined });
  expect(view.getByText('No category')).toBeOnTheScreen();
});

describe('something unusual takes the place of the category', () => {
  it.each<[Partial<Transaction>, string]>([
    [{ needsCategoryReview: true }, 'Check category, HDFC Savings'],
    [{ pendingBankCorrection: true }, 'Bank correction, HDFC Savings'],
    [{ reconciliationStatus: 'TRANSFER' }, 'Transfer, HDFC Savings'],
    [{ reconciliationStatus: 'REFUND', type: 'INCOME' }, 'Refund, HDFC Savings'],
    [{ international: true }, 'International, HDFC Savings'],
  ])('%j', (over, words) => {
    show(over);
    expect(view.getByText(words)).toBeOnTheScreen();
  });

  it('your share of a bill', () => {
    show({ amount: 3000 }, { share: 1000 });
    expect(view.getByText('Your share ₹1,000, HDFC Savings')).toBeOnTheScreen();
    expect(view.getByText('-₹3,000')).toBeOnTheScreen();
  });
});

it('shows whole rupees, out in red with a minus and in in green with a plus', () => {
  show({ amount: 450.6 });
  expect(StyleSheet.flatten(view.getByText('-₹451').props.style).color).toBe(light.dangerInk);
  view.unmount();
  show({ amount: 92000, type: 'INCOME' });
  expect(StyleSheet.flatten(view.getByText('+₹92,000').props.style).color).toBe(light.successInk);
});

it('looks up no brand for a person', () => {
  show({ logoDomain: 'sample.example' });
  expect(mockLogos[0]).toMatchObject({ merchant: 'Sample Shop', domain: 'sample.example' });
  view.unmount();
  mockLogos = [];
  show({ logoDomain: 'sample.example', counterpartyType: 'PERSON' });
  expect(mockLogos).toEqual([]);
  expect(view.getByTestId('person-t1', { includeHiddenElements: true })).toBeTruthy();
});

it('opens on a tap, and asks to delete when held', () => {
  const { onOpen, onDelete, transaction } = show();
  fireEvent.press(row());
  expect(onOpen).toHaveBeenCalledWith(transaction);
  fireEvent(row(), 'longPress');
  expect(onDelete).toHaveBeenCalledWith(transaction);
});

it('changes the category from its tile, without opening the payment', () => {
  const { onCategory, onOpen, transaction } = show();
  fireEvent.press(view.getByTestId('category-of-t1', { includeHiddenElements: true }));
  expect(onCategory).toHaveBeenCalledWith(transaction);
  expect(onOpen).not.toHaveBeenCalled();
});

describe('a screen reader', () => {
  it('hears one sentence', () => {
    show();
    expect(spoken()).toBe('Sample Shop, ₹450 paid, Dining, HDFC Savings, 25 Dec 2026');
  });

  it('hears the rest when there is more to say', () => {
    show({ type: 'INCOME', reconciliationStatus: 'REFUND', needsCategoryReview: true });
    expect(spoken()).toContain('₹450 received');
    expect(spoken()).toContain('Check category');
    expect(spoken()).toContain('Matched as a refund of an earlier purchase');
    view.unmount();
    show({ amount: 3000 }, { share: 1000 });
    expect(spoken()).toContain('Your share ₹1,000');
  });

  it('can change the category and delete', () => {
    const { onCategory, onDelete, transaction } = show();
    expect(row().props.accessibilityActions.map((a: { label: string }) => a.label)).toEqual(['Change category', 'Delete']);
    fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'category' } });
    expect(onCategory).toHaveBeenCalledWith(transaction);
    fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'delete' } });
    expect(onDelete).toHaveBeenCalledWith(transaction);
  });
});

it('puts the amount under the title at large text', () => {
  show();
  expect(within(view.getByTestId('words-t1')).queryByText('-₹450')).toBeNull();
  view.unmount();
  mockFontScale = 2;
  show();
  expect(within(view.getByTestId('words-t1')).getByText('-₹450')).toBeOnTheScreen();
  // Half a figure reads as another figure, so a long one gets smaller before it breaks.
  expect(view.getByText('-₹450').props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, maxFontSizeMultiplier: 2 });
});

it('shows that it is being deleted', () => {
  const { onDelete } = show({}, { deleting: true });
  expect(view.getByTestId('row-deleting-t1')).toBeTruthy();
  expect(view.queryByText('-₹450')).toBeNull();
  // Held again, it asked to delete what was already going.
  fireEvent(row(), 'longPress');
  expect(onDelete).not.toHaveBeenCalled();
  expect(row().props.accessibilityActions).toBeUndefined();
});
