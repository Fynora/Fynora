import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { accountsApi, type AccountRequest } from '../api/endpoints';
import {
  afterFailedSave, digitsProblem, ifscProblem, LIMIT_UNREADABLE, maskedNumber, mayHaveGoneThrough, NAME_MISSING, NOTHING_SAVED, onlyLastFour, tidyIfsc,
} from '../lib/accountForm';
import { lastFour } from '../lib/accountWords';
import { readAmountOwed } from '../lib/amountOwed';
import { bankDisplayName } from '../lib/importBank';
import type { Account } from '../types';
import { formatDate } from '../utils/date';
import { AccountWindow, Labelled, Problem, TextField, WindowButtons } from './AccountWindow';
import { BankPicker } from './BankPicker';

const LABELS = {
  name: 'Account name', limit: 'Credit limit', due: 'Pay by', bank: 'Bank', digits: 'Last 4 digits', ifsc: 'IFSC', holder: 'Account holder', branch: 'Branch',
};
type Key = keyof typeof LABELS;
type Fields = Record<Key, string>;
const KEYS = Object.keys(LABELS) as Key[];
/** What a new statement is matched to its account by. */
const RECOGNISED_BY: Key[] = ['bank', 'digits', 'ifsc', 'holder'];
const idOf = (key: Key) => `edit-account-${key}`;

