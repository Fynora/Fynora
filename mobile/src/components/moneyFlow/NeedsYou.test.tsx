import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Pressable, StyleSheet, Text } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import { statementRefreshApi, transactionsApi } from '../../api/endpoints';
import { expectHaptics } from '../../test/haptics';
import type { NeedsYouAction, NeedsYouKind } from '../../types';
import { NeedsYou, NeedsYouButton, useNeedsYou } from './NeedsYou';

jest.mock('../../api/endpoints', () => ({
  statementRefreshApi: { overview: jest.fn(), applyAll: jest.fn(), refreshOne: jest.fn(), run: jest.fn() },
  transactionsApi: { confirmNotDuplicate: jest.fn() },
}));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
const overviewApi = statementRefreshApi.overview as jest.Mock;
const confirm = transactionsApi.confirmNotDuplicate as jest.Mock;

const action = (kind: NeedsYouKind, over: Partial<NeedsYouAction> = {}): NeedsYouAction =>
  ({ kind, count: 1, name: null, date: null, amount: null, targetId: null, ...over });
const SIX = [
  action('CARD_BILL', { count: 2, name: 'HDFC Card', date: '2026-12-18', amount: 12340 }),
  action('LOW_BALANCE', { name: 'Salary account', amount: 812 }),
  action('BUDGET_REACHED', { name: 'Dining', amount: 500 }),
  action('PAYMENTS_TO_SORT', { count: 5 }),
  action('DUPLICATES', { count: 3 }),
  action('STATEMENT', { name: 'SBI Savings', date: '2026-11-10' }),
];
// The server's merchant is lower case and stripped of punctuation.
const DUPLICATES = [
  { transactionId: 'd1', date: '2026-11-20', merchant: 'corner cafe', amount: 420 },
  { transactionId: 'd2', date: '2026-11-21', merchant: 'fresh basket', amount: 99 },
];
const pending = (id: string) => ({ statementImportId: id, fileName: `${id}.pdf`, accountName: null, periodStart: null, periodEnd: null });
const overview = (updatable: number, locked = 0) => ({
  enabled: true, savePasswordAvailable: false,
  updatable: Array.from({ length: updatable }, (_, i) => pending(`u${i}`)),
  needsPassword: Array.from({ length: locked }, (_, i) => pending(`l${i}`)),
});

const textOf = (node: ReactTestInstance | string): string => typeof node === 'string' ? node : node.children.map(textOf).join('');

function Page({ actions }: { actions: NeedsYouAction[] | undefined }) {
  const [list, setList] = useState(actions);
  const needs = useNeedsYou(list);
  return (
    <>
      <NeedsYouButton count={needs.count} onPress={() => {}} />
      <NeedsYou rows={needs.rows} count={needs.count} duplicates={DUPLICATES} duplicateCount={3} />
      <Pressable accessibilityRole="button" style={{ minHeight: 44 }} onPress={() => setList((l) => l?.slice(1))}><Text>settle the first</Text></Pressable>
    </>
  );
}
async function show(actions: NeedsYouAction[] | undefined) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated = jest.spyOn(client, 'invalidateQueries');
  render(<QueryClientProvider client={client}><Page actions={actions} /></QueryClientProvider>);
  await waitFor(() => expect(client.getQueryState(['statement-refresh-overview'])?.status).toBe('success'));
  await act(async () => {});
  return invalidated;
}
const rows = () => screen.queryAllByTestId(/^needs-you-/);
const kinds = () => rows().map((r) => String(r.props.testID).replace('needs-you-', ''));

beforeEach(() => {
  navigate.mockClear();
  overviewApi.mockReset().mockResolvedValue({ enabled: false, updatable: [], needsPassword: [], savePasswordAvailable: false });
  confirm.mockReset().mockResolvedValue(undefined);
});

