import { useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { BankLogo } from '../../components/BankLogo';
import { Card } from '../../components/Card';
import { TextLink, useStacked } from '../../components/sheet/SheetParts';
import { amountText, bankLine, rowLine } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { spokenStatementTitle } from '../../lib/statementName';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';

/** The row that was pressed, for a screen reader to come back to. */
export type PressedRow = React.ComponentRef<typeof View> | null;

const isCard = (a: Account) => a.accountType === 'CREDIT_CARD';

interface Props {
  accounts: Account[];
  today: string;
  /** Whether to ask which bank an account is from. */
  asks: (account: Account) => boolean;
  onOpen: (id: string, from: PressedRow) => void;
  onChooseBank: (account: Account, from: PressedRow) => void;
  onDontAsk: (account: Account) => void;
}

/** Every account, in two groups. Pressing one opens it. */
export function AccountRows({ accounts, ...rest }: Props) {
  const c = useTheme();
  const groups = [
    { key: 'money', title: 'Bank accounts and wallets', of: accounts.filter((a) => !isCard(a)) },
    { key: 'cards', title: 'Credit cards', of: accounts.filter(isCard) },
  ].filter((g) => g.of.length > 0);
  return (
    <>
      {groups.map(({ key, title, of }) => (
        <Card key={key} testID={`group-${key}`} style={styles.card}>
          <View accessible accessibilityRole="header" accessibilityLabel={`${title}, ${of.length}`} style={styles.head}>
            <Text style={[typography.cardTitle, styles.shrink, { color: c.ink }]}>{title}</Text>
            <Text style={[typography.bodyM, { color: c.mutedInk }]}>{of.length}</Text>
          </View>
          {of.map((a) => <AccountRow key={a.id} account={a} {...rest} />)}
        </Card>
      ))}
    </>
  );
}

function AccountRow({ account: a, today, asks, onOpen, onChooseBank, onDontAsk }: Omit<Props, 'accounts'> & { account: Account }) {
  const c = useTheme();
  const stacked = useStacked();
  const { fontScale } = useWindowDimensions();
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const asked = asks(a);
  const bank = bankLine(a, asked);
  const amount = isBalanceUnknown(a) ? null : amountText(a);
  const { text, old } = rowLine(a, today);

  function stopAsking() {
    // The question goes away with the button pressed, so a screen reader goes back to its account first.
    const node = findNodeHandle(ref.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
    onDontAsk(a);
  }

  return (
    <View>
      <Pressable
        ref={ref} testID={`account-${a.id}`} onPress={() => onOpen(a.id, ref.current)} accessibilityRole="button"
        accessibilityLabel={[a.name, spokenStatementTitle(bank), amount, text].filter(Boolean).join(', ')}
        style={({ pressed }) => [styles.row, { borderTopColor: withAlpha(c.ink, 0.1) }, pressed && styles.pressed]}
      >
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><BankLogo bank={a.bank} size={36} /></View>
        <View testID="row-words" style={[styles.words, stacked && styles.wordsStacked]}>
          <View style={stacked ? null : styles.names}>
            <Text style={[typography.labelM, { color: c.ink }]}>{a.name}</Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{bank}</Text>
          </View>
          <View testID="row-figure" style={stacked ? styles.figureBelow : [styles.figure, { maxWidth: FIGURE_WIDTH * fontScale }]}>
            {amount ? <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, !stacked && styles.right, { color: c.ink }]}>{amount}</Text> : null}
            {text ? <Text style={[typography.bodyS, !stacked && styles.right, { color: old ? c.warningInk : c.mutedInk }]}>{text}</Text> : null}
          </View>
        </View>
      </Pressable>
      {asked ? (
        <View testID={`which-bank-${a.id}`} style={[styles.ask, { backgroundColor: withAlpha(c.ink, 0.06) }]}>
          <Text style={[typography.labelM, { color: c.ink }]}>Which bank is this?</Text>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{"The statement didn't say."}</Text>
          <View style={styles.answers}>
            <TextLink label="Choose bank" spoken={`Choose bank for ${a.name}`} onPress={() => onChooseBank(a, ref.current)} />
            <TextLink label="Don't ask again" spoken={`Don't ask again about ${a.name}`} onPress={stopAsking} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/** How wide the balance's column gets at the usual text size. */
const FIGURE_WIDTH = 170;

const styles = StyleSheet.create({
  card: { paddingBottom: spacing.xs },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.ms, marginBottom: spacing.sm },
  shrink: { flexShrink: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 66, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  pressed: { opacity: 0.6 },
  // A balance with no room left beside the name goes under it.
  words: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm },
  wordsStacked: { flexDirection: 'column', flexWrap: 'nowrap', alignItems: 'stretch', rowGap: spacing.xs },
  names: { flexGrow: 1, flexShrink: 1, flexBasis: 96 },
  figure: { alignItems: 'flex-end', marginLeft: 'auto' },
  figureBelow: { alignItems: 'flex-start' },
  right: { textAlign: 'right' },
  ask: { marginBottom: spacing.ms, paddingHorizontal: spacing.ms, paddingTop: spacing.ms, borderRadius: radius.lg },
  answers: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.ml },
});
