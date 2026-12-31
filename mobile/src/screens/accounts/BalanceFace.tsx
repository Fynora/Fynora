import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { accountsApi } from '../../api/endpoints';
import { AppSwitch } from '../../components/AppSwitch';
import { FaceBody, Said, SheetButton } from '../../components/sheet/SheetParts';
import { TextField } from '../../components/TextField';
import type { TextBox } from '../../components/TextInput';
import { afterFailedSave, NOTHING_SAVED } from '../../lib/accountForm';
import { amountText } from '../../lib/accountWords';
import { isBalanceUnknown, readAmountOwed } from '../../lib/amountOwed';
import { longMonth } from '../../lib/calendar';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';
import { useDraft, type AccountForm } from './useAccountForm';


const asTyped = (a: Account) => (
  isBalanceUnknown(a) ? '' : Math.abs(a.balance).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const isBelow = (a: Account) => !isBalanceUnknown(a) && a.balance < 0;

/** `base` is the account as last read. `below` is the switch: a phone's number pad has no minus. */
interface Draft { base: Account; value: string; below: boolean; unreadable: boolean }

/** What the account holds, or the card owes, today. The figure is then recorded as entered by the person. */
export function BalanceFace({ account, today, form, onSaved }: {
  account: Account; today: string; form: AccountForm; onSaved: (updated: Account) => void;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [{ base, value, below, unreadable }, change] = useDraft<Draft>(form, () => ({
    base: account, value: asTyped(account), below: isBelow(account), unreadable: false,
  }));
  const input = useRef<TextBox | null>(null);

  const card = base.accountType === 'CREDIT_CARD';
  const wallet = base.accountType === 'WALLET';
  // A wallet is not overdrawn, but one Fynora has below zero must not lose its minus.
  const switchLabel = card ? 'The bank owes me' : !wallet || isBelow(account) || below ? 'This account is overdrawn' : null;
  const has = isBalanceUnknown(base) ? '' : ` Fynora has ${amountText(base)} now.`;
  const error = unreadable
    ? `Enter the amount in rupees, like 12345.67.${switchLabel && !card ? ' If the account is overdrawn, turn on the switch below.' : ''}` : undefined;

  const dirty = value.trim() !== asTyped(base) || below !== isBelow(base);
  const { setDirty } = form;
  useEffect(() => setDirty(dirty), [dirty, setDirty]);

  async function save() {
    const answer = readAmountOwed(value);
    if (answer.state !== 'valid') {
      change({ unreadable: true });
      input.current?.focus();
      return;
    }
    // Not a plain "-value": that turns 0 into -0.
    const balance = below ? 0 - answer.value : answer.value;
    await form.run('accounts:balance', async () => onSaved(await accountsApi.update(base.id, {
      name: base.name, accountType: base.accountType, balance, ...(base.version == null ? {} : { version: base.version }),
    })), async (e) => {
      const after = await afterFailedSave(queryClient, base.id, e, "We couldn't save this. Please try again.");
      if (!('now' in after)) return after.problem;
      const { now } = after;
      // A first try whose answer was lost did save it.
      if (now.balanceSource === 'TYPED' && now.balanceAsOf === today && now.balance === balance) { onSaved(now); return null; }
      change({ base: now });
      return `${NOTHING_SAVED}${isBalanceUnknown(now) ? '' : ` Fynora has ${amountText(now)} now.`} Check your figure and save again.`;
    });
  }

  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.mutedInk }]}>Copy it from your {card ? 'card' : wallet ? 'wallet' : 'bank'} app.{has}</Text>
      <View testID="form-fields" pointerEvents={form.busy ? 'none' : 'auto'}>
        <TextField
          ref={input} label={card ? 'Amount owed' : 'Balance'} value={value} onChangeText={(text) => change({ value: text, unreadable: false })}
          placeholder="₹" keyboardType="decimal-pad" autoFocus selectTextOnFocus error={error} accessibilityHint={error}
          editable={!form.busy}
        />
        {switchLabel ? (
          <View style={styles.switch}>
            <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} accessibilityElementsHidden importantForAccessibility="no">{switchLabel}</Text>
            <AppSwitch style={styles.middle} value={below} onValueChange={(on) => change({ below: on })} accessibilityLabel={switchLabel} />
          </View>
        ) : null}
      </View>
      <View style={[styles.note, { backgroundColor: withAlpha(c.ink, 0.05) }]}>
        <Text style={[typography.bodyS, { color: c.ink }]}>
          It will show as entered by you on {Number(today.slice(8))} {longMonth(today.slice(0, 7), true)}. {"Older statements won't change it. A newer one will."}
        </Text>
      </View>
      {form.problem ? <Said tone="danger" text={form.problem} /> : null}
      <SheetButton main icon="checkmark" label={form.busy ? 'Saving…' : 'Save'} busy={form.busy} disabled={form.busy} onPress={() => void save()} />
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 48 },
  // An iPhone switch keeps to the top of its row by itself.
  middle: { alignSelf: 'center' },
  grow: { flex: 1 },
  note: { borderRadius: radius.lg, paddingHorizontal: spacing.ms, paddingVertical: spacing.ms },
});
