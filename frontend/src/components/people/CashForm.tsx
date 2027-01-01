import { useId, useState } from 'react';
import { Button } from '../../design-system';
import { exactRupees, readShareAmount } from '../../lib/shareAmount';

/**
 * How much of an open balance was paid in cash. The field starts empty: filled in with the whole
 * balance, one tap would clear a debt that was only partly paid. All of it is its own button.
 * `owed` is signed as owedToUser is: below zero, the user owes them.
 */
export function CashForm({ label, owed, busy, onSave, onCancel }: {
  label: string;
  owed: number;
  busy: boolean;
  onSave: (amount: number) => void;
  onCancel: () => void;
}) {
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

/** What to say once it is saved: all of it, or how much. */
export function cashSaved(amount: number, owed: number): string {
  return Math.round(amount * 100) === Math.round(Math.abs(owed) * 100) ? 'Settled in cash.' : `${exactRupees(amount)} saved as cash.`;
}
