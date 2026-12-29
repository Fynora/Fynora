import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { transactionsApi } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { exactPaise } from '../../pages/dashboard/rupees';
import type { Transaction } from '../../types';

/**
 * Plan 6, Track B. Old-vs-new detail behind the "Bank Correction" badge, sourced from the
 * transaction's own AuditLog trail (TransactionService.correctionHistory) rather than any new
 * Transaction columns -- see AccountAggregatorTransactionDiffService's own class doc for why:
 * round 3's decision was "preserve + review task," never overwrite the row itself.
 */
export function BankCorrectionModal({
  transaction, onClose, onAcknowledged,
}: { transaction: Transaction; onClose: () => void; onAcknowledged: (latest: Transaction) => void }) {
  const [acknowledging, setAcknowledging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: history, isLoading, isError } = useQuery({
    queryKey: ['correction-history', transaction.id],
    queryFn: () => transactionsApi.correctionHistory(transaction.id),
  });

  function actionLabel(action: string): string {
    switch (action) {
      case 'ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED': return 'Bank reported a different value';
      case 'ACCOUNT_AGGREGATOR_TRANSACTION_MISSING': return 'No longer reported by the bank';
      case 'ACCOUNT_AGGREGATOR_CORRECTION_ACKNOWLEDGED': return 'You acknowledged this';
      default: return action;
    }
  }

  async function acknowledge() {
    setAcknowledging(true);
    setError(null);
    try {
      onAcknowledged(await transactionsApi.acknowledgeBankCorrection(transaction.id));
    } catch (e: any) {
      setError(e.response?.data?.message ?? "We couldn't mark this correction as seen. Please try again.");
      setAcknowledging(false);
    }
  }

  const panelRef = useDialogA11y({ onClose });

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="bank-correction-title" tabIndex={-1} className="glass-menu rounded-xl2 w-full max-w-sm p-5 pointer-events-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 id="bank-correction-title" className="font-semibold text-ink text-sm">Bank correction</h3>
            <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>

          <p className="text-xs text-muted mb-3">
            {transaction.description || transaction.merchant} · currently {exactPaise(transaction.amount)} in Fynora
          </p>

          {isLoading ? (
            <p className="text-muted text-xs">Loading…</p>
          ) : isError ? (
            <p className="text-danger text-xs">We couldn't load this correction's history. Please try again.</p>
          ) : (
            <ul className="space-y-3 mb-4">
              {(history ?? []).map((entry, i) => (
                <li key={i} className="text-xs">
                  <p className="text-ink font-medium">{actionLabel(entry.action)}</p>
                  {typeof entry.metadata.previousAmount !== 'undefined' && (
                    <p className="text-muted">
                      {exactPaise(Number(entry.metadata.previousAmount))} → {exactPaise(Number(entry.metadata.newAmount))}
                    </p>
                  )}
                  {typeof entry.metadata.amount !== 'undefined' && (
                    <p className="text-muted">{exactPaise(Number(entry.metadata.amount))} on {String(entry.metadata.txnDate ?? '')}</p>
                  )}
                  <p className="text-2xs text-muted">{new Date(entry.createdAt).toLocaleString()}</p>
                </li>
              ))}
            </ul>
          )}

          {error && <p className="text-danger text-xs mb-2">{error}</p>}

          <Button onClick={acknowledge} loading={acknowledging}>
            Acknowledge
          </Button>
        </div>
      </div>
    </>
  );
}
