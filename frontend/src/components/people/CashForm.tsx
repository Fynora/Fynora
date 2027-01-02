import { useId, useState } from 'react';
import { Button } from '../../design-system';
import { PEOPLE_BALANCE_CHANGED } from '../../api/errorCodes';
import { exactRupees, readShareAmount } from '../../lib/shareAmount';

interface Props {
  label: string;
  owed: number;
  busy: boolean;
  onSave: (amount: number) => void;
  onCancel: () => void;
}

/**
 * How much of an open balance was paid in cash. The field starts empty: filled in with the whole
 * balance, one tap would clear a debt that was only partly paid. All of it is its own button.
 * `owed` is signed as owedToUser is: below zero, the user owes them.
 */
export function CashForm(props: Props) {
  // A new balance starts the form again. What was typed was for the old one, and may be the very cash
  // that moved it: saved, but its reply lost.
  return <Form key={props.owed} {...props} />;
}

function Form({ label, owed, busy, onSave, onCancel }: Props) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const open = Math.abs(owed);

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const read = readShareAmount(text, open);
        if (read.ok) onSave(read.amount);
        else setProblem(read.message.startsWith('At most') ? `Only ${exactRupees(open)} is owed.` : read.message);
      }}
    >
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {owed > 0 ? `How much did ${label} give you in cash?` : `How much did you give ${label} in cash?`}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={id}
          autoFocus
          autoComplete="off"
          inputMode="decimal"
          value={text}
          disabled={busy}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-note`}
          onChange={(e) => { setText(e.target.value); setProblem(null); }}
          className="w-28 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink"
        />
        <Button size="sm" type="submit" disabled={busy || !text.trim()}>Save</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSave(open)}>{`All ${exactRupees(open)}`}</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
      <p id={`${id}-note`} role={problem ? 'alert' : undefined} className={`text-xs ${problem ? 'text-danger' : 'text-muted'}`}>
        {problem ?? 'The rest stays open. The oldest is paid off first.'}
      </p>
    </form>
  );
}

/** Said when no answer came back: the cash may have been saved, and cash has no bank row to show it twice. */
const CASH_UNSURE = "We couldn't tell if that was saved. Check what's owed before you try again.";

/** Whether a failed save leaves the form's balance in doubt: it moved, or no answer came from the server. */
export function cashInDoubt(err: unknown): 'MOVED' | 'UNSURE' | null {
  const response = (err as { response?: { status?: number; data?: { errorCode?: unknown } } } | null)?.response;
  if (response?.data?.errorCode === PEOPLE_BALANCE_CHANGED) return 'MOVED';
  // 502 to 504 come from in front of the server, which may have saved it.
  return !response || (response.status !== undefined && response.status >= 502 && response.status <= 504) ? 'UNSURE' : null;
}

/** Words for a save that may have gone through; null leaves the server's own. */
export const cashUnsure = (err: unknown): string | null => (cashInDoubt(err) === 'UNSURE' ? CASH_UNSURE : null);

/** What to say once it is saved: all of it, or how much. */
export function cashSaved(amount: number, owed: number): string {
  return Math.round(amount * 100) === Math.round(Math.abs(owed) * 100) ? 'Settled in cash.' : `${exactRupees(amount)} saved as cash.`;
}
