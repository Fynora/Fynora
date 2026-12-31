import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet, Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useNavigation } from '@react-navigation/native';
import { accountsApi, budgetsApi, goalsApi } from '../../api/endpoints';
import { trackNavigation } from '../../lib/trackNavigation';
import type { DashboardSummary } from '../../types';
import { TodayPart } from './TodayPart';

jest.mock('../../api/endpoints', () => ({
  accountsApi: { list: jest.fn() }, budgetsApi: { list: jest.fn() }, goalsApi: { list: jest.fn() },
}));
jest.mock('../../lib/trackNavigation', () => ({ trackNavigation: jest.fn() }));
// eslint-disable-next-line react-hooks/rules-of-hooks -- the test setup's stand-in: one plain object, not a hook
const navigate = useNavigation().navigate as jest.Mock;
const accounts = accountsApi.list as jest.Mock;
const budgets = budgetsApi.list as jest.Mock;
const goals = goalsApi.list as jest.Mock;

const bank = { id: 'x', officialName: 'X Bank', shortName: 'X', colorHex: '#123456', initials: 'XB', websiteUrl: null };
const account = (id: string, over: object = {}) =>
  ({ id, name: `Account ${id}`, accountType: 'SAVINGS', balance: 1000, bank, accountNumberMasked: 'XX1234', ...over });
const summary = {
  netWorth: 358790.4, cardsWithUnknownAmountOwed: 0, healthScoreAvailable: true, healthScore: 76, healthLabel: 'Good', healthScoreDeltaVsLastMonth: 3,
  healthSparkline: [], healthBreakdown: { 'Savings rate': 90, 'Debt Score': 80, 'Emergency Fund': 40, 'Spend Consistency': 70, 'Cash Flow Stability': null },
  healthBreakdownDetail: { 'Savings rate': 'You keep 30%.', 'Debt Score': 'Low.', 'Emergency Fund': '2 months.', 'Spend Consistency': 'Steady.', 'Cash Flow Stability': 'Needs 3 months.' },
  healthTopOpportunityFactor: 'Emergency Fund', healthTopOpportunityPotentialGain: 8, healthScoreTransactionCount: 40, healthScoreMinTransactions: 10,
} as unknown as DashboardSummary;

async function show(over: Partial<DashboardSummary> = {}, hasTransactions = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TodayPart summary={{ ...summary, ...over }} hasTransactions={hasTransactions} needsYou={<Text>the list</Text>} />
    </QueryClientProvider>);
  await waitFor(() => expect(goals).toHaveBeenCalled());
}