describe('NeedsYou', () => {
  it('says each kind in one line, in the order the server sent, all of them', async () => {
    await show(SIX);
    expect(kinds()).toEqual(SIX.map((a) => a.kind));
    expect(rows().map(textOf)).toEqual([
      '2 card bills due, first on 18 DecHDFC Card, ₹12,340 owedOpen cards',
      'Salary account is running low₹812 leftOpen account',
      'Dining budget reached₹500 over its limitView budget',
      '5 payments need a categorySort them',
      '3 possible duplicatesLeft out of your totalsReview',
      'SBI Savings statements stop on 10 NovImport',
    ]);
    expect(screen.getByRole('button', { name: '6 need you' })).toBeOnTheScreen();
  });

  it('says one, several, an unknown amount and a gap with no account in their own words', async () => {
    await show([
      action('CARD_BILL', { name: 'HDFC Card', date: '2026-12-18' }), action('LOW_BALANCE', { count: 2, name: 'Wallet', amount: -50 }),
      action('BUDGET_REACHED', { count: 2, name: 'Dining', amount: 0 }), action('PAYMENTS_TO_SORT'), action('DUPLICATES'), action('STATEMENT'),
    ]);
    expect(rows().map(textOf)).toEqual([
      'HDFC Card bill due 18 DecOpen card',
      '2 accounts are running lowLowest: Wallet, -₹50Open accounts',
      '2 budgets reachedDiningView budgets',
      '1 payment needs a categorySort it',
      '1 possible duplicateLeft out of your totalsReview',
      'A statement is missingImport',
    ]);
  });

  it('leads each row to where it is settled', async () => {
    await show(SIX);
    for (const [name, ...to] of [
      ['Open cards', 'More', { screen: 'Accounts', initial: false }], ['Open account', 'More', { screen: 'Accounts', initial: false }],
      ['View budget', 'More', { screen: 'Budgets', initial: false }], ['Sort them', 'More', { screen: 'CategoryReview', initial: false }], ['Import', 'Import'],
    ] as const) {
      fireEvent.press(screen.getByRole('button', { name }));
      expect(navigate).toHaveBeenLastCalledWith(...to);
    }
  });

  it('closes a settled row over a moment, out of reach while it goes', async () => {
    await show(SIX);
    fireEvent.press(screen.getByText('settle the first'));
    expect(screen.getByRole('button', { name: '5 need you' })).toBeOnTheScreen();
    const going = screen.getByTestId('needs-you-CARD_BILL', { includeHiddenElements: true });
    expect(going.props).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
    await waitFor(() => expect(screen.queryByTestId('needs-you-CARD_BILL', { includeHiddenElements: true })).not.toBeOnTheScreen());
    expect(kinds()).toHaveLength(5);
  });

  it('skips a kind a newer server added, and says nothing when the server sent no list', async () => {
    await show([action('ADDED_LATER' as NeedsYouKind), action('PAYMENTS_TO_SORT')]);
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole('button', { name: '1 needs you' })).toBeOnTheScreen();
    screen.unmount();
    await show(undefined);
    expect(screen.queryByRole('header', { name: 'Needs you' })).toBeNull();
  });

  it('says when nothing is waiting', async () => {
    await show([]);
    expect(screen.getByText('Nothing needs you right now.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'All clear' })).toBeOnTheScreen();
  });

  it('opens duplicates in place, with Not a duplicate', async () => {
    const invalidated = await show([action('DUPLICATES', { count: 3 })]);
    const review = screen.getByRole('button', { name: 'Review' });
    expect(review).toBeCollapsed();
    fireEvent.press(review);
    expect(screen.getByText('Corner Cafe')).toBeOnTheScreen();
    expect(screen.getByText('20 Nov, ₹420')).toBeOnTheScreen();
    expect(screen.getByText('and 1 more')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Not a duplicate: Corner Cafe, ₹420' }));
    expect(confirm).toHaveBeenCalledWith('d1');
    await waitFor(() => expect(invalidated).toHaveBeenCalledWith({ queryKey: ['dashboard-summary'] }));
    expectHaptics({ success: 1 });
  });

  it('does not ask again while the new figures are on their way', async () => {
    await show([action('DUPLICATES', { count: 2 })]);
    fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    fireEvent.press(screen.getByRole('button', { name: 'Not a duplicate: Corner Cafe, ₹420' }));
    const counted = await screen.findByRole('button', { name: 'Counted: Corner Cafe, ₹420' });
    expect(counted).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Not a duplicate: Fresh Basket, ₹99' })).toBeEnabled();
  });

  it('says so when that answer could not be saved', async () => {
    confirm.mockRejectedValue(new Error('down'));
    await show([action('DUPLICATES', { count: 2 })]);
    fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    fireEvent.press(screen.getByRole('button', { name: 'Not a duplicate: Fresh Basket, ₹99' }));
    expect(await screen.findByText("We couldn't update this transaction. Please try again.")).toBeOnTheScreen();
    expectHaptics({ error: 1 });
  });

  it('counts the old-statement refresh with the statement row, and on its own when no statement is missing', async () => {
    overviewApi.mockResolvedValue(overview(2, 1));
    await show([action('STATEMENT', { name: 'SBI Savings', date: '2026-11-10' })]);
    expect(await screen.findByText('An updated reading is ready for 2 of your statements')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: '1 needs you' })).toBeOnTheScreen();
    screen.unmount();
    overviewApi.mockResolvedValue(overview(1));
    await show([]);
    expect(await screen.findByRole('button', { name: '1 needs you' })).toBeOnTheScreen();
    expect(screen.queryByText('Nothing needs you right now.')).toBeNull();
  });

  it('gives every button at least 44 points', async () => {
    await show(SIX);
    fireEvent.press(screen.getByRole('button', { name: 'Review' }));
    for (const b of screen.getAllByRole('button')) expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(within(screen.getByTestId('needs-you-DUPLICATES')).getAllByRole('button')).toHaveLength(3);
  });
});
