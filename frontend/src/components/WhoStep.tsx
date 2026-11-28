import type { CounterpartyWho } from '../types';

const OPTIONS: { value: CounterpartyWho | null; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Shop' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: null, label: 'Not sure' },
];

/**
 * "Who is this?" (who-is-this design, section 8.1): asked before what a payment was for when
 * nothing says who the payee is. Government is only offered from Change on the transaction.
 *
 * @param value undefined until the customer picks; null once they pick Not sure
 */
export function WhoStep({ value, onPick, disabled = false }: {
  value: CounterpartyWho | null | undefined;
  onPick: (who: CounterpartyWho | null) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-labelledby="who-step-label" className="space-y-1.5">
      <p id="who-step-label" className="text-sm text-ink">Who is this?</p>
      <div className="flex flex-wrap gap-2">
        {OPTIONS.map((o) => {
          const pressed = value !== undefined && value === o.value;
          return (
            <button key={o.label} type="button" disabled={disabled} aria-pressed={pressed}
              className={`rounded-full border px-3 py-1.5 text-sm disabled:opacity-60 ${
                pressed ? 'border-primary bg-primary/10 text-ink' : 'border-border text-ink hover:bg-black/5'}`}
              onClick={() => onPick(o.value)}>
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
