import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BankLogo } from '../../components/BankLogo';
import { Card } from '../../components/Card';
import { FaceBody, SheetButton } from '../../components/sheet/SheetParts';
import { FREE_ACCOUNT_LIMIT } from '../../lib/billingStatus';
import { sellsPlus, usePlusPrice } from '../../lib/plusPrice';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';
import type { AccountsScreenState } from './useAccountsScreen';

/** Each one is in Plus's list in billingStatus.ts. */
const ADDS: [string, string][] = [
  ['As many accounts as you have', 'Free stops at two.'],
  ['Statements longer than a month', 'Bring in a whole year from one file.'],
  ['Advanced reports', 'Trends, top merchants, one year against another.'],
];

/** Someone who left Plus keeps every account they had, so more than Free adds is not "full". */
const more = (count: number) => `${count} accounts. Free adds up to ${FREE_ACCOUNT_LIMIT}.`;
const isOver = (accounts: Account[]) => accounts.length > FREE_ACCOUNT_LIMIT;

function Price() {
  const c = useTheme();
  const { amount, text, label, then } = usePlusPrice();
  return (
    <View style={styles.price}>
      {label ? <Text style={[typography.labelS, styles.badge, { color: c.warningInk, backgroundColor: c.warningBg }]}>{label}</Text> : null}
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>
        <Text style={[typography.numberM, { color: c.ink }]}>{amount}</Text>
        {` ${text}.${then ? ` Then ${then} a month.` : ''} GST included.`}
      </Text>
    </View>
  );
}

function Adds({ short = false }: { short?: boolean }) {
  const c = useTheme();
  return (
    <View style={styles.adds}>
      {ADDS.map(([title, text]) => (
        <View key={title} accessible accessibilityLabel={short ? title : `${title}. ${text}`} style={styles.add}>
          <Ionicons name="checkmark" size={18} color={c.ink} />
          <View style={styles.grow}>
            <Text style={[typography.labelM, { color: c.ink }]}>{title}</Text>
            {short ? null : <Text style={[typography.bodyM, { color: c.mutedInk }]}>{text}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Under the accounts of someone on Free who has used every place. Never where the phone cannot sell Plus. */
export function PlusOffer({ screen, onPlans }: { screen: Pick<AccountsScreenState, 'full' | 'accounts'>; onPlans: () => void }) {
  return screen.full && sellsPlus() ? <Offer accounts={screen.accounts} onPlans={onPlans} /> : null;
}

function Offer({ accounts, onPlans }: { accounts: Account[]; onPlans: () => void }) {
  const c = useTheme();
  const place = [styles.place, { borderColor: withAlpha(c.ink, 0.32) }];
  return (
    <Card>
      <View testID="places" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.places}>
        {accounts.slice(0, 4).map((a) => <BankLogo key={a.id} bank={a.bank} size={34} />)}
        <View style={place}><Ionicons name="add" size={16} color={c.mutedInk} /></View>
        <View style={[place, styles.second]} />
        <View style={[place, styles.third]} />
      </View>
      <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Bring in the rest of your accounts</Text>
      <Text style={[typography.bodyM, styles.why, { color: c.mutedInk }]}>
        {isOver(accounts) ? more(accounts.length) : 'Both of your Free places are in use.'} Plus has no limit, so your net worth can count everything.
      </Text>
      <Adds />
      <View style={[styles.foot, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
        <Price />
        <SheetButton main icon="arrow-forward" label="See Plus" onPress={onPlans} />
      </View>
    </Card>
  );
}

/** The title of what comes in place of adding one more. */
export const plusTitle = (accounts: Account[]) => (
  !sellsPlus() ? 'Free holds two accounts' : isOver(accounts) ? 'Add another account with Plus' : 'Add a third account with Plus');

/** In place of adding one more, on Free with every place used. */
export function PlusFace({ accounts, onPlans, onClose }: { accounts: Account[]; onPlans: () => void; onClose: () => void }) {
  const c = useTheme();
  const over = isOver(accounts);
  const still = <Text style={[typography.bodyS, { color: c.mutedInk }]}>On Free you can still import statements into the {over ? 'ones' : 'two'} you have.</Text>;
  return (
    <FaceBody>
      {/* The server can refuse before the list has the account another phone added, so never fewer than two. */}
      <Text style={[typography.bodyM, { color: c.ink }]}>
        {over ? more(accounts.length) : 'Free holds two bank accounts, cards or wallets. You have two.'} {"Investments don't count."}
      </Text>
      {sellsPlus() ? (
        <>
          <Adds short />
          <Price />
          {still}
          <SheetButton main icon="arrow-forward" label="See Plus" onPress={onPlans} />
          <SheetButton icon="close" label="Not now" onPress={onClose} />
        </>
      ) : still}
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  price: { gap: spacing.xs },
  badge: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  adds: { gap: spacing.ms },
  add: { flexDirection: 'row', gap: spacing.ms },
  grow: { flex: 1 },
  places: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.ms },
  place: { width: 34, height: 34, borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  second: { opacity: 0.65 },
  third: { opacity: 0.35 },
  why: { marginTop: spacing.xs, marginBottom: spacing.md },
  foot: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.ms },
});
