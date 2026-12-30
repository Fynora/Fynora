import { useState, type ComponentProps } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { getAnimatedStyle } from 'react-native-reanimated';
import { useNavigation } from '@react-navigation/native';
import { headline } from '../../lib/moneyFlow';
import { trackNavigation } from '../../lib/trackNavigation';
import { expectHaptics } from '../../test/haptics';
import { categoryId, categoryOf, FLOW_CASES, flowFromCase, flowOf, november, october, reachOf } from '../../test/moneyFlowData';
import { MoneyFlowHero } from './MoneyFlowHero';

jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;

type Props = ComponentProps<typeof MoneyFlowHero>;
const base: Props = {
  month: '2026-11', flow: november, plain: null, status: 'ready', firstLoad: false, toSort: 0, selectedKey: null,
  onSelect: () => {}, onRetry: () => {},
};
function Held(props: Partial<Props>) {
  const [key, setKey] = useState<string | null>(props.selectedKey ?? null);
  return <MoneyFlowHero {...base} {...props} selectedKey={key} onSelect={(k) => { setKey(k); props.onSelect?.(k); }} />;
}
const show = (props: Partial<Props> = {}) => render(<Held {...props} />);

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');
const list = () => screen.getByTestId('flow-list');
const partsShown = () => within(list()).getAllByRole('button');
const part = (name: RegExp) => within(list()).getByRole('button', { name });
const detail = () => screen.getByTestId('flow-detail');
const hidden = { includeHiddenElements: true };
const says = (text: string) => expect(textOf(detail()).replace(/\s+/g, ' ')).toContain(text);

let dimensions: jest.SpyInstance | undefined;
function textSize(fontScale: number) {
  dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 375, height: 812, scale: 3, fontScale });
}
beforeEach(() => navigate.mockClear());
afterEach(() => { dimensions?.mockRestore(); dimensions = undefined; });

