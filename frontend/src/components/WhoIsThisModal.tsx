import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MONEY_FIGURE_KEYS } from '../lib/invalidateMoneyFigures';
import { X } from 'lucide-react';
import { transactionsApi } from '../api/endpoints';
import { useDialogA11y } from '../design-system';
import type { CounterpartyWho, QuickSortQuestion, WhoQuestion } from '../types';
import { quickSortSkipsSaved, saveWhoSkip } from '../lib/quickSortSkips';
import { WhoStep } from './WhoStep';
import { QuickSortPattern } from './QuickSortPattern';
import { patternLine } from '../lib/payeePattern';
import { fmt } from '../pages/reportSections/reportFormat';

/** The pattern line reads a Quick sort question; a who question carries the same payee fields. */
function asPatternQuestion(w: WhoQuestion): QuickSortQuestion {
  return {
    id: w.anchorTransactionId, anchorTransactionId: w.anchorTransactionId, kind: 'SHOP', payee: w.payee,
    payments: w.payments, total: w.total, latestDate: w.latestDate, largeOneOff: false, currentCategory: null,
    answers: [], samples: w.samples, allPayments: w.allPayments, firstDate: w.firstDate,
    typicalLow: w.typicalLow, typicalHigh: w.typicalHigh, recent: w.recent,
  };
}

/** Query keys that show who a payee is; refreshed when the window closes. */
// Every money figure: saying a payee is a business also puts back what a person's service tag filed
// there, which moves budgets and the dashboard as well as the lists.
const AFFECTED_QUERIES = [...MONEY_FIGURE_KEYS, 'reports'];

/**
 * "Tell us who" (who-is-this design, section 8.2): the month's payees nothing says who they are, one
 * at a time, asking only who -- never what for. An answer saves at once. Not sure skips the payee, and
 * the skip is saved on the server, so a refresh, another device or a later visit does not ask again
 * at once; the list says how many it left out, and "Ask the skipped ones again" brings them back.
 */
export function WhoIsThisModal({ month, open, onClose }: { month: string; open: boolean; onClose: () => void }) {
  // Mounted afresh on every opening, so a visit starts with nothing remembered from the last one.
  return open ? <WhoIsThisWindow month={month} onClose={onClose} /> : null;
}

/**
 * The server sends one page. Every payee dealt with on this visit is remembered here (`seen`), so a
 * page fetched again -- the next one, or the same one refetched while a skip is still saving -- never
 * asks it twice and never moves past one not yet asked.
 */
function WhoIsThisWindow({ month, onClose }: { month: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  // Which fetch of the list this visit is on: the next page, or the list after "Ask the skipped ones
  // again". Moved on only by the customer's own taps, so a list the server keeps sending cannot loop.
  const [round, setRound] = useState(0);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [skippedIds, setSkippedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whoQ = useQuery({
    queryKey: ['quick-sort-who', month, round],
    // After every skip taken so far is saved, or the list would ask them again.
    queryFn: async () => {
      await quickSortSkipsSaved();
      return transactionsApi.quickSortWho(month);
    },
    // Never shown from an earlier visit: a payee skipped since would be asked again.
    gcTime: 0,
    retry: false,
  });
  const batch = whoQ.data;
  const current = batch?.questions.find((q) => !seen.has(q.id));

  function close() {
    for (const key of AFFECTED_QUERIES) void queryClient.invalidateQueries({ queryKey: [key] });
    onClose();
  }

  const panelRef = useDialogA11y({ onClose: close });

  // "3 of 12": the ones dealt with on this visit, and the list's count of the rest.
  const doneHere = batch ? batch.questions.filter((q) => seen.has(q.id)).length : 0;
  const ofAll = seen.size - doneHere + (batch?.total ?? 0);
  // The list counts the skips the server has; one skipped here it does not have yet is still in it.
  const skipped = (batch?.skipped ?? 0) + (batch ? batch.questions.filter((q) => skippedIds.has(q.id)).length : 0);

  function markDone(id: string) {
    const next = new Set(seen).add(id);
    setSeen(next);
    // The page was the first of several: fetch the next, which leaves out the ones answered or skipped.
    if (batch && !batch.questions.some((q) => !next.has(q.id)) && batch.total > batch.questions.length) {
      setRound((r) => r + 1);
    }
  }

  async function pick(who: CounterpartyWho | null) {
    if (!current) return;
    setError(null);
    if (who) {
      setSaving(true);
      try {
        await transactionsApi.setCounterparty(current.anchorTransactionId, who);
      } catch {
        setError("We couldn't save that. Please try again.");
        return;
      } finally {
        setSaving(false);
      }
    } else {
      saveWhoSkip(current.id);
      setSkippedIds((s) => new Set(s).add(current.id));
    }
    markDone(current.id);
  }

  async function askSkippedAgain() {
    setSaving(true);
    setError(null);
    try {
      await quickSortSkipsSaved();
      await transactionsApi.quickSortWhoAskSkippedAgain();
      // The answered ones are gone from the list on the server; the skipped ones come back.
      setSeen(new Set());
      setSkippedIds(new Set());
      setRound((r) => r + 1);
    } catch {
      setError("We couldn't bring the skipped payees back. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/40" onClick={close} />
      <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center p-4">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="who-is-this-title" tabIndex={-1}
          className="pointer-events-auto max-h-[85vh] w-full max-w-md overflow-y-auto rounded-xl2 border border-border bg-card p-5 shadow-soft">
          <div className="mb-4 flex items-center justify-between">
            <h3 id="who-is-this-title" className="text-sm font-semibold text-ink">Tell us who</h3>
            <button type="button" onClick={close} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          {whoQ.isPending && <p className="text-sm text-muted">Loading…</p>}
          {whoQ.isError && !batch && <p className="text-sm text-danger">We couldn't load the payees. Please try again.</p>}
          {current ? (
            <div className="space-y-3">
              <p className="text-xs text-muted">{seen.size + 1} of {ofAll}</p>
              <div>
                <p className="text-base font-semibold text-ink">{current.payee}</p>
                {patternLine(asPatternQuestion(current))
                  ? <QuickSortPattern key={current.anchorTransactionId} question={asPatternQuestion(current)} showWaiting={false} />
                  : <p className="text-xs text-muted">{current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmt(current.total)}</p>}
              </div>
              <WhoStep value={undefined} onPick={(w) => void pick(w)} disabled={saving} />
            </div>
          ) : batch && (
            <div className="space-y-3">
              <p className="text-sm text-ink">That's everyone for this month.</p>
              {skipped > 0 && (
                <>
                  <p className="text-sm text-muted">
                    You skipped {skipped} {skipped === 1 ? "payee. It's" : "payees. They're"} still not known.
                  </p>
                  <button type="button" disabled={saving} onClick={() => void askSkippedAgain()}
                    className="rounded-lg border border-border px-3 py-2 text-sm text-ink hover:bg-black/5 disabled:opacity-60">
                    Ask the skipped ones again
                  </button>
                </>
              )}
              <button type="button" onClick={close}
                className="rounded-lg border border-border px-3 py-2 text-sm text-ink hover:bg-black/5">
                Done
              </button>
            </div>
          )}
          {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        </div>
      </div>
    </>
  );
}
