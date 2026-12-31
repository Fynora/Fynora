import { useEffect, useRef, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { accountsApi, type AccountRequest } from '../../api/endpoints';
import { ACCOUNT_KEY_REUSED, ACCOUNT_LIMIT_REACHED } from '../../api/errorCodes';
import { AppSwitch } from '../../components/AppSwitch';
import { BankField } from '../../components/BankField';
import { DateField } from '../../components/DateField';
import { FaceBody, Said, SheetButton, TextLink, useStacked } from '../../components/sheet/SheetParts';
import { TextField } from '../../components/TextField';
import type { TextBox } from '../../components/TextInput';
import {
  digitsProblem, ifscProblem, LIMIT_UNREADABLE, maskedNumber, NAME_MISSING, onlyLastFour, refusalCode, refusalText, tidyIfsc,
} from '../../lib/accountForm';
import { bankLine, lastFour } from '../../lib/accountWords';
import { readAmountOwed } from '../../lib/amountOwed';
import { OTHER_BANK_ID, type BankOption } from '../../lib/bankChoice';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { newIdempotencyKey } from '../../lib/idempotencyKey';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';
import { useDraft, type AccountForm } from './useAccountForm';

type Kind = 'SAVINGS' | 'CREDIT_CARD' | 'WALLET';
const KINDS: [Kind, string][] = [['SAVINGS', 'Bank account'], ['CREDIT_CARD', 'Card'], ['WALLET', 'Wallet']];

/** In the order they are on the screen. The bank is a choice and not in here. */
const EMPTY = { name: '', balance: '', digits: '', limit: '', due: '', ifsc: '', branch: '', holder: '' };
type Fields = typeof EMPTY;
type Key = keyof Fields;
/** Under "More details", which has to be open to show what is wrong in there. */
const MORE: Key[] = ['limit', 'due', 'ifsc', 'branch', 'holder'];

interface Draft {
  kind: Kind;
  fields: Fields;
  bank: BankOption | null;
  /** The switch: a phone's number pad has no minus. */
  below: boolean;
  more: boolean;
  errors: Partial<Record<Key | 'bank', string>>;
  /** Only the bank is wrong. It takes no focus, so that is said beside the button as well. */
  bankMissing: boolean;
  /** An account that looks the same, while asking about it. */
  alike: Account | null;
  /** One for as long as the form is open: a repeat after a lost reply gets the first account back. */
  key: string | null;
  /** The account was added by an earlier try, so nothing here is lost by leaving. */
  done: boolean;
}
const START: Draft = {
  kind: 'SAVINGS', fields: EMPTY, bank: null, below: false, more: false, errors: {}, bankMissing: false, alike: null, key: null, done: false,
};
const BANK_MISSING = 'Choose the bank, or "Other bank".';

function problemsIn({ kind, fields: f, bank }: Draft): Draft['errors'] {
  const found: Draft['errors'] = {
    name: f.name.trim() ? undefined : NAME_MISSING,
    balance: readAmountOwed(f.balance).state === 'invalid'
      ? `Enter the amount in rupees, like 12345.67, or leave it empty.${kind === 'SAVINGS' ? ' If the account is overdrawn, turn on the switch below.' : ''}` : undefined,
    digits: digitsProblem(f.digits),
    limit: kind === 'CREDIT_CARD' && readAmountOwed(f.limit).state === 'invalid' ? LIMIT_UNREADABLE : undefined,
    ifsc: kind === 'SAVINGS' ? ifscProblem(f.ifsc) : undefined,
    bank: bank || kind === 'WALLET' ? undefined : BANK_MISSING,
  };
  return Object.fromEntries(Object.entries(found).filter(([, text]) => text));
}

/** Only what was filled in, and only what the chosen type has: the rest is kept in the form, not sent. */
function requestFor({ kind, fields: f, bank, below }: Draft, idempotencyKey: string): AccountRequest {
  const request: AccountRequest = { name: f.name.trim(), accountType: kind, idempotencyKey };
  const balance = readAmountOwed(f.balance);
  const limit = readAmountOwed(f.limit);
  if (bank) request.bankId = bank.id;
  if (balance.state === 'valid') {
    // Not a plain "-value": that turns 0 into -0.
    request.balance = below && kind === 'SAVINGS' ? 0 - balance.value : balance.value;
    // Said to be typed, or a 0 would be taken for "nothing yet".
    request.balanceTyped = true;
  }
  if (f.holder.trim()) request.accountHolderName = f.holder.trim();
  if (f.digits) request.accountNumberMasked = maskedNumber(f.digits);
  if (kind === 'CREDIT_CARD') {
    if (limit.state === 'valid' && limit.value > 0) request.creditLimit = limit.value;
    if (f.due) request.dueDate = f.due;
  }
  if (kind === 'SAVINGS') {
    if (f.ifsc.trim()) request.ifscCode = tidyIfsc(f.ifsc);
    if (f.branch.trim()) request.branchName = f.branch.trim();
  }
  return request;
}

/** Adds an account by hand. */
export function HandFace({ accounts, form, onAdded, onLimit, onUnlisted }: {
  /** The accounts there are, to ask before adding one that looks the same. */
  accounts: Account[];
  form: AccountForm;
  onAdded: (account: Account) => void;
  /** The server refused it because the plan's places are used. */
  onLimit: () => void;
  /** There is an account the list may not have yet. */
  onUnlisted: () => void;
}) {
  const c = useTheme();
  const [draft, change] = useDraft<Draft>(form, () => START);
  const { kind, fields, bank, below, more, errors, alike } = draft;
  const card = kind === 'CREDIT_CARD';
  const savings = kind === 'SAVINGS';

  const dirty = !draft.done && (bank !== null || below || Object.values(fields).some((text) => text.trim()));
  const { setDirty } = form;
  useEffect(() => setDirty(dirty), [dirty, setDirty]);

  const inputs = useRef<Partial<Record<Key, TextBox | null>>>({});
  /** The field to go to, once "More details" has opened. */
  const goTo = useRef<Key | null>(null);
  useEffect(() => {
    if (!goTo.current) return;
    inputs.current[goTo.current]?.focus();
    goTo.current = null;
  });

  /** Anything changed: what was said about the form before may no longer hold. */
  const edit = (next: Partial<Draft>) => change({ alike: null, bankMissing: false, ...next });
  const set = (key: Key, text: string) => edit({ fields: { ...fields, [key]: text }, errors: { ...errors, [key]: undefined } });

  async function add(evenIfAlike = false) {
    const wrong = problemsIn(draft);
    const first = (Object.keys(EMPTY) as Key[]).find((name) => wrong[name]);
    if (first || wrong.bank) {
      goTo.current = first ?? null;
      edit({ errors: wrong, bankMissing: !first, more: more || MORE.some((name) => wrong[name]) });
      return;
    }
    const same = fields.digits ? accounts.find((a) => (
      a.accountType === kind && (a.bank?.id ?? OTHER_BANK_ID) === (bank?.id ?? OTHER_BANK_ID) && lastFour(a) === fields.digits)) : undefined;
    if (same && !evenIfAlike) { edit({ alike: same }); return; }
    await form.run('accounts:add', async () => {
      // Kept in here, where a fast second press does not come: it would replace the key that was sent.
      const key = draft.key ?? newIdempotencyKey();
      edit({ key });
      onAdded(await accountsApi.create(requestFor(draft, key)));
    }, async (e) => {
      const code = refusalCode(e);
      if (code === ACCOUNT_KEY_REUSED || code === ACCOUNT_LIMIT_REACHED) onUnlisted();
      if (code === ACCOUNT_KEY_REUSED) {
        change({ done: true });
        return 'Your first try did add this account, with the details you had then. Close this window to see it. You can edit it there.';
      }
      if (code === ACCOUNT_LIMIT_REACHED) onLimit();
      return refusalText(e, "We couldn't add this account. Please try again.");
    });
  }

  const field = (key: Key, label: string, props: Partial<ComponentProps<typeof TextField>> = {}) => (
    <TextField
      ref={(input) => { inputs.current[key] = input; }} label={label} value={fields[key]} onChangeText={(text) => set(key, text)}
      error={errors[key]} accessibilityHint={errors[key]} editable={!form.busy} {...props}
    />
  );
  const help = (text: string) => <Text style={[typography.bodyS, styles.help, { color: c.mutedInk }]}>{text}</Text>;

  return (
    <FaceBody>
      {/* What is typed while it sends would be lost. */}
      <View testID="form-fields" pointerEvents={form.busy ? 'none' : 'auto'} style={styles.fields}>
        <Kinds kind={kind} onKind={(next) => edit({ kind: next, errors: {} })} />
        {field('name', 'Account name', { maxLength: 120, placeholder: 'Such as Salary account' })}
        <BankField
          startClosed amongTextFields testID="add-bank" label={kind === 'WALLET' ? 'Company, if you want its logo' : 'Bank'} value={bank}
          hint={errors.bank} hintIsWarning onChange={(next) => edit({ bank: next, errors: { ...errors, bank: undefined } })}
        />
        <View>
          {field('balance', card ? 'Amount you owe today' : 'Balance today', { keyboardType: 'decimal-pad', placeholder: '₹' })}
          {help('If you leave it empty, it shows as not known, never as ₹0.')}
          {savings ? (
            <View style={styles.switch}>
              <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} accessibilityElementsHidden importantForAccessibility="no">This account is overdrawn</Text>
              <AppSwitch style={styles.middle} value={below} onValueChange={(on) => edit({ below: on })} accessibilityLabel="This account is overdrawn" />
            </View>
          ) : null}
        </View>
        <View>
          {field('digits', 'Last 4 digits', { keyboardType: 'number-pad', onChangeText: (text) => set('digits', onlyLastFour(text)) })}
          {help('We match new statements by these details.')}
        </View>
        <Pressable
          onPress={() => change({ more: !more })} accessibilityRole="button" accessibilityLabel="More details" accessibilityState={{ expanded: more }}
          style={styles.more}
        >
          <Text style={[typography.labelM, { color: c.primary }]}>More details</Text>
          <Ionicons name={more ? 'chevron-up' : 'chevron-down'} size={16} color={c.primary} />
        </Pressable>
        {more ? (
          <View style={styles.fields}>
            {card ? field('limit', 'Credit limit', { keyboardType: 'decimal-pad', placeholder: '₹' }) : null}
            {card ? <View testID="pay-by" style={styles.date}><DateField label="Pay by" value={fields.due || null} onChange={(date) => set('due', date ?? '')} /></View> : null}
            {savings ? field('ifsc', 'IFSC', { maxLength: 20, autoCapitalize: 'characters', autoCorrect: false }) : null}
            {savings ? field('branch', 'Branch', { maxLength: 120 }) : null}
            {field('holder', 'Account holder', { maxLength: 255, autoCorrect: false })}
          </View>
        ) : null}
      </View>
      {alike ? (
        <View>
          <Said tone="warning" text={`You already have ${alike.name}, ${bankLine(alike, false)}. Is this another account?`} />
          <TextLink label="Add a second one" onPress={() => void add(true)} />
        </View>
      ) : null}
      {draft.bankMissing ? <Said tone="danger" text={BANK_MISSING} /> : null}
      {form.problem ? <Said tone="danger" text={form.problem} /> : null}
      <SheetButton main icon="add" label={form.busy ? 'Adding…' : 'Add account'} busy={form.busy} disabled={form.busy} onPress={() => void add()} />
    </FaceBody>
  );
}

