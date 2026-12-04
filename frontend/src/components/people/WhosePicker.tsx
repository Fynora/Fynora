import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { Button } from '../../design-system';

/** The longest name a person can be given (the server refuses longer). */
const MAX_NAME = 60;

/**
 * "Whose payment is this?" (people spec Part 5): the user's people, newest first, and "Someone new"
 * to type a name. A pick is handed to {@code onPick}; nothing is saved here.
 */
export function WhosePicker({ txnId, disabled, onPick, onClose }: {
  txnId: string;
  disabled: boolean;
  onPick: (who: { personKey: string } | { newName: string }) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [typing, setTyping] = useState(false);
  const [name, setName] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const candidatesQ = useQuery({
    queryKey: ['people', 'whose', txnId, debounced],
    queryFn: () => peopleApi.whose(txnId, debounced || null),
    retry: false,
  });
  const list = candidatesQ.data ?? [];
  const trimmed = name.trim();

  if (typing) {
    return (
      <form
        className="rounded-lg border border-border bg-surface p-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmed) onPick({ newName: trimmed });
        }}
      >
        <label htmlFor="whose-new-name" className="block text-xs font-medium text-ink">Their name</label>
        <input
          id="whose-new-name"
          autoFocus
          value={name}
          maxLength={MAX_NAME}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-border bg-card px-3 py-1.5 text-base text-ink"
        />
        <div className="flex gap-2">
          <Button size="sm" type="submit" disabled={disabled || !trimmed}>Save</Button>
          <Button size="sm" variant="secondary" type="button" onClick={() => setTyping(false)}>Back</Button>
        </div>
      </form>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-surface p-3 space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="Find a person"
          placeholder="Find a person"
          value={q}
          autoComplete="off"
          onChange={(e) => setQ(e.target.value)}
          className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-base text-ink"
        />
        <Button size="sm" variant="secondary" onClick={onClose}>Close</Button>
      </div>
      {candidatesQ.isLoading ? (
        <p className="text-xs text-muted">Loading…</p>
      ) : candidatesQ.isError ? (
        <p className="text-xs text-muted">Couldn't load your people. Close and try again.</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted">{debounced ? 'No one by that name.' : 'No people yet.'}</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {list.map((c) => (
            <li key={c.personKey}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick({ personKey: c.personKey })}
                className="w-full text-left flex items-center gap-3 py-2 text-sm border-b border-dashed last:border-b-0 hover:bg-card disabled:opacity-50"
              >
                <span className="flex-1 min-w-0 text-ink truncate">{c.label}</span>
                {c.typed && <span className="text-2xs text-muted">Typed in by you</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setTyping(true)}>Someone new</Button>
    </div>
  );
}
