import { useCallback, useState } from 'react';
import type { Transaction } from '../../types';

const version = (t: Transaction) => t.version ?? 0;

/**
 * The payment whose sheet is open, kept whole: it stays when a change takes it out of the list. The list's row
 * takes its place only when that is at least as new, so a list read before a change cannot put the old values
 * back. The web has the same in useOpenPayment.ts.
 */
export function useOpenPayment(rows: Transaction[]) {
  const [kept, setKept] = useState<Transaction | null>(null);
  const place = kept ? rows.findIndex((t) => t.id === kept.id) : -1;
  const row = rows[place];
  const payment = kept && row && version(row) >= version(kept) ? row : kept;
  const beside = (by: number) => (place === -1 ? undefined : rows[place + by]);

  return {
    payment,
    /** Where it is in the list, or -1. */
    place,
    /** With `from`, only while that payment is the open one: what was read for it can arrive after it was left. */
    open: useCallback((t: Transaction, from?: string) => setKept((now) => (from === undefined || now?.id === from ? t : now)), []),
    close: useCallback(() => setKept(null), []),
    /** The payment as the server now has it. */
    update: useCallback((latest: Transaction) => setKept((now) => (now?.id === latest.id && version(latest) >= version(now) ? latest : now)), []),
    canStep: (by: number) => beside(by) !== undefined,
    step: (by: number) => { const to = beside(by); if (to) setKept(to); },
    removed: useCallback((id: string) => setKept((now) => (now?.id === id ? null : now)), []),
  };
}
export type OpenPayment = ReturnType<typeof useOpenPayment>;