describe('MoneyFlowHero', () => {
  // At 3.1 times, "statements" is wider than the card and broke in the middle.
  it('stops the sentence growing at a size where its longest word still fits a small phone', () => {
    textSize(3.1);
    show({ firstLoad: true });
    const sentence = within(screen.getByTestId('flow-sentence'));
    expect(sentence.getByText('You', hidden)).toHaveProp('maxFontSizeMultiplier', 1.8);
    expect(sentence.getAllByText(/^₹/, hidden)[0]).toHaveProp('maxFontSizeMultiplier', 1.8);
    expect(sentence.getAllByTestId('count-up', hidden)[0]).toHaveProp('maxFontSizeMultiplier', 1.8);
    expect(StyleSheet.flatten(screen.getByTestId('flow-sentence').props.style).columnGap).toBeCloseTo(10.8);
  });

  it.each(FLOW_CASES.map((c) => [c.name, c] as const))('%s: says the sentence, and draws parts that add up', (_, c) => {
    const flow = flowFromCase(c);
    show({ flow, month: c.month });
    const sentence = screen.getByTestId('flow-sentence');
    expect(sentence.props.accessibilityLabel).toBe(c.headline);
    expect(textOf(sentence)).toBe(c.headline.replace(/ /g, ''));
    const total = flow.result.startsWith('KEPT') ? c.shown.income : c.shown.expense;
    if (total === 0) return expect(screen.queryByTestId('flow-list')).toBeNull();
    const amounts = partsShown().map((b) => Number(/₹([\d,]+)/.exec(b.props.accessibilityLabel)![1].replace(/,/g, '')));
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(total);
  });

  it('says why expenses changed, once asked, and only when it is given what changed', () => {
    const { unmount } = show({ movers: [
      { category: 'Medical', currentAmount: 4300, priorAmount: 25800, pctChange: -83 },
      { category: 'Shopping', currentAmount: 8215, priorAmount: 6200, pctChange: 33 },
      { category: 'Rent', currentAmount: 32000, priorAmount: 32000.2, pctChange: 0 },
    ] });
    const why = () => screen.getByRole('button', { name: 'Why expenses changed' });
    const answer = 'Compared with October: Medical ₹21,500 less, Shopping ₹2,015 more.';
    expect(why()).toBeCollapsed();
    expect(StyleSheet.flatten(why().props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(screen.queryByText(answer)).toBeNull();
    fireEvent.press(why());
    expect(why()).toBeExpanded();
    expect(screen.getByText(answer)).toBeOnTheScreen();
    fireEvent.press(why());
    expect(screen.queryByText(answer)).toBeNull();
    unmount();
    show({ movers: [] });
    expect(screen.queryByRole('button', { name: 'Why expenses changed' })).toBeNull();
  });

  it('compares January with December', () => {
    show({ month: '2026-01', movers: [{ category: 'Travel', currentAmount: 900, priorAmount: 0, pctChange: null }] });
    fireEvent.press(screen.getByRole('button', { name: 'Why expenses changed' }));
    expect(screen.getByText('Compared with December: Travel ₹900 more.')).toBeOnTheScreen();
  });

  it('names three categories and puts the others in "The rest"', () => {
    show();
    expect(partsShown().map((b) => b.props.accessibilityLabel)).toEqual([
      'Rent, ₹32,000, 22% of what came in', 'Groceries, ₹14,820, 10% of what came in', 'Dining, ₹9,640, 7% of what came in',
      'The rest, ₹22,094, 15% of what came in', 'Invested, ₹20,000, 14% of what came in', 'Left over, ₹46,446, 32% of what came in',
    ]);
  });

  it('opens the full list from "All categories", each row leading to its payments', () => {
    show();
    fireEvent.press(screen.getByRole('button', { name: 'All categories' }));
    expect(within(screen.getByTestId('all-categories')).getAllByRole('button')).toHaveLength(7);
    fireEvent.press(screen.getByRole('button', { name: /^Travel/ }));
    expect(navigate).toHaveBeenCalledWith('Transactions', {
      filters: expect.objectContaining({ categoryId: categoryId(7), dateFrom: '2026-11-01', dateTo: '2026-11-30' }),
    });
  });

  it('chooses with the first tap and opens the payments with the second', () => {
    show();
    fireEvent.press(part(/^Groceries/));
    says('Groceries ₹14,820, 10% of what came in, after ₹380 back.');
    expect(part(/^Groceries/)).toBeSelected();
    expect(navigate).not.toHaveBeenCalled();
    expectHaptics({ selection: 1 });
    fireEvent.press(part(/^Groceries/));
    expect(navigate).toHaveBeenCalledWith('Transactions', {
      filters: {
        categoryId: categoryId(2), categoryName: 'Groceries', dateFrom: '2026-11-01', dateTo: '2026-11-30',
        label: 'Groceries · Nov 2026', nonce: expect.any(Number),
      },
    });
    expect(trackNavigation).toHaveBeenCalledWith('transactions', 'contextual');
    expect(part(/^Groceries/)).toBeSelected();
    expectHaptics({ selection: 1 });
  });

  it('gives a screen reader the same payments as a button', () => {
    show({ selectedKey: categoryId(1) });
    fireEvent.press(within(detail()).getByRole('button', { name: 'See payments' }));
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('chooses the part of the bar that was touched', () => {
    show();
    const bar = screen.getByTestId('flow-bar', { includeHiddenElements: true });
    fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 300, height: 52, x: 0, y: 0 } } });
    fireEvent.press(bar, { nativeEvent: { locationX: 5 } });
    expect(part(/^Rent/)).toBeSelected();
    fireEvent.press(bar, { nativeEvent: { locationX: 299 } });
    expect(part(/^Left over/)).toBeSelected();
  });

  it('opens nothing for Left over, Invested and The rest: a second tap lets go', () => {
    show();
    fireEvent.press(part(/^Left over/));
    says('Left over ₹46,446, 32% of what came in. Not your bank balance.');
    expect(within(detail()).queryByRole('button')).toBeNull();
    fireEvent.press(part(/^Left over/));
    expect(part(/^Left over/)).not.toBeSelected();
    fireEvent.press(part(/^Invested/));
    says('Moved into investments this month.');
    fireEvent.press(part(/^The rest/));
    fireEvent.press(within(detail()).getByRole('button', { name: "See what's in it" }));
    expect(screen.getByTestId('all-categories')).toBeOnTheScreen();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('sends Uncategorized to Sort them only when something is waiting', () => {
    const flow = flowOf({ result: 'NO_INCOME', shown: { expense: 5000 }, categories: [categoryOf(1, 'Rent', 3000), { ...categoryOf(2, 'Uncategorized', 2000), id: null }] });
    const { unmount } = show({ flow, toSort: 2 });
    fireEvent.press(part(/^Uncategorized/));
    fireEvent.press(within(detail()).getByRole('button', { name: 'Sort them' }));
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'CategoryReview', initial: false });
    unmount();
    show({ flow, toSort: 0 });
    fireEvent.press(part(/^Uncategorized/));
    expect(within(detail()).queryByRole('button')).toBeNull();
  });

  it('tells two categories of the same name apart', () => {
    show({ flow: flowOf({ result: 'NO_INCOME', shown: { expense: 500 }, categories: [categoryOf(1, 'Gifts', 300), categoryOf(2, 'Gifts', 200)] }) });
    fireEvent.press(part(/^Gifts, ₹200/));
    expect(part(/^Gifts, ₹200/)).toBeSelected();
    expect(part(/^Gifts, ₹300/)).not.toBeSelected();
    fireEvent.press(part(/^Gifts, ₹200/));
    expect(navigate.mock.calls[0][1].filters.categoryId).toBe(categoryId(2));
  });

  it('marks where income ends and says how far over it went', () => {
    const { unmount } = show({ flow: flowOf({ ...november, result: 'OVERSPENT', shown: { income: 60000, expense: 78554, kept: -18554, leftOver: -18554 } }) });
    expect(screen.getByText('Income ₹60,000')).toBeOnTheScreen();
    expect(screen.getByText('₹18,554 over')).toBeOnTheScreen();
    unmount();
    show({ flow: flowOf({ ...november, result: 'OVERSPENT_AT_LEAST', shown: { income: 50000, expense: 78554, uncounted: 10000, kept: -28554, leftOver: -28554 } }) });
    expect(screen.getByText('At least ₹18,554 over')).toBeOnTheScreen();
  });

  it('puts what was kept over its two parts, and says at least when money is waiting', () => {
    const { unmount } = show();
    expect(screen.getByText('Kept ₹66,446')).toBeOnTheScreen();
    unmount();
    show({ flow: flowOf({ ...november, result: 'KEPT_AT_LEAST', shown: { ...november.shown, uncounted: 5000 } }) });
    expect(screen.getByText('At least ₹66,446 kept')).toBeOnTheScreen();
    expect(screen.queryByText(/% of what came in/)).toBeNull();
  });

  it.each([1, 3.1])('keeps ₹12,34,56,789 whole beside a 40-letter name at text size %s', (fontScale) => {
    textSize(fontScale);
    const name = 'Everything for the new house and garden!';
    show({ flow: flowOf({ result: 'NO_INCOME', shown: { expense: 123456789 }, categories: [categoryOf(1, name, 123456789)] }) });
    const row = part(/^Everything/);
    const amount = within(row).getByText('₹12,34,56,789');
    expect(amount.props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
    expect(within(row).getByText(name).props.numberOfLines).toBe(fontScale > 1 ? 2 : 1);
    expect(StyleSheet.flatten(row.props.style).width).toBe(fontScale > 1 ? '100%' : '33.33%');
  });

  it('gives every button at least 44 points each way', () => {
    show({ selectedKey: categoryId(1), flow: flowOf({ ...november, shown: { ...november.shown, uncounted: 10 }, result: 'KEPT_AT_LEAST' }) });
    fireEvent.press(screen.getByRole('button', { name: 'All categories' }));
    for (const b of screen.getAllByRole('button')) {
      const s = StyleSheet.flatten(b.props.style);
      expect(s.minHeight).toBeGreaterThanOrEqual(44);
    }
  });

  it('counts the amounts up once, and never for a screen reader', () => {
    jest.useFakeTimers();
    try {
      const { rerender, unmount } = render(<MoneyFlowHero {...base} firstLoad />);
      const sentence = screen.getByTestId('flow-sentence');
      expect(sentence.props.accessibilityLabel).toBe(headline(november));
      const [first] = screen.getAllByTestId('count-up', { includeHiddenElements: true });
      expect(first.props.defaultValue).toBe('₹0');
      act(() => { jest.advanceTimersByTime(590); });
      expect(sentence.props.accessibilityLabel).toBe(headline(november));
      act(() => { jest.advanceTimersByTime(200); });
      expect(screen.queryByTestId('count-up', { includeHiddenElements: true })).toBeNull();
      rerender(<MoneyFlowHero {...base} firstLoad month="2026-10" flow={october} />);
      expect(screen.queryByTestId('count-up', { includeHiddenElements: true })).toBeNull();
      unmount();
      render(<MoneyFlowHero {...base} />);
      expect(screen.queryByTestId('count-up', { includeHiddenElements: true })).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('slides the same bar to another month instead of drawing a new one', () => {
    jest.useFakeTimers();
    try {
      const { rerender } = render(<MoneyFlowHero {...base} />);
      const styleOf = getAnimatedStyle as unknown as (node: ReactTestInstance) => { flexGrow: number };
      const rent = () => styleOf(within(screen.getByTestId('flow-bar', hidden)).getAllByTestId('flow-part', hidden)[0]).flexGrow;
      const bar = rent();
      rerender(<MoneyFlowHero {...base} month="2026-10" flow={october} />);
      expect(rent()).toBeCloseTo(bar);
      act(() => { jest.advanceTimersByTime(600); });
      expect(rent()).not.toBeCloseTo(bar);
      expect(screen.getByTestId('flow-sentence').props.accessibilityLabel).toBe(headline(october));
    } finally {
      jest.useRealTimers();
    }
  });

  it('says what the sentence leaves out, with somewhere to go', () => {
    show({
      flow: flowOf({
        ...november, result: 'KEPT_AT_LEAST', uncountedReason: 'PERSON_INFLOW', shown: { ...november.shown, uncounted: 80000 },
        reach: reachOf({ code: 'STATEMENTS_MISSING', behind: [{ accountId: 'a', name: 'Sample Card', through: '2026-11-10' }] }),
      }),
    });
    expect(screen.getByText("₹80,000 more came in and isn't counted yet. Mostly money received from people.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Tell us what it is' }));
    expect(navigate).toHaveBeenLastCalledWith('More', { screen: 'MoneyReview', params: { start: '2026-11-01', end: '2026-11-30' }, initial: false });
    expect(screen.getByText("Sample Card's statements stop on 10 Nov. These figures may change.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Import it' }));
    expect(navigate).toHaveBeenLastCalledWith('Import');
  });

  it('explains how it is worked out', () => {
    show();
    const how = screen.getByRole('button', { name: 'How this is worked out' });
    expect(how).toBeCollapsed();
    fireEvent.press(how);
    expect(how).toBeExpanded();
    expect(screen.getByText(/We don't trace whether this month's income paid for an investment\./)).toBeOnTheScreen();
  });

  it('holds no figures while a month loads', () => {
    show({ status: 'loading', flow: null });
    expect(screen.getByLabelText('Loading November 2026')).toBeOnTheScreen();
    expect(screen.queryByText(/₹/)).toBeNull();
  });

  it('says so when nothing could be loaded, and tries again', () => {
    const onRetry = jest.fn();
    show({ status: 'failed', flow: null, onRetry });
    expect(screen.getByText("We couldn't load your money flow.")).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('gives income and expenses plainly when there is no money flow, or one it does not know', () => {
    const { unmount } = show({ flow: null, plain: { income: 145000.4, expense: 78554 } });
    expect(screen.getByText('₹1,45,000')).toBeOnTheScreen();
    expect(screen.getByText('₹78,554')).toBeOnTheScreen();
    expect(screen.queryByTestId('flow-sentence')).toBeNull();
    unmount();
    show({ flow: flowOf({ ...november, result: 'ADDED_LATER' as never }) });
    expect(screen.getByText('₹78,554')).toBeOnTheScreen();
    expect(screen.queryByTestId('flow-list')).toBeNull();
  });
});

describe('Ask Fyn', () => {
  it('is asked about the month, and about the category that is chosen', () => {
    const onAskFyn = jest.fn();
    show({ onAskFyn });
    fireEvent.press(screen.getByRole('button', { name: 'Ask Fyn about November' }));
    expect(onAskFyn).toHaveBeenLastCalledWith({ text: 'How much did I spend in November 2026?', lookup: 'SPENDING', categories: [], from: '2026-11', to: '2026-11' });
    const first = november.categories[0];
    fireEvent.press(part(new RegExp(`^${first.name}`)));
    fireEvent.press(screen.getByRole('button', { name: `Ask Fyn about ${first.name}` }));
    expect(onAskFyn).toHaveBeenLastCalledWith(expect.objectContaining({ text: `How much went to ${first.name} in November 2026?`, categories: [first.name] }));
  });
  it('is not offered while it is off', () => {
    show();
    expect(screen.queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
  });
});
