import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { transactionsApi } from '../../api/endpoints';
import { useDialogA11y } from '../../design-system';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { rowTitle } from '../../lib/rowTitle';
import { rupees } from '../../pages/dashboard/rupees';
import type { Transaction } from '../../types';

/**
 * Phase 6. Pick the OTHER leg of a manual transfer -- a keyword search over this same user's
 * transactions (transactionsApi.search, the same endpoint the main Ledger table itself uses),
 * rather than a dedicated lookup endpoint: this modal needs nothing search() doesn't already do
 * (keyword match, pagination, excludes soft-deleted rows), and a second, parallel "find a
 * transaction" mechanism would be a second place to keep in sync with the first.
 *
 * Client-side, not server-side, exclusions: `transaction.id` itself, and anything already at
 * `reconciliationStatus === 'TRANSFER'` (TransactionService.markTransfer would reject the latter
 * anyway -- filtering it out of the list up front means the picker never offers a choice the
 * confirm step will just bounce). TransactionDto carries `reconciliationStatus`, not the entity's
 * own `isTransfer` boolean or `transferPairId` -- neither is on the wire.
 */
export function MarkTransferModal({
  transaction, onClose, onMarked,
}: { transaction: Transaction; onClose: () => void; onMarked: (latest: Transaction) => void }) {
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebouncedValue(keyword, 300);
  const [marking, setMarking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: results, isLoading } = useQuery({
    queryKey: ['transfer-candidates', transaction.type, debouncedKeyword],
    // Only ten come back, so the wrong direction is left out by the server and not after.
    queryFn: () => transactionsApi.search({ keyword: debouncedKeyword || undefined, type: transaction.type === 'INCOME' ? 'EXPENSE' : 'INCOME', size: 10, sortField: 'date', sortDir: 'desc' }),
    enabled: debouncedKeyword.length > 0,
  });

  const candidates = (results?.content ?? [])
    // A one-sided own-account transfer (no partner yet) is exactly what the user may be looking
    // for here; a transfer that already has its pair is not.
    // The other side of a transfer is on another account and goes the other way; the server refuses
    // anything else ("A transfer must be between two different accounts", "one income and one
    // expense leg"), so offering it only led to an error.
    .filter((c) => c.id !== transaction.id && c.accountId !== transaction.accountId && c.type !== transaction.type
      && (c.reconciliationStatus !== 'TRANSFER' || c.awaitingTransferPartner === true));

  async function pick(candidate: Transaction) {
    setMarking(true);
    setError(null);
    try {
      onMarked(await transactionsApi.markTransfer(transaction.id, candidate.id));
    } catch (e: any) {
      setError(e.response?.data?.message ?? "We couldn't mark these as a transfer. Please try again.");
      setMarking(false);
    }
  }

  const panelRef = useDialogA11y({ onClose });

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="mark-transfer-title" tabIndex={-1} className="glass-menu rounded-xl2 w-full max-w-md p-5 pointer-events-auto">
          <div className="flex items-center justify-between mb-3">
            <h3 id="mark-transfer-title" className="font-semibold text-ink text-sm">Mark as a transfer</h3>
            <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>

          <p className="text-xs text-muted mb-1">
            {rowTitle(transaction)} · {rupees(transaction.amount)} ·{' '}
            {transaction.type === 'INCOME' ? 'Income' : 'Expense'}
          </p>
          <p className="text-xs text-muted mb-3">
            Find the {transaction.type === 'INCOME' ? 'expense' : 'income'} on the other account this money moved to or from.
          </p>

          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="Search by description, merchant, or bank…"
            autoFocus
            className="w-full border border-border rounded-lg px-3 py-2 text-sm mb-3"
          />

          {error && <p className="text-danger text-xs mb-2">{error}</p>}

          <div className="max-h-64 overflow-y-auto -mx-1">
            {debouncedKeyword.length === 0 ? (
              <p className="text-muted text-xs px-1">Start typing to search your transactions.</p>
            ) : isLoading ? (
              <p className="text-muted text-xs px-1">Searching…</p>
            ) : candidates.length === 0 ? (
              <p className="text-muted text-xs px-1">No matching transactions found.</p>
            ) : (
              <ul className="space-y-1">
                {candidates.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      disabled={marking}
                      onClick={() => void pick(c)}
                      className="w-full text-left px-2 py-2 rounded-lg hover:bg-black/[0.03] disabled:opacity-50 flex items-center justify-between gap-2"
                    >
                      <span className="min-w-0">
                        <span className="block text-ink text-sm truncate">{rowTitle(c)}</span>
                        <span className="block text-muted text-2xs">{c.date}</span>
                      </span>
                      <span className={`text-sm font-medium whitespace-nowrap ${c.type === 'INCOME' ? 'text-success' : 'text-danger'}`}>
                        {c.type === 'INCOME' ? '+' : '-'}{rupees(c.amount)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
