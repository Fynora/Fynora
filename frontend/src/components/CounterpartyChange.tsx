import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MONEY_FIGURE_KEYS } from '../lib/invalidateMoneyFigures';
import { transactionsApi } from '../api/endpoints';
import type { CounterpartyAnswerType, CounterpartyType } from '../types';
import { relationshipLabel, type Relationship } from '../lib/relationships';

const LABEL: Record<string, string> = {
  PERSON: 'Person',
  BUSINESS: 'Business',
  FINANCIAL_INSTITUTION: 'Bank',
  GOVERNMENT: 'Government',
};

const CHOICES: { value: CounterpartyAnswerType; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Business' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: 'GOVERNMENT', label: 'Government' },
];

/** Query keys that show who a payee is. */
// Every money figure: saying a payee is a business also puts back what a person's service tag filed
// there, which moves budgets and the dashboard as well as the lists.
const AFFECTED_QUERIES = [...MONEY_FIGURE_KEYS, 'reports'];

/**
 * "Paid to" / "Received from" on a transaction, with Change (who-is-this design, section 8.3). A
 * change is saved at once, separate from the edit form's Save: it can reach every payment to the
 * payee, which is not an edit of this one.
 */
export function CounterpartyChange({ transactionId, direction, counterpartyType, setByCustomer, relationship }: {
  transactionId: string;
  direction: 'INCOME' | 'EXPENSE';
  counterpartyType: CounterpartyType | string;
  setByCustomer: boolean;
  /** Ideas 5: who the person is to the user, shown after Person ("Person · Cook"). */
  relationship?: Relationship | null;
}) {
  const queryClient = useQueryClient();
  const [type, setType] = useState<string>(counterpartyType);
  const [byCustomer, setByCustomerState] = useState(setByCustomer);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: CounterpartyAnswerType | null) {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const result = await transactionsApi.setCounterparty(transactionId, next);
      setType(result.type ?? next ?? type);
      setByCustomerState(next !== null);
      setMessage(next
        ? (result.remembered && result.changed > 1 ? `Changed for ${result.changed} payments to this person or business.` : 'Changed for this payment only.')
        : (result.changed > 1 ? `Back to Fynora's own choice for ${result.changed} payments.` : "Back to Fynora's own choice."));
      setOpen(false);
      for (const key of AFFECTED_QUERIES) void queryClient.invalidateQueries({ queryKey: [key] });
    } catch {
      setError("We couldn't save that. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-2xs uppercase text-muted">{direction === 'INCOME' ? 'Received from' : 'Paid to'}</p>
          <p className="text-sm text-ink">
            {/* A tag shows while the payee reads as a person: a payment said to be theirs has bank details
                that name no one (UNKNOWN), and Change to Business takes the tag away. */}
            {relationship && (type === 'PERSON' || type === 'UNKNOWN')
              ? `Person · ${relationshipLabel(relationship)}`
              : (LABEL[type] ?? 'Not known')}
            {byCustomer && <span className="ml-2 text-xs text-muted">You said</span>}
          </p>
        </div>
        <button type="button" disabled={saving} aria-expanded={open}
          className="text-sm text-primary underline disabled:opacity-60" onClick={() => setOpen((v) => !v)}>
          Change
        </button>
      </div>
      {open && (
        <div className="flex flex-wrap gap-2">
          {CHOICES.map((c) => (
            <button key={c.value} type="button" disabled={saving}
              className="rounded-full border border-border px-3 py-1.5 text-sm text-ink hover:bg-black/5 disabled:opacity-60"
              onClick={() => void choose(c.value)}>
              {c.label}
            </button>
          ))}
          {byCustomer && (
            <button type="button" disabled={saving}
              className="rounded-full border border-dashed border-border px-3 py-1.5 text-sm text-muted disabled:opacity-60"
              onClick={() => void choose(null)}>
              Use Fynora's choice
            </button>
          )}
        </div>
      )}
      {message && <p className="text-xs text-muted">{message}</p>}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
