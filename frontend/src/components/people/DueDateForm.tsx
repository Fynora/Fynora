import { useState } from 'react';
import { Button } from '../../design-system';
import { latestDueDate } from '../../lib/people';

/**
 * People Part 13: when a loan is due -- set, changed or removed. Any day from the loan's own to ten
 * years on (the server refuses the rest). Shown in a dialog on the person page and inline in a
 * payment's details.
 */
export default function DueDateForm({ borrowed, loanDay, dueDate, today, titleId, onCancel, onSave }: {
  /** The user owes it: the question is when they will pay. */
  borrowed: boolean;
  /** The loan's own day (YYYY-MM-DD): the earliest a due date can be. */
  loanDay: string;
  dueDate: string | null;
  today: string;
  titleId: string;
  onCancel: () => void;
  onSave: (dueDate: string | null) => void;
}) {
  const [value, setValue] = useState(dueDate ?? '');
  const latest = latestDueDate(today);
  const valid = !!value && value >= loanDay && value <= latest;
  return (
    <div className="space-y-3">
      <h3 id={titleId} className="font-semibold text-ink text-sm">
        {borrowed ? 'When will you pay them back?' : 'When will they pay you back?'}
      </h3>
      <label className="block text-xs text-muted">
        Due date
        <input
          type="date"
          value={value}
          min={loanDay}
          max={latest}
          onChange={(e) => setValue(e.target.value)}
          className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink"
        />
      </label>
      <p className="text-xs text-muted">Fynora asks about it the day after, inside the app only.</p>
      <div className="flex gap-2">
        <Button type="button" disabled={!valid} onClick={() => onSave(value)}>Save</Button>
        {dueDate && <Button type="button" variant="secondary" onClick={() => onSave(null)}>Remove</Button>}
        <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
