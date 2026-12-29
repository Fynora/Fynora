import { useCallback, useEffect, useRef, useState } from 'react';
import type { Transaction } from '../../types';

const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-payment="${id}"]`);

/** Which payment's details are open, stepping through the rows on screen, and where focus goes when it changes. */
export function useOpenPayment(rows: Transaction[]) {
  // Kept whole, not by id: it may leave the list while it is open (its category answered under "To check"),
  // or never have been in it (a refund's purchase).
  const [kept, setKept] = useState<Transaction | null>(null);
  const row = kept && rows.find((t) => t.id === kept.id);
  // The list is read again a moment after a save; until then what the save answered with is newer.
  const payment = row && (row.version ?? 0) >= (kept.version ?? 0) ? row : kept;
  const goTo = useRef<string | null>(null);
  const goIn = useRef(false);
  const latest = useRef<string | null>(null);
  useEffect(() => { latest.current = kept?.id ?? null; }, [kept]);

  useEffect(() => {
    if (goIn.current) document.querySelector<HTMLElement>('[data-payment-details] h2')?.focus({ preventScroll: true });
    goIn.current = false;
    if (!goTo.current) return;
    const button = rowOf(goTo.current);
    goTo.current = null;
    button?.focus({ preventScroll: true });
    button?.closest('li')?.scrollIntoView?.({ block: 'nearest' });
  }, [kept]);

  const open = useCallback((t: Transaction, takeFocus = false) => {
    goIn.current = takeFocus;
    setKept(t);
  }, []);
  const at = kept ? rows.findIndex((t) => t.id === kept.id) : -1;
  return {
    payment,
    /** `takeFocus`: opened with the keyboard. Beside the list the details are a long way from the row. */
    open,
    /** The latest of the open payment, from the answer to a save. */
    update: useCallback((latest: Transaction) => setKept((now) => (now?.id === latest.id && (latest.version ?? 0) >= (now.version ?? 0) ? latest : now)), []),
    close: () => {
      goTo.current = kept?.id ?? null;
      setKept(null);
    },
    canStep: (by: 1 | -1) => at !== -1 && at + by >= 0 && at + by < rows.length,
    step: (by: 1 | -1) => {
      const next = at === -1 ? undefined : rows[at + by];
      if (!next) return;
      // Focus goes along when it was on the row. From inside the details it stays there.
      if (kept && document.activeElement === rowOf(kept.id)) goTo.current = next.id;
      else rowOf(next.id)?.closest('li')?.scrollIntoView?.({ block: 'nearest' });
      setKept(next);
    },
    /** It was deleted: close, and on to the row that takes its place. */
    removed: (id: string) => {
      if (latest.current !== id) return; // closed, or on to another, while it was being deleted
      const i = rows.findIndex((t) => t.id === id);
      goTo.current = (rows[i + 1] ?? rows[i - 1])?.id ?? null;
      setKept(null);
    },
  };
}