function Kinds({ kind, onKind }: { kind: Kind; onKind: (kind: Kind) => void }) {
  const c = useTheme();
  const stacked = useStacked();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Type" style={[styles.kinds, stacked && styles.stacked]}>
      {KINDS.map(([value, label]) => {
        const on = kind === value;
        return (
          <Pressable
            key={value} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: on }}
            onPress={() => { hapticSelectionIfChanged(kind, value); onKind(value); }}
            style={[styles.kind, stacked ? null : styles.grow, { borderColor: on ? c.primary : withAlpha(c.ink, 0.2), backgroundColor: on ? c.primaryLight : 'transparent' }]}
          >
            <Text style={[typography.labelM, styles.center, { color: on ? c.primary : c.ink }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.ms },
  help: { marginTop: -spacing.sm },
  switch: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 48 },
  // An iPhone switch keeps to the top of its row by itself.
  middle: { alignSelf: 'center' },
  grow: { flex: 1 },
  // As much room under it as a `TextField` keeps for its error.
  date: { marginBottom: 18 },
  more: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, alignSelf: 'flex-start' },
  kinds: { flexDirection: 'row', gap: spacing.xs },
  stacked: { flexDirection: 'column' },
  kind: { minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.xs, paddingVertical: spacing.sm, justifyContent: 'center' },
  center: { textAlign: 'center' },
});
