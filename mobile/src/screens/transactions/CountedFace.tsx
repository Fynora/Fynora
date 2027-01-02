import { StyleSheet, Text, View } from 'react-native';
import type { TransactionSummary } from '../../api/endpoints';
import { rupees } from '../../lib/rupees';
import { spacing, typography, useTheme } from '../../theme';
import type { Chart } from './chart';

/** What the dark card's figures hold and leave out: only what is true of the payments shown, in the web's words. */
export function CountedFace({ figures, chart }: { figures: TransactionSummary | undefined; chart: Chart }) {
  const c = useTheme();
  const { by, out, into, bars, more } = chart;
  const { count, waiting } = figures?.notCounted ?? { count: 0, waiting: 0 };
  const ours = figures?.friendBills ?? 0;
  const lines = [
    count > 0 && `${count.toLocaleString('en-IN')} ${count === 1 ? 'payment is' : 'payments are'} listed but not counted: transfers between your own accounts, investments, duplicates, replaced payments, money lent or paid back, or dates in the future.`,
    "A refund comes off the purchase it was for, in the purchase's month. It is not money received.",
    out && 'A shared bill counts only your share.',
    waiting > 0 && `${rupees(waiting)} received is not counted yet.`,
    out && ours > 0 && `${rupees(ours)} is your part of bills friends paid. No payment in the list shows it.`,
    more && 'Bars show the newest 12 months.',
    out && bars.some((b) => b.parts.some((p) => !p.categoryId)) && 'The grey part of a bar is your other categories.',
    out && into && bars.some((b) => b.received > 0) && `A green dot marks a ${by} money came in.`,
    bars.some((b) => b.cut) && 'A bar with a gap near the top is taller than shown.',
  ].filter((line): line is string => !!line);
  return (
    <View style={styles.lines}>
      {lines.map((line) => <Text key={line} style={[typography.bodyM, { color: c.ink }]}>{line}</Text>)}
    </View>
  );
}

const styles = StyleSheet.create({ lines: { gap: spacing.ms } });
