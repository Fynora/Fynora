import { memo } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { CategoryOption, SummaryBucket } from '../../api/endpoints';
import { useGlassSurfaceStyle } from '../../components/GlassSurface';
import type { DayPiece } from '../../lib/ledgerRows';
import type { LedgerView } from '../../lib/ledgerView';
import { rupees, signedRupees } from '../../lib/rupees';
import { radius, shadows, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { PaymentRow } from './PaymentRow';

function dayWords(total: SummaryBucket | undefined, type: LedgerView['type']): string | null {
  if (!total) return null;
  return [
    type !== 'INCOME' && total.spending !== 0 && `${signedRupees(total.spending)} spent`,
    type !== 'EXPENSE' && total.received > 0 && `${rupees(total.received)} received`,
  ].filter(Boolean).join(', ') || null;
}

/**
 * One piece of a day: its heading, on the first, and the card with its rows. The pieces of a long day draw as
 * one card: only the first has the rounded top, and only the last the rounded bottom and the shadow.
 */
export const PaymentDay = memo(function PaymentDay({ piece, total, type, categories, accounts, others, deletingId, onOpen, onCategory, onDelete }: {
  piece: DayPiece;
  /** What the day adds up to, from the server. Undefined while it loads, and when that failed. */
  total: SummaryBucket | undefined;
  type: LedgerView['type'];
  categories: Map<string, CategoryOption>;
  /** The accounts' names. */
  accounts: Map<string, string>;
  /** The others' part of each shared bill. */
  others: Record<string, number>;
  deletingId: string | null;
  onOpen: (t: Transaction) => void;
  onCategory: (t: Transaction) => void;
  onDelete: (t: Transaction) => void;
}) {
  const c = useTheme();
  const glass = useGlassSurfaceStyle();
  const words = dayWords(total, type);
  return (
    <View>
      {piece.heading !== null ? (
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[typography.labelM, { color: c.ink }]}>{piece.heading}</Text>
          {words ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{words}</Text> : null}
        </View>
      ) : null}
      <View
        testID={`day-card-${piece.key}`}
        style={[
          styles.card, glass, piece.first ? styles.top : styles.joinAbove, piece.last ? styles.bottom : styles.joinBelow,
          // A box shadow on both: Android's elevation showed through the see-through card as a grey rim.
          piece.last && styles.shadow,
          // Keeps a row's ripple inside the corners. Not on iOS, where clipping removes the shadow.
          Platform.OS === 'android' && styles.clip,
        ]}
      >
        {piece.rows.map((t, i) => (
          <View key={t.id} style={(i > 0 || !piece.first) && [styles.divider, { borderTopColor: c.border }]}>
            <PaymentRow
              transaction={t} category={categories.get(t.categoryId)} accountName={accounts.get(t.accountId)}
              share={others[t.id] ? Math.max(0, Math.abs(t.amount) - others[t.id]) : undefined}
              deleting={deletingId === t.id} onOpen={onOpen} onCategory={onCategory} onDelete={onDelete}
            />
          </View>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  heading: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: spacing.ms,
    paddingTop: spacing.md, paddingBottom: spacing.sm, paddingHorizontal: spacing.xs,
  },
  card: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.ms, paddingVertical: 2 },
  top: { borderTopLeftRadius: radius.xxl, borderTopRightRadius: radius.xxl },
  bottom: { borderBottomLeftRadius: radius.xxl, borderBottomRightRadius: radius.xxl },
  joinAbove: { borderTopWidth: 0, paddingTop: 0 },
  joinBelow: { borderBottomWidth: 0, paddingBottom: 0 },
  shadow: { boxShadow: shadows.card },
  clip: { overflow: 'hidden' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth },
});
