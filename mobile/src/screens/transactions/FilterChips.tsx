import type { ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CategoryOption } from '../../api/endpoints';
import { useGlassSurfaceStyle } from '../../components/GlassSurface';
import { TextLink } from '../../components/sheet/SheetParts';
import { hapticSelection } from '../../lib/haptics';
import type { LedgerView } from '../../lib/ledgerView';
import { filterNames, type FilterKey } from '../../lib/ledgerWords';
import { spacing, typography, useTheme } from '../../theme';
import type { Account } from '../../types';

/** What taking a filter off changes. */
export const OFF: Record<FilterKey, Partial<LedgerView>> = {
  payee: { payeeOf: undefined, personOf: undefined },
  account: { accountId: undefined },
  category: { categoryId: undefined },
  type: { type: undefined },
  status: { status: undefined },
  review: { needsReview: undefined },
  intl: { international: undefined },
  amount: { amountMin: undefined, amountMax: undefined },
};
/** The ones whose button in the row says that they are on. */
const IN_THE_ROW: readonly FilterKey[] = ['type', 'category', 'account'];
const BEHIND_MORE: readonly FilterKey[] = ['status', 'review', 'intl', 'amount'];

export const accountName = (a: Account) => a.name || a.bank.shortName;

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The filters, in a row that scrolls sideways, and under it the ones that are on and have no button there. */
export function FilterChips({ view, categories, accounts, waiting, payeeName, onFilter, onClear, onOpen, onSort }: {
  view: LedgerView;
  categories: CategoryOption[] | undefined;
  accounts: Account[];
  /** Quick sort's questions. */
  waiting: number;
  payeeName: string | undefined;
  onFilter: (patch: Partial<LedgerView>) => void;
  onClear: () => void;
  onOpen: (face: 'category' | 'account' | 'more') => void;
  onSort: () => void;
}) {
  const account = accounts.find((a) => a.id === view.accountId);
  const on = filterNames(view, {
    payee: payeeName, category: categories?.find((c) => c.id === view.categoryId)?.name, account: account && accountName(account),
  });
  const nameOf = (key: FilterKey) => on.find((f) => f.key === key)?.name;
  const [category, chosenAccount] = [nameOf('category'), nameOf('account')];
  const chips = on.filter((f) => !IN_THE_ROW.includes(f.key));
  const more = on.filter((f) => BEHIND_MORE.includes(f.key)).length;
  const direction = (type: 'EXPENSE' | 'INCOME', label: string) => (
    <Chip label={label} on={view.type === type} onPress={() => { hapticSelection(); onFilter({ type: view.type === type ? undefined : type }); }} />
  );

  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.row}>
        {waiting > 0 && !view.payeeOf && !view.personOf ? (
          <Chip ask icon="sparkles-outline" label={`${waiting} to sort`} spoken={`${waiting} ${waiting === 1 ? 'payee' : 'payees'} to sort`} onPress={onSort} />
        ) : null}
        {direction('EXPENSE', 'Money out')}
        {direction('INCOME', 'Money in')}
        <Chip label={category ?? 'Category'} spoken={category && `Category: ${category}`} on={!!category} after="chevron-down" onPress={() => onOpen('category')} />
        {accounts.length > 1 || chosenAccount ? (
          <Chip label={chosenAccount ?? 'Account'} spoken={chosenAccount && `Account: ${chosenAccount}`} on={!!chosenAccount} after="chevron-down" onPress={() => onOpen('account')} />
        ) : null}
        <Chip icon="options-outline" label={more ? `More (${more})` : 'More'} spoken={more ? `More filters, ${more} on` : 'More filters'} on={more > 0} onPress={() => onOpen('more')} />
      </ScrollView>
      {chips.length > 0 || on.length > 1 ? (
        <View style={styles.chips}>
          {chips.map(({ key, name }) => (
            <Chip key={key} label={name} spoken={`Remove filter: ${name}`} on after="close" onPress={() => onFilter(OFF[key])} />
          ))}
          {on.length > 1 ? <TextLink label="Clear filters" onPress={onClear} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** One pill. `on` undefined: it is not a choice that can be on. `ask`: something waits for an answer. */
export function Chip({ label, spoken, on, ask, icon, after, onPress }: {
  label: string; spoken?: string; on?: boolean; ask?: boolean; icon?: IconName; after?: IconName; onPress: () => void;
}) {
  const c = useTheme();
  const glass = useGlassSurfaceStyle();
  const ink = on ? c.onPrimary : ask ? c.warningInk : c.ink;
  return (
    <Pressable
      onPress={onPress} accessibilityRole="button" accessibilityLabel={spoken ?? label} accessibilityState={on === undefined ? undefined : { selected: on }}
      hitSlop={2} style={({ pressed }) => [styles.chip, glass, on && { backgroundColor: c.primary, borderColor: c.primary }, ask && { backgroundColor: c.warningBg }, pressed && styles.pressed]}
    >
      {icon ? <Ionicons name={icon} size={16} color={ink} /> : null}
      <Text style={[typography.labelM, styles.name, { color: ink }]}>{label}</Text>
      {after ? <Ionicons name={after} size={14} color={ink} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Out to the screen's edges, so the row is seen to go on.
  scroll: { marginHorizontal: -spacing.ml },
  row: { gap: spacing.sm, paddingHorizontal: spacing.ml, paddingVertical: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, maxWidth: '100%', borderRadius: 22, borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14, paddingVertical: 6,
  },
  name: { flexShrink: 1 },
  pressed: { opacity: 0.7 },
});
