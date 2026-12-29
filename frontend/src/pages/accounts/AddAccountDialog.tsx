import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Pencil, UploadCloud } from 'lucide-react';
import { accountsApi, type AccountRequest } from '../../api/endpoints';
import { ACCOUNT_KEY_REUSED, ACCOUNT_LIMIT_REACHED } from '../../api/errorCodes';
import { AccountWindow, Labelled, Problem, TextField, WindowButtons } from '../../components/AccountWindow';
import { BankPicker } from '../../components/BankPicker';
import {
  digitsProblem, ifscProblem, LIMIT_UNREADABLE, maskedNumber, NAME_MISSING, onlyLastFour, mayHaveGoneThrough, readAccountsNow, refusalCode, refusalText, tidyIfsc,
} from '../../lib/accountForm';
import { bankLine, lastFour } from '../../lib/accountWords';
import { readAmountOwed, readBalance } from '../../lib/amountOwed';
import { newIdempotencyKey } from '../../lib/idempotencyKey';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import type { Account } from '../../types';

type Kind = 'SAVINGS' | 'CREDIT_CARD' | 'WALLET';
const KINDS: [Kind, string][] = [['SAVINGS', 'Bank account'], ['CREDIT_CARD', 'Card'], ['WALLET', 'Wallet']];

const EMPTY = { name: '', bank: '', balance: '', holder: '', digits: '', limit: '', due: '', ifsc: '', branch: '' };
type Fields = typeof EMPTY;
type Key = keyof Fields;
const KEYS = Object.keys(EMPTY) as Key[];
/** Under "More details", which has to be open to show what is wrong in there. */
const MORE: Key[] = ['holder', 'digits', 'limit', 'due', 'ifsc', 'branch'];
const idOf = (key: Key) => `add-account-${key}`;

const readAmount = (kind: Kind, text: string) => (kind === 'CREDIT_CARD' ? readAmountOwed(text) : readBalance(text));

function problemsIn(kind: Kind, f: Fields): Partial<Fields> {
  const card = kind === 'CREDIT_CARD';
  const amount = 'Enter the amount in rupees, like 12345.67, or leave it empty.';
  const found: Partial<Record<Key, string | undefined>> = {
    name: f.name.trim() ? undefined : NAME_MISSING,
    bank: f.bank || kind === 'WALLET' ? undefined : 'Choose the bank, or "Other bank".',
    balance: readAmount(kind, f.balance).state === 'invalid' ? `${amount}${card ? '' : ' If the account is overdrawn, put a minus in front.'}` : undefined,
    digits: digitsProblem(f.digits),
    limit: card && readAmountOwed(f.limit).state === 'invalid' ? LIMIT_UNREADABLE : undefined,
    ifsc: kind === 'SAVINGS' ? ifscProblem(f.ifsc) : undefined,
  };
  return Object.fromEntries(Object.entries(found).filter(([, text]) => text));
}

