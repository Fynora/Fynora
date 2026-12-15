import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { eventsApi, transactionsApi, type TripEvent } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { Button, useDialogA11y } from '../../design-system';
import { MAX_BILLS_AT_ONCE, isTaken, moveQuestion, takenOf, toggleChosen, type TakenBill } from '../../lib/events';
import { dayMonth, rupees, serverMessage } from '../../lib/people';

const PAGE_SIZE = 50;

/**
 * Add the user's payments to an event (people spec Part 16). It opens on the event's dates when it
 * has them; "All dates" is one tap away, since a flight is often booked months before the trip.
 */
export function EventBillPicker({ event, onClose }: { event: TripEvent; onClose: () => void }) {
  const queryClient = useQueryClient();
  const hasDates = event.startDate !== null || event.endDate !== null;
  const [allDates, setAllDates] = useState(!hasDates);
  const [keyword, setKeyword] = useState('');
  const [searchFor, setSearchFor] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  /** Set while asking to move: the payments the server found in other events (may be empty). */
  const [asking, setAsking] = useState<TakenBill[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });
  const inEvent = useMemo(() => new Set(event.bills.map((b) => b.txnId)), [event.bills]);

  // The search waits for a pause in typing, so each letter is not a request.
  useEffect(() => {
    const timer = setTimeout(() => setSearchFor(keyword.trim()), 300);
    return () => clearTimeout(timer);
  }, [keyword]);

  const paymentsQ = useInfiniteQuery({
    queryKey: ['people', 'events', 'pick', event.id, allDates, searchFor],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => transactionsApi.search({
      type: 'EXPENSE',
      status: 'OK',
      dateFrom: allDates ? undefined : event.startDate ?? undefined,
      dateTo: allDates ? undefined : event.endDate ?? undefined,
      keyword: searchFor || undefined,
      page: pageParam,
      size: PAGE_SIZE,
    }),
    getNextPageParam: (last) => (last.page + 1 < last.totalPages ? last.page + 1 : undefined),
  });
  const payments = paymentsQ.data?.pages.flatMap((p) => p.content) ?? [];
  const full = chosen.length >= MAX_BILLS_AT_ONCE;

  // Stable, so a tick re-renders only its own row (PickRow is memoised); with several pages loaded,
  // re-rendering every row on each tick was the slow part.
  // A changed choice drops an open move question: Move must only ever move what the question named.
  const toggle = useCallback((id: string) => {
    setChosen((c) => toggleChosen(c, id));
    setAsking(null);
  }, []);

  function titleOf(id: string): string | null {
    const t = payments.find((p) => p.id === id);
    return t ? t.merchant || t.description : null;
  }

  /** Unticks the payments that are in other events; the rest stay chosen for Add. */
  function leaveOut(taken: TakenBill[]) {
    const out = new Set(taken.map((t) => t.billId));
    setChosen((c) => c.filter((id) => !out.has(id)));
    setAsking(null);
  }

  async function add(move: boolean) {
    setBusy(true);
    setFailed(null);
    setAsking(null);
    try {
      await eventsApi.addBills(event.id, chosen, move);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
      onClose();
    } catch (err) {
      if (!move && isTaken(err)) setAsking(takenOf(err));
      else setFailed(serverMessage(err, "We couldn't add those payments. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={busy ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="event-picker-title" tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto max-h-[85vh] flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <h3 id="event-picker-title" className="font-semibold text-ink text-sm">{`Add payments to ${event.name}`}</h3>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>

          {hasDates && (
            <div className="flex gap-1 mb-2">
              <button type="button" aria-pressed={!allDates} onClick={() => setAllDates(false)}
                className={`text-xs px-2 py-1 rounded ${!allDates ? 'bg-black/[0.08] text-ink' : 'text-muted'}`}>Trip dates</button>
              <button type="button" aria-pressed={allDates} onClick={() => setAllDates(true)}
                className={`text-xs px-2 py-1 rounded ${allDates ? 'bg-black/[0.08] text-ink' : 'text-muted'}`}>All dates</button>
            </div>
          )}
          <input type="search" aria-label="Search payments" placeholder="Search payments" value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            className="mb-2 border border-border rounded-lg px-3 py-2 bg-transparent text-sm text-ink outline-none" />

          <div className="flex-1 min-h-0 overflow-y-auto">
            {paymentsQ.isLoading ? (
              <p className="text-sm text-muted py-2">Loading payments…</p>
            ) : !paymentsQ.data ? (
              <p className="text-sm text-muted py-2">We couldn&apos;t load your payments.</p>
            ) : payments.length === 0 ? (
              <p className="text-sm text-muted py-2">No payments here.</p>
            ) : (
              <ul>
                {payments.map((t) => {
                  const already = inEvent.has(t.id);
                  const ticked = chosen.includes(t.id);
                  return (
                    <PickRow key={t.id} t={t} already={already} checked={already || ticked}
                      disabled={already || busy || (full && !ticked)} onToggle={toggle} />
                  );
                })}
              </ul>
            )}
            {paymentsQ.hasNextPage && (
              <Button className="mt-2" size="sm" variant="secondary" disabled={paymentsQ.isFetchingNextPage}
                onClick={() => void paymentsQ.fetchNextPage()}>Load more</Button>
            )}
          </div>

          {full && <p className="mt-2 text-xs text-muted">Up to 200 at a time.</p>}
          {asking && (
            <div role="alertdialog" aria-label="Move it here?" className="mt-2 rounded-lg border border-border p-3 space-y-2">
              <p className="text-sm text-ink">{moveQuestion(asking, titleOf)}</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => void add(true)}>Move</Button>
                {asking.length > 0 && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => leaveOut(asking)}>
                    {asking.length === 1 ? 'Leave it out' : 'Leave them out'}
                  </Button>
                )}
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>
              </div>
            </div>
          )}
          {failed && <p role="alert" className="mt-2 text-xs text-danger">{failed}</p>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" disabled={busy || chosen.length === 0 || asking !== null} onClick={() => void add(false)}>
              {chosen.length === 0 ? 'Add' : `Add ${chosen.length}`}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
          </div>
        </div>
      </div>
    </>
  );
}

const PickRow = memo(function PickRow({ t, already, checked, disabled, onToggle }: {
  t: Transaction; already: boolean; checked: boolean; disabled: boolean; onToggle: (id: string) => void;
}) {
  const title = t.merchant || t.description;
  return (
    <li className="border-b border-dashed last:border-b-0">
      <label className="flex items-center gap-3 py-2 text-sm">
        <input type="checkbox" checked={checked} disabled={disabled}
          aria-label={`${title}, ${dayMonth(t.date)}, ${rupees(Math.abs(t.amount))}`}
          onChange={() => onToggle(t.id)} />
        <span className="flex-1 min-w-0">
          <span className="block truncate text-ink">{title}</span>
          <span className="block text-xs text-muted">{already ? `${dayMonth(t.date)} · in this event` : dayMonth(t.date)}</span>
        </span>
        <span className="text-ink">{rupees(Math.abs(t.amount))}</span>
      </label>
    </li>
  );
});