const fieldsOf = (a: Account): Fields => ({
  name: a.name,
  // A limit of 0 is no limit: nothing on the page shows one.
  limit: a.creditLimit ? a.creditLimit.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '',
  due: a.dueDate ?? '', bank: a.bank?.id ?? 'OTHER', digits: lastFour(a), ifsc: a.ifscCode ?? '', holder: a.accountHolderName ?? '', branch: a.branchName ?? '',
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
  const shown = key === 'bank' && account.bank && account.bank.id !== 'OTHER' ? bankDisplayName(account.bank)
    : key === 'bank' ? 'Other bank' : key === 'due' ? formatDate(text) : text;
  return ` ${LABELS[key]} is now ${shown ? `"${shown}"` : 'empty'}.`;
}

/**
 * An account's name, and the details its statements are recognised by. The type never changes once an
 * account exists (AccountService.update refuses it), and the balance has a window of its own.
 *
 * The bank, number and IFSC are read-only for an account synced through Account Aggregator. Bank Sync
 * sets them when the link is made, and matching a later link or statement to this account compares
 * against what is stored on it (ProductIdentityResolver.storedIdentityOf), so an edited one would stop
 * the same account being recognised and create a second one.
 */
export function EditAccountDialog({ account, onClose, onSaved, answeringWhichBank = false }: {
  account: Account;
  /** `unsure`: a try got no answer, so what it was to change may have changed. */
  onClose: (unsure?: boolean) => void; onSaved: (updated: Account) => void;
  /** Opened from "Which bank is this?": asks for the name and bank only, and saving with nothing changed
   *  is still an answer ("Other bank", confirmed), so it reports back without a request. */
  answeringWhichBank?: boolean;
}) {
  const queryClient = useQueryClient();
  /** The account as last read: newer than `account` once a save was refused because it had changed. */
  const [base, setBase] = useState(account);
  const [fields, setFields] = useState(() => fieldsOf(account));
  const [errors, setErrors] = useState<Partial<Fields>>({});
  const [focusOn, setFocusOn] = useState<{ key: Key }>({ key: 'name' });
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unsure = useRef(false);
  const close = () => onClose(unsure.current);
  // Runs after the window's own focus effect.
  useEffect(() => { document.getElementById(idOf(focusOn.key))?.focus(); }, [focusOn]);

  const card = base.accountType === 'CREDIT_CARD';
  const locked = base.primarySource === 'ACCOUNT_AGGREGATOR';
  const changed = differ(fields, fieldsOf(base));

  function set(key: Key, text: string) {
    setFields((now) => ({ ...now, [key]: text }));
    setErrors((now) => ({ ...now, [key]: undefined }));
    setProblem(null);
  }

  async function save() {
    if (saving) return;
    if (changed.length === 0) { onSaved(base); return; }
    const wrong = changed.flatMap((key) => { const text = problemWith(key, fields[key]); return text ? [[key, text] as const] : []; });
    setErrors(Object.fromEntries(wrong));
    if (wrong.length > 0) { setFocusOn({ key: wrong[0][0] }); return; }
    setSaving(true);
    setProblem(null);
    try {
      onSaved(await accountsApi.update(base.id, requestFor(base, fields, changed)));
    } catch (e) {
      if (mayHaveGoneThrough(e)) unsure.current = true;
      const after = await afterFailedSave(queryClient, base.id, e, "We couldn't save this account. Please try again.");
      if ('now' in after) takeLatest(after.now); else setProblem(after.problem);
    } finally {
      setSaving(false);
    }
  }

  /** Keeps what the person changed and takes the rest from the account as it is now, so saving undoes nothing. */
  function takeLatest(now: Account) {
    const latest = fieldsOf(now);
    const next = { ...latest, ...Object.fromEntries(changed.map((key) => [key, fields[key]])) };
    const both = differ(latest, fieldsOf(base)).filter((key) => changed.includes(key) && plain(key, latest[key]) !== plain(key, fields[key]));
    // The other change was the same one, so there is nothing left to save.
    if (differ(next, latest).length === 0) { onSaved(now); return; }
    setBase(now);
    setFields(next);
    setProblem(`${NOTHING_SAVED}${both.map((key) => nowReads(key, now)).join('')} Check the details and save again.`);
  }

  const field = (key: Key, more: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField id={idOf(key)} label={LABELS[key]} value={fields[key]} error={errors[key]} onText={(text) => set(key, text)} {...more} />
  );
  const lock = locked ? { disabled: true, help: 'edit-account-locked' } : {};
  const bank = (
    <Labelled id={idOf('bank')} label={LABELS.bank}>
      <BankPicker
        id={idOf('bank')} value={fields.bank} onChange={(id) => set('bank', id)} disabled={locked} describedBy={locked ? 'edit-account-locked' : undefined}
        includeBanks={base.bank && base.bank.id !== 'OTHER' ? [base.bank] : []}
      />
    </Labelled>
  );
  const lockedNote = locked && <p id="edit-account-locked" className="text-[13px] text-muted">Set by Bank Sync, so it can’t be changed here.</p>;

  return (
    <AccountWindow title={answeringWhichBank ? 'Which bank is this?' : `Edit ${account.name}`} busy={saving} onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mt-4 grid gap-4">
        {field('name', { maxLength: 120 })}
        {answeringWhichBank ? <>{bank}{lockedNote}</> : (
          <>
            {card && (
              <div>
                <div className="grid gap-4 sm:grid-cols-2">
                  {field('limit', { inputMode: 'decimal', placeholder: '₹' })}
                  {field('due', { type: 'date', max: '9999-12-31' })}
                </div>
                <p className="mt-1.5 text-[13px] text-muted">Statements don't update these two, so change them here.</p>
              </div>
            )}
            <fieldset className="min-w-0 border-t border-ink/10 pt-4">
              <legend className="float-left mb-3 w-full text-sm font-semibold text-ink">How we recognise its statements</legend>
              <div className="clear-both grid gap-4">
                {bank}
                <div className="grid gap-4 sm:grid-cols-2">
                  {field('digits', { inputMode: 'numeric', onText: (text) => set('digits', onlyLastFour(text)), ...lock })}
                  {base.accountType === 'SAVINGS' && field('ifsc', { maxLength: 20, autoCapitalize: 'characters', spellCheck: false, ...lock })}
                </div>
                {lockedNote}
                {field('holder', { maxLength: 255 })}
                <div aria-live="polite">
                  {changed.some((key) => RECOGNISED_BY.includes(key)) && (
                    <p className="rounded-xl bg-warning-bg px-3.5 py-3 text-sm text-ink">
                      <b className="font-semibold">Check this against your statement.</b> We match new statements by these details. If they're wrong, the next one may open a second account.
                    </p>
                  )}
                </div>
              </div>
            </fieldset>
            {base.accountType === 'SAVINGS' && field('branch', { maxLength: 120 })}
          </>
        )}
        <div>
          {problem && <Problem>{problem}</Problem>}
          <WindowButtons busy={saving} disabled={changed.length === 0 && !answeringWhichBank} label="Save" onClose={close} />
        </div>
      </form>
    </AccountWindow>
  );
}
