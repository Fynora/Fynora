import { StyleSheet, Text, View } from 'react-native';
import { monthLabelLong } from '../../lib/format';
import { rowTitle } from '../../lib/ledgerRows';
import { dayMonth } from '../../lib/personSummary';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import type { LoadStatus } from '../../lib/useMoneyMonth';
import { spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { MerchantLogo } from '../MerchantLogo';
import { rupees } from './rupees';
import { Row, RowsLoading, RowWords, SectionFailed, TextLink } from './Section';
import { useDashboardLinks } from './useDashboardLinks';

/** The chosen month's newest payments. */
export function MonthTransactions({ month, rows, status, retry }: {
  month: string; rows: Transaction[] | undefined; status: LoadStatus; retry: () => void;
}) {
  const c = useTheme();
  const go = useDashboardLinks();
  const largeText = useLargeFontScale();
  const name = monthLabelLong(month).split(' ')[0];

  let body;
  if (!rows) {
    body = status === 'failed'
      ? <SectionFailed text="We couldn't load these transactions." onRetry={retry} />
      : <RowsLoading label="Loading transactions" count={6} icon="lg" />;
  } else if (rows.length === 0) {
    body = <Text style={[typography.bodyM, styles.none, { color: c.mutedInk }]}>No transactions in {name}.</Text>;
  } else {
    body = rows.map((t, i) => {
      const income = t.type === 'INCOME';
      return (
        <Row key={t.id} testID={`month-txn-${t.id}`} first={i === 0} oneStop>
          {largeText ? null : (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <MerchantLogo merchant={t.merchant || rowTitle(t)} domain={t.logoDomain} size={40} />
            </View>
          )}
          <RowWords title={rowTitle(t)} detail={[t.categoryName, dayMonth(t.date)].filter(Boolean).join(', ')} oneLine />
          <Text style={[typography.numberS, { color: income ? c.successInk : c.dangerInk }]}>{income ? '+' : '-'}{rupees(Math.abs(t.amount))}</Text>
        </Row>
      );
    });
  }
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title={`${name}'s transactions`} actionLabel="See all"
        actionAccessibilityLabel={`See all ${name}'s transactions`} onAction={() => go.monthPayments(month)} />
      {body}
      <TextLink label="See upcoming payments" onPress={go.insights} />
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md },
  none: { paddingVertical: spacing.ms },
});
