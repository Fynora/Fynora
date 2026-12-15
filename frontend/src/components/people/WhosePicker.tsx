import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type WhoseCandidate } from '../../api/endpoints';
import { Button } from '../../design-system';
import { formatDate } from '../../utils/date';

/** The longest name a person can be given (the server refuses longer). */
const MAX_NAME = 60;

/**
 * "Whose payment is this?" (people spec Part 5): the user's people, newest first, and "Someone new"
 * to type a name. A pick is handed to {@code onPick}; nothing is saved here.
 */
export function WhosePicker({ txnId, disabled, onPick, onClose, find }: {
  txnId: string;
  disabled: boolean;
  /** The pick, and the name to show for it. */
  onPick: (who: { personKey: string } | { newName: string }, label: string) => void;
  onClose: () => void;
  /** Where the list comes from; by default, who this payment could be. The Split screen lists the
   *  user's people (People Part 7). */
  find?: (q: string | null) => Promise<WhoseCandidate[]>;
}) {
  const search = find ?? ((q: string | null) => peopleApi.whose(txnId, q));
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
    queryFn: () => search(debounced || null),
    retry: false,
  });
  const list = candidatesQ.data ?? [];
  // Two people of one name look alike in the list, so each says what tells them apart.
  const sharedNames = namesSeenTwice(list);
  const trimmed = name.trim();
  // "You already have …": people already named what is being typed under "Someone new". A second
  // person of the same name stays allowed (two friends can share one), so this only offers the pick.
  const [nameDebounced, setNameDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setNameDebounced(trimmed), 250);
    return () => clearTimeout(t);
  }, [trimmed]);
  const sameNameQ = useQuery({
    queryKey: ['people', 'whose', txnId, nameDebounced],
    queryFn: () => search(nameDebounced),
    enabled: typing && nameDebounced !== '',
    retry: false,
  });
  const sameName = typing && trimmed !== '' && sameNameKey(nameDebounced) === sameNameKey(trimmed)
    ? (sameNameQ.data ?? []).filter((c) => sameNameKey(c.label) === sameNameKey(trimmed))
    : [];
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  /**
   * Save under "Someone new". With the hint on screen the user has seen it, so this saves. Otherwise
   * the check may not have come back yet (Save pressed within a moment of typing): it is made here,
   * and a match shows the hint instead of saving. A check that fails doesn't stop the save.
   */
  const saveNew = async () => {
    if (!trimmed || disabled || checking) return;
    if (sameName.length > 0) { onPick({ newName: trimmed }, trimmed); return; }
    setChecking(true);
    let found: boolean;
    try {
      const people = await queryClient.fetchQuery({
        queryKey: ['people', 'whose', txnId, trimmed],
        queryFn: () => search(trimmed),
        retry: false,
      });
      found = people.some((c) => sameNameKey(c.label) === sameNameKey(trimmed));
    } catch {
      found = false;
    } finally {
      setChecking(false);
    }
    if (found) setNameDebounced(trimmed);
    else onPick({ newName: trimmed }, trimmed);
  };

  if (typing) {
    return (
      <form
        className="rounded-lg border border-border bg-surface p-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void saveNew();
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
          // With someone of that name shown, Enter waits for a click: them, or Save as someone new.
          onKeyDown={(e) => { if (e.key === 'Enter' && sameName.length > 0) e.preventDefault(); }}
          className="w-full rounded-md border border-border bg-card px-3 py-1.5 text-base text-ink"
        />
        {sameName.length > 0 && (
          <div className="space-y-1" role="status">
            <p className="text-xs text-ink">
              You already have {sameName.length === 1 ? 'someone' : `${sameName.length} people`} called {sameName[0].label}. Is it {sameName.length === 1 ? 'them' : 'one of them'}?
            </p>
            <ul>
              {sameName.map((c) => (
                <li key={c.personKey}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onPick({ personKey: c.personKey }, c.label)}
                    className="w-full text-left flex items-center gap-3 py-2 text-sm border-b border-dashed last:border-b-0 hover:bg-card disabled:opacity-50"
                  >
                    <span className="flex-1 min-w-0 text-ink truncate">{c.label}</span>
                    <span className="text-2xs text-muted">{whenLine(c)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex gap-2">
          <Button size="sm" type="submit" disabled={disabled || !trimmed || checking}>{sameName.length > 0 ? 'Save as someone new' : 'Save'}</Button>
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
      ) : candidatesQ.isError && !candidatesQ.data ? (
        // A failed refresh keeps the people already shown.
        <p className="text-xs text-muted">We couldn&apos;t load your people. Close this and try again.</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted">{debounced ? 'No one by that name.' : 'No people yet.'}</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {list.map((c) => (
            <li key={c.personKey}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick({ personKey: c.personKey }, c.label)}
                className="w-full text-left flex items-center gap-3 py-2 text-sm border-b border-dashed last:border-b-0 hover:bg-card disabled:opacity-50"
              >
                <span className="flex-1 min-w-0 text-ink truncate">{c.label}</span>
                {sharedNames.has(sameNameKey(c.label))
                  ? <span className="text-2xs text-muted">{whenLine(c)}</span>
                  : c.typed && <span className="text-2xs text-muted">Typed in by you</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => setTyping(true)}>Someone new</Button>
    </div>
  );
}

/** Names compare the way people read them: case and runs of spaces don't make a different name. */
function sameNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

/** The names (as {@link sameNameKey} reads them) that more than one person in the list has. */
function namesSeenTwice(list: { label: string }[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const c of list) {
    const key = sameNameKey(c.label);
    if (seen.has(key)) twice.add(key);
    seen.add(key);
  }
  return twice;
}

/** What tells two people of one name apart: their latest payment, or that the user typed them in. */
function whenLine(c: { latest: string | null; typed: boolean }): string {
  if (c.latest) return `Latest payment ${formatDate(c.latest)}`;
  return c.typed ? 'Typed in by you' : '';
}
