import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { monthDateRange, monthYearLabel } from '../../lib/format';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList } from '../../navigation/types';

/** Where the dashboard's rows and buttons lead. Every one is counted, as any way into a screen is. */
export function useDashboardLinks() {
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  return {
    categoryPayments(category: { id: string; name: string }, month: string) {
      trackNavigation('transactions', 'contextual');
      navigation.navigate('Transactions', {
        filters: {
          categoryId: category.id, categoryName: category.name, ...monthDateRange(month),
          label: `${category.name} · ${monthYearLabel(month)}`, nonce: Date.now(),
        },
      });
    },
    monthPayments(month: string) {
      trackNavigation('transactions', 'contextual');
      navigation.navigate('Transactions', { filters: { ...monthDateRange(month), label: monthYearLabel(month), nonce: Date.now() } });
    },
    moneyReview(month: string) {
      trackNavigation('money-review', 'contextual');
      const { dateFrom, dateTo } = monthDateRange(month);
      navigation.navigate('More', { screen: 'MoneyReview', params: { start: dateFrom, end: dateTo }, initial: false });
    },
    categoryReview() {
      trackNavigation('review-categories', 'contextual');
      navigation.navigate('More', { screen: 'CategoryReview', initial: false });
    },
    importStatement() {
      trackNavigation('import-statement', 'contextual');
      navigation.navigate('Import');
    },
    /** Straight into checking a statement that has been read. */
    finishChecking(sessionId: string) {
      trackNavigation('import-statement', 'contextual');
      navigation.navigate('Import', { resume: { sessionId, nonce: Date.now() } });
    },
    /** The uploads that are not finished: how far each is, its reason, and where its password goes. */
    unfinishedUploads() {
      trackNavigation('statement-history', 'contextual');
      navigation.navigate('More', { screen: 'Statements', params: { openUploads: Date.now() }, initial: false });
    },
    insights() {
      trackNavigation('insights', 'contextual');
      navigation.navigate('Insights');
    },
    accounts() {
      trackNavigation('accounts', 'contextual');
      navigation.navigate('More', { screen: 'Accounts', initial: false });
    },
    /** One account, open. */
    account(id: string) {
      trackNavigation('accounts', 'contextual');
      navigation.navigate('More', { screen: 'Accounts', params: { accountId: id, nonce: Date.now() }, initial: false });
    },
    budgets() {
      trackNavigation('budgets', 'contextual');
      navigation.navigate('More', { screen: 'Budgets', initial: false });
    },
    goals() {
      trackNavigation('goals', 'contextual');
      navigation.navigate('More', { screen: 'Goals', initial: false });
    },
  };
}
