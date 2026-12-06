import { useState } from 'react';
import { RELATIONSHIP_GROUPS, relationshipLabel, type Relationship } from '../lib/relationships';

/** The tags one tap away (people relationships spec §6). "Family" saves Relative, as the old Family switch did. */
const QUICK: { tag: Relationship; label: string }[] = [
  { tag: 'COOK', label: 'Cook' },
  { tag: 'MAID', label: 'Maid' },
  { tag: 'DRIVER', label: 'Driver' },
  { tag: 'LANDLORD', label: 'Landlord' },
  { tag: 'RELATIVE', label: 'Family' },
  { tag: 'FRIEND', label: 'Friend' },
];

/**
 * "Who is X to you?" under a Quick sort person question. A service tag files the person's payments
 * and answers the question; any other tag only saves who they are. More… lists every tag, grouped
 * as on the person page.
 */
export function QuickSortTagLine({ payee, disabled, onPick }: {
  payee: string;
  disabled: boolean;
  onPick: (tag: Relationship) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const label = `Who is ${payee} to you?`;
  return (
    <div className="space-y-2">
      <p className="text-sm text-ink">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <button key={q.tag} type="button" disabled={disabled}
            className="rounded-full border border-border px-3 py-1.5 text-sm text-ink hover:bg-black/5 disabled:opacity-60"
            onClick={() => onPick(q.tag)}>
            {q.label}
          </button>
        ))}
        <button type="button" disabled={disabled}
          className="rounded-full border border-dashed border-border px-3 py-1.5 text-sm text-muted"
          onClick={() => setShowAll((v) => !v)}>
          More…
        </button>
      </div>
      {showAll && (
        <select aria-label={label} disabled={disabled} defaultValue=""
          className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink"
          onChange={(e) => { if (e.target.value) onPick(e.target.value as Relationship); }}>
          <option value="" disabled>Choose who they are</option>
          {RELATIONSHIP_GROUPS.map((g) => (
            <optgroup key={g.title} label={g.title}>
              {g.tags.map((t) => <option key={t} value={t}>{relationshipLabel(t)}</option>)}
            </optgroup>
          ))}
        </select>
      )}
    </div>
  );
}
