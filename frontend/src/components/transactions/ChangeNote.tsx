import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { transactionsApi } from '../../api/endpoints';

/** What was just saved, in words. `undo`: the payment whose change can be taken back. */
export interface Change { text: string; undo?: string }

const STAYS_MS = 10_000;

/** A line at the bottom that says what was saved, with Undo where there is one. It goes by itself after ten
 *  seconds, but not while the pointer or the keyboard is on it. */
export function ChangeNote({ change, onUndone, onClose }: { change: Change | null; onUndone: () => void; onClose: () => void }) {
  // Counted, not told apart by its words: the same choice again after Undo is a new note, not the one that says "Undone."
  const [shown, setShown] = useState({ change, count: 0 });
  if (shown.change !== change) setShown({ change, count: shown.count + 1 });
  return (
    // The region is always there: one that arrives with its words in it is not read out.
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center">
      {change && <Note key={shown.count} change={change} onUndone={onUndone} onClose={onClose} />}
    </div>
  );
}

function Note({ change, onUndone, onClose }: { change: Change; onUndone: () => void; onClose: () => void }) {
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; again: boolean } | null>(null);

  useEffect(() => {
    if (held || busy) return;
    const timer = setTimeout(onClose, STAYS_MS);
    return () => clearTimeout(timer);
  }, [held, busy, said, onClose]);

  async function undo(id: string) {
    setBusy(true);
    try {
      await transactionsApi.undoCategory(id);
      setSaid({ text: 'Undone.', again: false });
      onUndone();
    } catch (e) {
      const late = (e as { response?: { status?: number } }).response?.status === 409;
      setSaid(late ? { text: "This change can't be undone any more.", again: false } : { text: "Couldn't undo that. Try again.", again: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      className="tx-note pointer-events-auto"
    >
      <span>{said?.text ?? change.text}</span>
      {change.undo && (!said || said.again) && (
        <button type="button" aria-disabled={busy} onClick={() => { if (!busy) void undo(change.undo!); }} className="font-semibold underline underline-offset-[3px]">Undo</button>
      )}
      <button type="button" aria-label="Close" onClick={onClose} className="-mr-2 grid h-9 w-9 flex-shrink-0 place-items-center"><X size={16} aria-hidden="true" /></button>
    </div>
  );
}
