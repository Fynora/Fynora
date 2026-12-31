import { useEffect, useRef, type ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { accountsApi, type AccountRequest } from '../../api/endpoints';
import { BankField } from '../../components/BankField';
import { DateField } from '../../components/DateField';
import { FaceBody, Line, Said, SheetButton } from '../../components/sheet/SheetParts';
import { TextField } from '../../components/TextField';
import type { TextBox } from '../../components/TextInput';
import {
  afterFailedSave, digitsProblem, ifscProblem, LIMIT_UNREADABLE, maskedNumber, NAME_MISSING, NOTHING_SAVED, onlyLastFour, tidyIfsc,
} from '../../lib/accountForm';
import { lastFour } from '../../lib/accountWords';
import { readAmountOwed } from '../../lib/amountOwed';
import { bankDisplayName, OTHER_BANK_ID, type BankOption } from '../../lib/bankChoice';
import { formatDate } from '../../lib/calendar';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';
import { useDraft, type AccountForm } from './useAccountForm';

const LABELS = {
  name: 'Account name', limit: 'Credit limit', due: 'Pay by', bank: 'Bank', digits: 'Last 4 digits', ifsc: 'IFSC', holder: 'Account holder', branch: 'Branch',
};
type Key = keyof typeof LABELS;
type Fields = Record<Key, string>;
/** In the order they are on the screen. */
const KEYS = Object.keys(LABELS) as Key[];
/** What a new statement is matched to its account by. */
const RECOGNISED_BY: Key[] = ['bank', 'digits', 'ifsc', 'holder'];

const fieldsOf = (a: Account): Fields => ({
  name: a.name,
  // A limit of 0 is no limit: nothing on the page shows one.
  limit: a.creditLimit ? a.creditLimit.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '',
  due: a.dueDate ?? '', bank: a.bank?.id ?? OTHER_BANK_ID, digits: lastFour(a), ifsc: a.ifscCode ?? '', holder: a.accountHolderName ?? '', branch: a.branchName ?? '',
});

/** One way of writing each value, so that a comma or a space added is not a change. */
function plain(key: Key, text: string): string {
  if (key === 'ifsc') return tidyIfsc(text);
  if (key !== 'limit') return text.trim();
  const limit = readAmountOwed(text);
  return limit.state === 'valid' ? (limit.value > 0 ? String(limit.value) : '') : text.trim();
}
const differ = (a: Fields, b: Fields) => KEYS.filter((key) => plain(key, a[key]) !== plain(key, b[key]));

function problemWith(key: Key, text: string): string | undefined {
  if (key === 'name') return text.trim() ? undefined : NAME_MISSING;
  if (key === 'limit') return readAmountOwed(text).state === 'invalid' ? LIMIT_UNREADABLE : undefined;
  if (key === 'digits') return digitsProblem(text);
  return key === 'ifsc' ? ifscProblem(text) : undefined;
}

/** Only what changed is sent: the server keeps the rest, and refuses the locked details of a Bank Sync account. */
function requestFor(account: Account, fields: Fields, changed: Key[]): AccountRequest {
  const value = (key: Key) => plain(key, fields[key]);
  const request: AccountRequest = { name: value('name'), accountType: account.accountType };
  if (account.version != null) request.version = account.version;
  if (changed.includes('bank')) request.bankId = value('bank');
  if (changed.includes('digits')) request.accountNumberMasked = maskedNumber(value('digits'));
  if (changed.includes('ifsc')) request.ifscCode = value('ifsc');
  if (changed.includes('holder')) request.accountHolderName = value('holder');
  if (changed.includes('branch')) request.branchName = value('branch');
  // Leaving these two out keeps them, so emptying one has to be said.
  if (changed.includes('limit')) { if (value('limit')) request.creditLimit = Number(value('limit')); else request.clearCreditLimit = true; }
  if (changed.includes('due')) { if (value('due')) request.dueDate = value('due'); else request.clearDueDate = true; }
  return request;
}

/** Said when a field the person changed was changed somewhere else as well. */
function nowReads(key: Key, account: Account): string {
  const text = fieldsOf(account)[key];
  const shown = key === 'bank' ? bankDisplayName(account.bank) : key === 'due' ? formatDate(text) : text;
  return ` ${LABELS[key]} is now ${shown ? `"${shown}"` : 'empty'}.`;
}

/** `base` is the account as last read: newer than the one that was opened once a save was refused because it had changed. */
interface Draft { base: Account; fields: Fields; errors: Partial<Fields>; picked: BankOption | null }

/**
 * An account's name, and the details its statements are recognised by. With `bankOnly` it asks which
 * bank an account is from, and nothing else.
 *
 * The type never changes once an account exists, and the balance has a form of its own. The bank, number
 * and IFSC of a Bank Sync account are only shown: Bank Sync sets them, and finds the account again by them.
 */
export function EditFace({ account, form, bankOnly = false, onSaved }: {
  account: Account; form: AccountForm; bankOnly?: boolean; onSaved: (updated: Account) => void;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [{ base, fields, errors, picked }, change] = useDraft<Draft>(form, () => ({ base: account, fields: fieldsOf(account), errors: {}, picked: null }));
  const inputs = useRef<Partial<Record<Key, TextBox | null>>>({});

  const card = base.accountType === 'CREDIT_CARD';
  const savings = base.accountType === 'SAVINGS';
  const locked = base.primarySource === 'ACCOUNT_AGGREGATOR';
  const changed = differ(fields, fieldsOf(base));
  // "Other bank" chosen again changes nothing, but it is an answer.
  const dirty = changed.length > 0 || (bankOnly && picked !== null);
  const { setDirty } = form;
  useEffect(() => setDirty(dirty), [dirty, setDirty]);

  const set = (key: Key, text: string) => change({ fields: { ...fields, [key]: text }, errors: { ...errors, [key]: undefined } });

  async function save() {
    if (changed.length === 0) { onSaved(base); return; }
    const wrong = changed.flatMap((key) => { const text = problemWith(key, fields[key]); return text ? [[key, text] as const] : []; });
    if (wrong.length > 0) {
      change({ errors: Object.fromEntries(wrong) });
      inputs.current[wrong[0][0]]?.focus();
      return;
    }
    await form.run('accounts:edit', async () => onSaved(await accountsApi.update(base.id, requestFor(base, fields, changed))), async (e) => {
      const after = await afterFailedSave(queryClient, base.id, e, "We couldn't save this account. Please try again.");
      return 'now' in after ? takeLatest(after.now) : after.problem;
    });
  }

  /** Keeps what the person changed and takes the rest from the account as it is now, so saving undoes nothing. */
  function takeLatest(now: Account): string | null {
    const latest = fieldsOf(now);
    const next = { ...latest, ...Object.fromEntries(changed.map((key) => [key, fields[key]])) };
    const both = differ(latest, fieldsOf(base)).filter((key) => changed.includes(key) && plain(key, latest[key]) !== plain(key, fields[key]));
    // The other change was the same one, so there is nothing left to save.
    if (differ(next, latest).length === 0) { onSaved(now); return null; }
    change({ base: now, fields: next, errors: {} });
    return `${NOTHING_SAVED}${both.map((key) => nowReads(key, now)).join('')} Check the details and save again.`;
  }

  const field = (key: Key, more: Partial<ComponentProps<typeof TextField>> = {}) => (
    <TextField
      ref={(input) => { inputs.current[key] = input; }} label={LABELS[key]} value={fields[key]} onChangeText={(text) => set(key, text)}
      error={errors[key]} accessibilityHint={errors[key]} editable={!form.busy} {...more}
    />
  );
  const stored: BankOption = { id: base.bank?.id ?? OTHER_BANK_ID, name: bankDisplayName(base.bank) };
  const chosen = picked?.id === fields.bank ? picked : bankOnly ? null : stored;
  const bank = locked ? <Line label={LABELS.bank} value={stored.name} /> : (
    <BankField
      testID="edit-bank" amongTextFields={!bankOnly} value={chosen}
      onChange={(next) => change({ fields: { ...fields, bank: next.id }, picked: next })}
    />
  );
  const lockedNote = locked ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Set by Bank Sync, so it can’t be changed here.</Text> : null;

  return (
    <FaceBody>
      {/* What is typed while it saves would be lost. */}
      <View testID="form-fields" pointerEvents={form.busy ? 'none' : 'auto'} style={styles.fields}>
        {bankOnly ? <>{bank}{lockedNote}</> : (
          <>
            {field('name', { maxLength: 120 })}
            {card ? (
              <View>
                {field('limit', { keyboardType: 'decimal-pad', placeholder: '₹', onClear: () => set('limit', '') })}
                <DateField label={LABELS.due} value={fields.due || null} onChange={(date) => set('due', date ?? '')} />
                <Text style={[typography.bodyS, { color: c.mutedInk }]}>{"Statements don't update these two, so change them here."}</Text>
              </View>
            ) : null}
            <View style={[styles.part, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
              <Text accessibilityRole="header" style={[typography.labelM, styles.partTitle, { color: c.ink }]}>How we recognise its statements</Text>
              {bank}
              {locked ? (
                <>
                  {fields.digits ? <Line label={LABELS.digits} value={fields.digits} /> : null}
                  {savings && fields.ifsc ? <Line label={LABELS.ifsc} value={fields.ifsc} /> : null}
                  {lockedNote}
                </>
              ) : (
                <>
                  {field('digits', { keyboardType: 'number-pad', onChangeText: (text) => set('digits', onlyLastFour(text)) })}
                  {savings ? field('ifsc', { maxLength: 20, autoCapitalize: 'characters', autoCorrect: false }) : null}
                </>
              )}
              {field('holder', { maxLength: 255, autoCorrect: false })}
              {changed.some((key) => RECOGNISED_BY.includes(key)) ? (
                <Said
                  tone="warning" bold="Check this against your statement."
                  text="We match new statements by these details. If they're wrong, the next one may open a second account."
                />
              ) : null}
            </View>
            {savings ? field('branch', { maxLength: 120 }) : null}
          </>
        )}
      </View>
      {form.problem ? <Said tone="danger" text={form.problem} /> : null}
      <SheetButton main icon="checkmark" label={form.busy ? 'Saving…' : 'Save'} busy={form.busy} disabled={form.busy || !dirty} onPress={() => void save()} />
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.ms },
  part: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.ms, gap: spacing.xs },
  partTitle: { marginBottom: spacing.xs },
});
