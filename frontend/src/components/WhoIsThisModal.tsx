import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MONEY_FIGURE_KEYS } from '../lib/invalidateMoneyFigures';
import { X } from 'lucide-react';
import { transactionsApi } from '../api/endpoints';
import { useDialogA11y } from '../design-system';
import type { CounterpartyWho, QuickSortQuestion, WhoQuestion } from '../types';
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
 * at a time, asking only who -- never what for. An answer saves at once; Not sure moves on for this
 * visit only.
 */
export function WhoIsThisModal({ month, open, onClose }: { month: string; open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [questions, setQuestions] = useState<WhoQuestion[] | null>(null);
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setQuestions(null);
    setIndex(0);
    setError(null);
    transactionsApi.quickSortWho(month, 0)
      .then((b) => { if (!cancelled) setQuestions(b.questions); })
      .catch(() => { if (!cancelled) setError("We couldn't load the payees. Please try again."); });
    return () => { cancelled = true; };
  }, [open, month]);

  function close() {
    for (const key of AFFECTED_QUERIES) void queryClient.invalidateQueries({ queryKey: [key] });
    onClose();
  }

  const panelRef = useDialogA11y({ onClose: close });
  if (!open) return null;
  const current = questions && index < questions.length ? questions[index] : undefined;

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
    }
    setIndex((i) => i + 1);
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
          {questions === null && !error && <p className="text-sm text-muted">Loading…</p>}
          {current ? (
            <div className="space-y-3">
              <p className="text-xs text-muted">{index + 1} of {questions!.length}</p>
              <div>
                <p className="text-base font-semibold text-ink">{current.payee}</p>
                {patternLine(asPatternQuestion(current))
                  ? <QuickSortPattern key={current.anchorTransactionId} question={asPatternQuestion(current)} showWaiting={false} />
                  : <p className="text-xs text-muted">{current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmt(current.total)}</p>}
              </div>
              <WhoStep value={undefined} onPick={(w) => void pick(w)} disabled={saving} />
            </div>
          ) : questions !== null && (
            <div className="space-y-3">
              <p className="text-sm text-ink">That's everyone for this month.</p>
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