beforeEach(() => {
  navigate.mockClear();
  jest.useFakeTimers({ now: new Date(2026, 11, 1, 0, 30), doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  accounts.mockReset().mockResolvedValue([account('1'), account('2', { accountType: 'CREDIT_CARD', balance: 38260 }), account('3', { accountType: 'INVESTMENT' })]);
  budgets.mockReset().mockResolvedValue([{ id: 'b', categoryName: 'Dining', monthlyLimit: 1000, spentThisMonth: 1500 }]);
  goals.mockReset().mockResolvedValue([{ id: 'g', name: 'Trip', targetAmount: 100, currentAmount: 120 }]);
});
afterEach(() => jest.useRealTimers());

describe('TodayPart', () => {
  it("names today's date and the budget month, half an hour into a new month too", async () => {
    await show();
    expect(screen.getByRole('header', { name: 'Where you stand today' })).toBeOnTheScreen();
    expect(screen.getByText("1 December 2026. Doesn't change with the month above.")).toBeOnTheScreen();
    expect(await screen.findByRole('header', { name: "December's budgets, and goals" })).toBeOnTheScreen();
  });

  it('gives net worth, what is owed on cards, and the accounts', async () => {
    await show();
    expect(await screen.findByText('After ₹38,260 owed on cards')).toBeOnTheScreen();
    expect(screen.getByText('₹3,58,790')).toBeOnTheScreen();
    expect(screen.getByText('Account 1')).toBeOnTheScreen();
    expect(screen.queryByText('Account 3')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'See all accounts' }));
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'Accounts', initial: false });
  });

  it('says when a card is left out, and offers to add what is owed', async () => {
    accounts.mockResolvedValue([account('2', { accountType: 'CREDIT_CARD', balance: 0, amountOwedKnown: false })]);
    await show({ cardsWithUnknownAmountOwed: 1 });
    expect(await screen.findByText("Leaves out 1 card whose amount owed isn't known.")).toBeOnTheScreen();
    expect(await screen.findByRole('button', { name: 'Add it' })).toBeOnTheScreen();
  });

  it('shows no figure for a bank account, wallet or card whose balance is not known', async () => {
    const unknown = { balance: 4321, balanceSource: 'NOT_KNOWN' };
    accounts.mockResolvedValue([
      account('1', unknown), account('2', { ...unknown, accountType: 'WALLET' }), account('3', { ...unknown, accountType: 'CREDIT_CARD' }),
      account('4', { balance: 0, balanceSource: 'TYPED' }),
    ]);
    await show({ accountsWithUnknownBalance: 2, cardsWithUnknownAmountOwed: 1 });
    expect(await screen.findAllByText('Balance not known')).toHaveLength(2);
    expect(screen.getByText('Amount owed not known')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Add it' }).map((b) => b.props.accessibilityHint))
      .toEqual(['Opens Account 1', 'Opens Account 2', 'Opens Account 3']);
    expect(screen.getByText("Leaves out 2 accounts and 1 card whose balance isn't known.")).toBeOnTheScreen();
    expect(screen.getByText('₹0')).toBeOnTheScreen();
    expect(screen.queryByText(/4,321/)).toBeNull();
  });

  it.each(['SAVINGS', 'WALLET', 'CREDIT_CARD'])('"Add it" opens that account in Accounts, each time it is pressed (%s)', async (accountType) => {
    const now = jest.spyOn(Date, 'now');
    accounts.mockResolvedValue([account('1'), account('2', { accountType, balance: 0, balanceSource: 'NOT_KNOWN' })]);
    await show();
    const add = await screen.findByRole('button', { name: 'Add it' });
    for (const nonce of [11, 12]) {
      now.mockReturnValue(nonce);
      fireEvent.press(add);
      expect(navigate).toHaveBeenLastCalledWith('More', { screen: 'Accounts', params: { accountId: '2', nonce }, initial: false });
    }
    now.mockRestore();
    expect(trackNavigation).toHaveBeenLastCalledWith('accounts', 'contextual');
  });

  // On one line, the words and "Add it" cut the card's own name to "Re...". At large text the row stacks by itself.
  it.each([[1, 'column'], [2, 'row']] as const)('at text size %s puts "Add it" in a %s with the words', async (fontScale, flexDirection) => {
    const size = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale });
    accounts.mockResolvedValue([account('3', { accountType: 'CREDIT_CARD', balanceSource: 'NOT_KNOWN' })]);
    await show();
    expect(await screen.findByTestId('balance-not-known')).toHaveStyle({ flexDirection });
    size.mockRestore();
  });

  it('keeps the real share of a budget or goal past 100%', async () => {
    await show();
    expect(await screen.findByText('150%')).toBeOnTheScreen();
    expect(await screen.findByText('120%')).toBeOnTheScreen();
  });

  it('does not call a goal full before it is', async () => {
    goals.mockResolvedValue([{ id: 'g', name: 'Trip', targetAmount: 100000, currentAmount: 99700 }]);
    await show();
    expect(await screen.findByText('99%')).toBeOnTheScreen();
    expect(screen.queryByText('100%')).toBeNull();
  });

  it('shows the three budgets closest to their limit, the closest first', async () => {
    budgets.mockResolvedValue([
      { id: '1', categoryName: 'Rent', monthlyLimit: 40000, spentThisMonth: 20000 }, { id: '2', categoryName: 'Fuel', monthlyLimit: 3000, spentThisMonth: 900 },
      { id: '3', categoryName: 'Gifts', monthlyLimit: 1000, spentThisMonth: 0 }, { id: '4', categoryName: 'Dining', monthlyLimit: 1000, spentThisMonth: 990 },
    ]);
    await show();
    await screen.findByText('Dining');
    expect(screen.getAllByText(/^(Rent|Fuel|Gifts|Dining)$/).map((e) => e.props.children)).toEqual(['Dining', 'Rent', 'Fuel']);
  });

  it('one section failing leaves the others, with its own Try again', async () => {
    budgets.mockRejectedValueOnce(new Error('down'));
    await show();
    expect(await screen.findByText("We couldn't load your budgets.")).toBeOnTheScreen();
    expect(await screen.findByText('Account 1')).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Dining')).toBeOnTheScreen();
  });

  it('opens all five health factors, with Create goal', async () => {
    await show();
    expect(screen.getByText('76')).toBeOnTheScreen();
    expect(screen.getByText('up 3 since your last score')).toBeOnTheScreen();
    const details = screen.getByRole('button', { name: 'See details' });
    expect(details).toBeCollapsed();
    fireEvent.press(details);
    for (const name of Object.keys(summary.healthBreakdown)) expect(screen.getByTestId(`health-factor-${name}`)).toBeOnTheScreen();
    expect(within(screen.getByTestId('health-factor-Cash Flow Stability')).getByText('Not enough data yet')).toBeOnTheScreen();
    expect(screen.getByText(/emergency fund is the biggest opportunity/)).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Create goal' }));
    expect(navigate).toHaveBeenCalledWith('More', { screen: 'Goals', initial: false });
  });

  it('shows how far the score is from its first reading, and no score without transactions', async () => {
    await show({ healthScoreAvailable: false, healthScore: null, healthScoreTransactionCount: 4 });
    expect(screen.getByText('4 of 10 transactions')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'See details' })).toBeNull();
    screen.unmount();
    await show({}, false);
    expect(await screen.findByText('Account 1')).toBeOnTheScreen();
    expect(screen.queryByText('Financial health')).toBeNull();
  });

  it('gives every button at least 44 points', async () => {
    await show();
    await screen.findByText('Dining');
    for (const b of screen.getAllByRole('button')) expect(StyleSheet.flatten(b.props.style).minHeight).toBeGreaterThanOrEqual(44);
  });
});