/** Only what was filled in, and only what the chosen type has: the rest is kept in the window, not sent. */
function requestFor(kind: Kind, f: Fields, idempotencyKey: string): AccountRequest {
  const request: AccountRequest = { name: f.name.trim(), accountType: kind, idempotencyKey };
  const balance = readAmount(kind, f.balance);
  const limit = readAmountOwed(f.limit);
  if (f.bank) request.bankId = f.bank;
  // Said to be typed, or a 0 would be taken for "nothing yet".
  if (balance.state === 'valid') Object.assign(request, { balance: balance.value, balanceTyped: true });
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

/** Adds an account: from a statement, which fills everything in, or by hand. */
export function AddAccountDialog({ accounts, byHand = false, onImport, onAdded, onLimit, onClose }: {
  /** The accounts there are, to ask before adding one that looks the same. */
  accounts: Account[];
  /** Opens on the form, without the choice before it. */
  byHand?: boolean;
  onImport: () => void; onAdded: (account: Account) => void;
  /** The server refused it because the plan's places are used. */
  onLimit: () => void;
  /** `unsure`: a try got no answer, so what it was to change may have changed. */
  onClose: (unsure?: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const invalidateMoneyFigures = useInvalidateMoneyFigures();
  const [hand, setHand] = useState(byHand);
  const [kind, setKind] = useState<Kind>('SAVINGS');
  const [fields, setFields] = useState(EMPTY);
  const [errors, setErrors] = useState<Partial<Fields>>({});
  const [more, setMore] = useState(false);
  const [focusOn, setFocusOn] = useState<{ id: string }>({ id: byHand ? idOf('name') : 'add-account-import' });
  const [alike, setAlike] = useState<Account | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** One for as long as the window is open: a repeat after a lost reply gets the first account back. */
  const [key] = useState(newIdempotencyKey);
  /** A try got no answer, so the account may be there without the page knowing. */
  const unsure = useRef(false);
  // Runs after the window's own focus effect, and once "More details" has opened.
  useEffect(() => { document.getElementById(focusOn.id)?.focus(); }, [focusOn]);

  function readAccountsAgain() {
    invalidateMoneyFigures();
    readAccountsNow(queryClient).catch(() => { /* the page says so itself */ });
  }
  const close = () => onClose(unsure.current);
  /** Anything changed: what was said about the form before may no longer hold. */
  function changed() { setAlike(null); setProblem(null); }
  function set(name: Key, text: string) {
    setFields((now) => ({ ...now, [name]: text }));
    setErrors((now) => ({ ...now, [name]: undefined }));
    changed();
  }

  async function add(evenIfAlike = false) {
    if (saving) return;
    const wrong = problemsIn(kind, fields);
    setErrors(wrong);
    const first = KEYS.find((name) => wrong[name]);
    if (first) {
      if (MORE.some((name) => wrong[name])) setMore(true);
      setFocusOn({ id: idOf(first) });
      return;
    }
    const same = fields.digits && accounts.find((a) => a.accountType === kind && (a.bank?.id ?? 'OTHER') === (fields.bank || 'OTHER') && lastFour(a) === fields.digits);
    if (same && !evenIfAlike) { setAlike(same); return; }
    setAlike(null);
    setProblem(null);
    setSaving(true);
    try {
      onAdded(await accountsApi.create(requestFor(kind, fields, key)));
    } catch (e) {
      if (refusalCode(e) === ACCOUNT_KEY_REUSED) {
        setProblem('Your first try did add this account, with the details you had then. Close this window to see it. You can edit it there.');
        readAccountsAgain();
      } else if (refusalCode(e) === ACCOUNT_LIMIT_REACHED) {
        readAccountsAgain();
        onLimit();
      } else {
        if (mayHaveGoneThrough(e)) unsure.current = true;
        setProblem(refusalText(e, "We couldn't add this account. Please try again."));
      }
    } finally {
      setSaving(false);
    }
  }

  if (!hand) {
    return (
      <AccountWindow title="Add an account" onClose={close}>
        <div className="mt-4 grid gap-2.5">
          <button id="add-account-import" type="button" onClick={onImport} className="acct-pick is-main">
            <UploadCloud size={20} aria-hidden="true" />
            <span><b>Import a statement</b><small>Fynora fills in the bank, number and balance</small></span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => { setHand(true); setFocusOn({ id: idOf('name') }); }} className="acct-pick">
            <Pencil size={20} aria-hidden="true" />
            <span><b>Add it by hand</b><small>For a wallet, or before your first statement</small></span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        <WindowButtons onClose={close} />
      </AccountWindow>
    );
  }

  const card = kind === 'CREDIT_CARD';
  const field = (name: Key, label: string, props: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField id={idOf(name)} label={label} value={fields[name]} error={errors[name]} onText={(text) => set(name, text)} {...props} />
  );
  return (
    <AccountWindow title="Add an account by hand" busy={saving} onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); void add(); }} className="mt-4 grid gap-4">
        <div role="group" aria-label="Type" className="import-seg">
          {KINDS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={kind === value} onClick={() => { setKind(value); setErrors({}); changed(); }}>{label}</button>
          ))}
        </div>
        {field('name', 'Account name', { maxLength: 120, placeholder: 'Such as Salary account' })}
        <Labelled id={idOf('bank')} label={kind === 'WALLET' ? 'Company, if you want its logo' : 'Bank'} error={errors.bank}>
          <BankPicker
            id={idOf('bank')} value={fields.bank} optional={kind === 'WALLET'} onChange={(id) => set('bank', id)}
            describedBy={errors.bank && `${idOf('bank')}-error`}
          />
        </Labelled>
        <div>
          {field('balance', card ? 'Amount you owe today' : 'Balance today', { inputMode: card ? 'decimal' : 'text', placeholder: '₹', help: 'add-account-balance-help' })}
          <p id="add-account-balance-help" className="mt-1.5 text-[13px] text-muted">If you leave it empty, it shows as not known, never as ₹0.</p>
        </div>
        <details open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-ink underline underline-offset-[3px]">More details</summary>
          <div className="mt-2 grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {field('digits', 'Last 4 digits', { inputMode: 'numeric', onText: (text) => set('digits', onlyLastFour(text)) })}
              {card && field('limit', 'Credit limit', { inputMode: 'decimal', placeholder: '₹' })}
              {card && field('due', 'Pay by', { type: 'date', max: '9999-12-31' })}
              {kind === 'SAVINGS' && field('ifsc', 'IFSC', { maxLength: 20, autoCapitalize: 'characters', spellCheck: false })}
              {kind === 'SAVINGS' && field('branch', 'Branch', { maxLength: 120 })}
            </div>
            {field('holder', 'Account holder', { maxLength: 255 })}
          </div>
        </details>
        <div>
          {alike && (
            <Problem asking>
              <p>You already have {alike.name}, {bankLine(alike, false)}. Is this another account?</p>
              <button type="button" onClick={() => void add(true)} className="cover-action mt-2.5 !w-auto">Add a second one</button>
            </Problem>
          )}
          {problem && <Problem>{problem}</Problem>}
          <WindowButtons busy={saving} label="Add account" onClose={close} />
        </div>
      </form>
    </AccountWindow>
  );
}
