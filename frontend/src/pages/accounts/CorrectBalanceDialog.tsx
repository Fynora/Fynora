import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { accountsApi } from '../../api/endpoints';
import { AccountWindow, Problem, TextField, WindowButtons } from '../../components/AccountWindow';
import { afterFailedSave, mayHaveGoneThrough, NOTHING_SAVED } from '../../lib/accountForm';
import { amountText } from '../../lib/accountWords';
import { isBalanceUnknown, readBalance } from '../../lib/amountOwed';
import { longMonth } from '../../lib/statementMonths';
import { money } from '../../lib/statementRows';
import type { Account } from '../../types';

const asTyped = (a: Account) => (
  isBalanceUnknown(a) ? '' : a.balance.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** What the account holds, or the card owes, today. The figure is then recorded as entered by the person. */
export function CorrectBalanceDialog({ account, today, onClose, onSaved }: {
  account: Account; today: string;
  /** `unsure`: a try got no answer, so what it was to change may have changed. */
  onClose: (unsure?: boolean) => void; onSaved: (updated: Account) => void;
}) {
  const queryClient = useQueryClient();
  /** The account as last read: newer than `account` once a save was refused because it had changed. */
  const [base, setBase] = useState(account);
  const [value, setValue] = useState(() => asTyped(account));
  const [saving, setSaving] = useState(false);
  const [unreadable, setUnreadable] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const unsure = useRef(false);
  const close = () => onClose(unsure.current);
  const field = useRef<HTMLInputElement>(null);
  // Runs after the window's own focus effect. Selected, so typing replaces the figure.
  useEffect(() => { field.current?.select(); field.current?.focus(); }, []);

  const card = base.accountType === 'CREDIT_CARD';
  const has = isBalanceUnknown(base) ? '' : ` Fynora has ${amountText(base)} now.`;
  const answer = readBalance(value);

  async function save() {
    if (saving) return;
    if (answer.state !== 'valid') {
      setUnreadable(true);
      field.current?.focus();
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      onSaved(await accountsApi.update(base.id, {
        name: base.name, accountType: base.accountType, balance: answer.value, ...(base.version == null ? {} : { version: base.version }),
      }));
    } catch (e) {
      if (mayHaveGoneThrough(e)) unsure.current = true;
      const after = await afterFailedSave(queryClient, base.id, e, "We couldn't save this. Please try again.");
      if ('now' in after) {
        // A first try whose answer was lost did save it.
        if (after.now.balanceSource === 'TYPED' && after.now.balanceAsOf === today && after.now.balance === answer.value) { onSaved(after.now); return; }
        setBase(after.now);
        const now = isBalanceUnknown(after.now) ? '' : ` Fynora has ${amountText(after.now)} now.`;
        setProblem(`${NOTHING_SAVED}${now} Check your figure and save again.`);
      } else setProblem(after.problem);
    } finally {
      setSaving(false);
    }
  }

  return (
    <AccountWindow title={card ? `How much do you owe on ${base.name} today?` : `What is in ${base.name} today?`} busy={saving} onClose={close}>
      <p className="mt-1.5 text-sm text-muted">Copy it from your {card ? 'card' : base.accountType === 'WALLET' ? 'wallet' : 'bank'} app.{has}</p>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mt-4">
        <TextField
          id="correct-balance" label={card ? 'Amount owed' : 'Balance'} inputRef={field} value={value} placeholder="₹"
          // The number pad has no minus key on a phone, and an account can be overdrawn.
          inputMode={card && base.balance >= 0 ? 'decimal' : 'text'}
          onText={(text) => { setValue(text); setUnreadable(false); setProblem(null); }}
          error={unreadable ? `Enter the amount in rupees, like 12345.67.${card ? '' : ' If the account is overdrawn, put a minus in front.'}` : undefined}
        />
        {card && answer.state === 'valid' && answer.value < 0 && (
          <p className="mt-1.5 text-[13px] text-muted">The minus means the card owes you {money(-answer.value)}.</p>
        )}
        <p className="mt-3.5 rounded-xl bg-ink/5 px-3.5 py-3 text-[13px] text-ink">
          It will show as entered by you on {Number(today.slice(8))} {longMonth(today.slice(0, 7), true)}. Older statements won't change it. A newer one will.
        </p>
        {problem && <Problem>{problem}</Problem>}
        <WindowButtons busy={saving} label="Save" onClose={close} />
      </form>
    </AccountWindow>
  );
}
