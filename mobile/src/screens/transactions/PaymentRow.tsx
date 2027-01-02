import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CategoryOption } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { MerchantLogo } from '../../components/MerchantLogo';
import { useStacked } from '../../components/sheet/SheetParts';
import { isPerson, rowWords } from '../../lib/ledgerRow';
import { rowSpokenLabel, rowTitle } from '../../lib/ledgerRows';
import { rupees } from '../../lib/rupees';
import { WHOLE_AMOUNT } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Transaction } from '../../types';

const ACTIONS = [{ name: 'category', label: 'Change category' }, { name: 'delete', label: 'Delete' }];

/** The logo of the shop, its initials, or a person, whose name is never looked up as a brand. */
export function PayeeMark({ transaction: t, size }: { transaction: Transaction; size: number }) {
  const c = useTheme();
  if (!isPerson(t)) return <MerchantLogo merchant={rowTitle(t)} domain={t.logoDomain} size={size} />;
  return (
    <View testID={`person-${t.id}`} style={[styles.person, { width: size, height: size, backgroundColor: withAlpha(c.ink, 0.08) }]}>
      <Ionicons name="person" size={Math.round(size / 2)} color={c.ink} />
    </View>
  );
}

/** One payment. Memoised: a new page, or another row's change, does not draw it again. */
export const PaymentRow = memo(function PaymentRow({ transaction: t, category, accountName, share, deleting = false, onOpen, onCategory, onDelete }: {
  transaction: Transaction; category: CategoryOption | undefined; accountName: string | undefined;
  /** The person's own part of a shared bill. */
  share: number | undefined;
  deleting?: boolean;
  /** These three stay the same between renders. */
  onOpen: (t: Transaction) => void; onCategory: (t: Transaction) => void; onDelete: (t: Transaction) => void;
}) {
  const c = useTheme();
  const stacked = useStacked();
  const received = t.type === 'INCOME';
  const words = [...rowWords(t), ...(share === undefined ? [] : [{ word: `Your share ${rupees(share)}`, ask: false }])];
  const amount = deleting ? <ActivityIndicator testID={`row-deleting-${t.id}`} size="small" color={c.muted} /> : (
    <Text {...WHOLE_AMOUNT} style={[typography.numberS, { color: received ? c.successInk : c.dangerInk }]}>{received ? '+' : '-'}{rupees(t.amount)}</Text>
  );

  return (
    <Pressable
      testID={`payment-${t.id}`} onPress={() => onOpen(t)} onLongPress={deleting ? undefined : () => onDelete(t)} android_ripple={{ color: c.border }}
      // One element to a screen reader: what its tile and a long press do are its actions.
      accessibilityRole="button" accessibilityLabel={rowSpokenLabel(t, { account: accountName, share })} accessibilityHint="Opens transaction details"
      accessibilityActions={deleting ? undefined : ACTIONS} onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'category' ? onCategory(t) : e.nativeEvent.actionName === 'delete' && onDelete(t))}
      style={styles.row}
    >
      {stacked ? null : <PayeeMark transaction={t} size={36} />}
      <View testID={`words-${t.id}`} style={styles.words}>
        <Text style={[typography.labelM, { color: c.ink }]} numberOfLines={stacked ? undefined : 1}>{rowTitle(t)}</Text>
        <Text style={[typography.bodyS, { color: c.mutedInk }]} numberOfLines={stacked ? undefined : 1}>
          {words.length
            ? words.map((w, i) => <Text key={w.word} style={w.ask && { color: c.warningInk }}>{i ? ', ' : ''}{w.word}</Text>)
            : t.categoryName || 'No category'}
          {accountName ? `, ${accountName}` : ''}
        </Text>
        {stacked ? amount : null}
      </View>
      {stacked ? null : amount}
      <Pressable
        testID={`category-of-${t.id}`} onPress={() => onCategory(t)} accessible={false} importantForAccessibility="no" hitSlop={{ top: 4, bottom: 4, left: 2, right: spacing.ms }}
        style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
      >
        <CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={32} />
      </Pressable>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 60, paddingVertical: spacing.sm },
  person: { borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  words: { flex: 1 },
  tile: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginHorizontal: -6 },
  pressed: { opacity: 0.6 },
});
