import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { accountsApi } from '../api/endpoints';
import type { Account } from '../types';
import { useDialogA11y } from '../design-system';
import { readAmountOwed, readBalance } from '../lib/amountOwed';

/**
 * Shown in place of the balance of an account nothing ever stated one for (isBalanceUnknown): the
 * server holds only a sum from zero, so no figure is shown.
 * docs/superpowers/specs/2026-10-26-card-amount-owed-prompt-design.md for cards, and section 5 of
 * 2026-12-29-accounts-web-redesign-design.md for bank accounts and wallets.
 */
export function BalanceNotKnown({ accountType, onAdd, className = '' }: {
  accountType: Account['accountType']; onAdd: () => void; className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 text-sm ${className}`}>
      <span className="text-muted">{accountType === 'CREDIT_CARD' ? 'Amount owed not known' : 'Balance not known'}</span>
      <button type="button" onClick={onAdd} className="text-primary font-medium hover:underline">
        Add it
      </button>
    </span>
  );
}

const CARD_WORDS = {
  title: (name: string) => `How much do you owe on ${name} today?`,
  help: "Your statements don't show this card's balance. Check the amount owed today in your card app.",
  label: 'Amount owed today (₹)',
  invalid: 'Enter the amount in rupees, like 12345.67',
  failed: "We couldn't save the amount. Please try again.",
};
const ACCOUNT_WORDS = {
  title: (name: string) => `What is the balance of ${name} today?`,
  help: 'Fynora has nothing that shows this balance yet. Check it in your bank or wallet app.',
  label: 'Balance today (₹)',
  invalid: 'Enter the balance in rupees, like 12345.67. If the account is overdrawn, put a minus in front.',
  failed: "We couldn't save the balance. Please try again.",
};

/**
 * Asks what a card owes, or what a bank account or wallet holds, today. Saves through the ordinary
 * account update, which records the figure as typed by the user: rows already on the account, and
 * statements for earlier periods, stop moving it.
 */
export function AddAmountOwedDialog({
  account,
  onClose,
  onSaved,
}: {
  account: Account;
  onClose: () => void;
  onSaved: (updated: Account) => void;
}) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isCard = account.accountType === 'CREDIT_CARD';
  const words = isCard ? CARD_WORDS : ACCOUNT_WORDS;
  const answer = isCard ? readAmountOwed(value) : readBalance(value);
  const panelRef = useDialogA11y({ onClose, closeDisabled: saving });
  const inputRef = useRef<HTMLInputElement>(null);
  // Declared after useDialogA11y so it runs after that hook's focus effect. autoFocus alone lost
  // to it under StrictMode: the hook's effect, its cleanup (back to the opener) and the effect
  // again landed on the first control, Close, so typing went nowhere.
  useEffect(() => { inputRef.current?.focus(); }, []);

  async function save() {
    if (answer.state !== 'valid' || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await accountsApi.update(account.id, {
        name: account.name,
        accountType: account.accountType,
        balance: answer.value,
      });
      onSaved(updated);
    } catch (e: any) {
      setError(e.response?.data?.message ?? words.failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-40" onClick={saving ? undefined : onClose}>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-amount-owed-title"
        tabIndex={-1}
        className="bg-card rounded-xl2 shadow-card p-6 w-[420px] max-w-[90vw]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-2">
          <h2 id="add-amount-owed-title" className="text-lg font-semibold text-ink">
            {words.title(account.name)}
          </h2>
          <button type="button" onClick={onClose} disabled={saving} className="text-muted hover:text-ink" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <p className="text-sm text-muted mb-4">
          {words.help}
        </p>
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-3">
          <div>
            <label htmlFor="add-amount-owed" className="block text-xs uppercase text-muted mb-1">{words.label}</label>
            <input
              id="add-amount-owed"
              ref={inputRef}
              // The number pad has no minus key on a phone, and an account can be overdrawn.
              inputMode={isCard ? 'decimal' : 'text'}
              value={value}
              onChange={(e) => { setValue(e.target.value); setError(null); }}
              aria-invalid={answer.state === 'invalid'}
              aria-describedby={answer.state === 'invalid' ? 'add-amount-owed-error' : undefined}
              className="bg-card text-ink w-full border border-border rounded-lg px-3 py-2 text-sm"
            />
            {answer.state === 'invalid' && (
              <p id="add-amount-owed-error" role="alert" className="text-xs text-danger mt-1">
                {words.invalid}
              </p>
            )}
          </div>
          {error && <p className="text-sm text-danger bg-danger-bg rounded-lg px-3 py-2">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="text-sm text-muted hover:text-ink px-3 py-2">
              Cancel
            </button>
            <button
              type="submit"
              disabled={answer.state !== 'valid' || saving}
              className="bg-primary text-on-primary hover:bg-primary-dark rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
