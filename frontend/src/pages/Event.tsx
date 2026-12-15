import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveArrowUp, CheckCheck, ChevronLeft, ChevronRight, CirclePlus, HandCoins, Pencil, RotateCcw, Trash, Users, X } from 'lucide-react';
import { eventsApi, type EventBill, type EventPerson, type EventRequest, type OtherBill, type TripEvent } from '../api/endpoints';
import { Button, FinoraCard, Skeleton } from '../design-system';
import { EventForm } from '../components/people/EventForm';
import { SplitBillModal } from '../components/people/SplitBillModal';
import { BillPickerModal } from '../components/people/BillPickerModal';
import { EventBillPicker } from '../components/people/EventBillPicker';
import { FriendBillForm } from '../components/people/FriendBillForm';
import { TripSettle } from '../components/people/TripSettle';
import { ActionTile, ActionTiles } from '../components/people/ActionTile';
import { personPath } from '../components/people/WithPeopleCard';
import { useInvalidateMoneyFigures } from '../lib/invalidateMoneyFigures';
import { dateRange, figureRows } from '../lib/events';
import { dayMonth, rupees, serverMessage } from '../lib/people';

const STATUS_WORD = { ACTIVE: 'Active', FINISHED: 'Finished', ARCHIVED: 'Archived' } as const;

/** Whether the server said there is no such event (deleted elsewhere, or someone else's id). */
function isGone(err: unknown): boolean {
  return (err as { response?: { status?: number } } | null)?.response?.status === 404;
}

/**
 * One event's page (people spec Part 16, section 7): what the trip cost, the user's share, who owes
 * what, office money apart, and its payments. Every figure is the server's.
 */
export default function EventPage() {
  const { eventId = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const eventQ = useQuery({ queryKey: ['people', 'events', eventId], queryFn: () => eventsApi.get(eventId) });
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<EventBill | null>(null);
  const [linking, setLinking] = useState<EventBill | null>(null);
  const [picking, setPicking] = useState(false);
  // Part 16 PR 3: a bill someone else paid -- 'new' to add one, or the one being looked at.
  const [friendBill, setFriendBill] = useState<OtherBill | 'new' | null>(null);
  const [added, setAdded] = useState<{ id: string; note: string } | null>(null);
  // Kept by key: the panel shows the trip's latest row for them once the trip is read again after a settle.
  const [settling, setSettling] = useState<EventPerson | null>(null);

  /** gone: an event just deleted. Its own query is left alone: refetching it would only answer 404. */
  const refresh = (gone?: string) => queryClient.invalidateQueries({
    queryKey: ['people', 'events'],
    predicate: gone ? (q) => q.queryKey[2] !== gone : undefined,
  });

  async function write(call: () => Promise<unknown>, after?: () => void, gone?: string) {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    try {
      await call();
      after?.();
      await refresh(gone);
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  const e = eventQ.data;
  if (eventQ.isLoading) {
    return (
      <Skeleton.Region label="Loading the event">
        <Skeleton.Block className="h-48 w-full max-w-2xl" />
      </Skeleton.Region>
    );
  }
  if (!e) {
    return (
      <div className="space-y-4 max-w-2xl">
        <FinoraCard>
          {isGone(eventQ.error) ? (
            <>
              <p className="text-sm text-muted">This event isn&apos;t there any more.</p>
              <Link to="/app/events" className="mt-3 inline-block text-sm font-medium text-primary">Events</Link>
            </>
          ) : (
            <>
              <p className="text-sm text-muted">We couldn&apos;t load this event.</p>
              <Button className="mt-3" size="sm" variant="secondary" onClick={() => void eventQ.refetch()}>Try again</Button>
            </>
          )}
        </FinoraCard>
      </div>
    );
  }

  const base: EventRequest = { name: e.name, startDate: e.startDate, endDate: e.endDate };
  const otherBills = e.otherBills ?? [];
  // Every payment still in the event, counted or not, and each bill a friend paid: the Events list counts
  // the same way.
  const count = e.bills.length + otherBills.length;
  const header = [dateRange(e.startDate, e.endDate), `${count} ${count === 1 ? 'payment' : 'payments'}`, STATUS_WORD[e.status]]
    .filter(Boolean).join(' · ');

  return (
    <div className="space-y-6 max-w-2xl">
      <Link to="/app/events" className="inline-flex items-center gap-1 text-xs font-medium text-primary">
        <ChevronLeft size={14} aria-hidden /> Events
      </Link>

      {editing ? (
        <FinoraCard>
          <EventForm initial={base} busy={busy} onCancel={() => setEditing(false)}
            onSave={(req) => void write(() => eventsApi.edit(e.id, req), () => setEditing(false))} />
        </FinoraCard>
      ) : (
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-ink font-display break-words">{e.name}</h1>
          <p className="text-sm text-muted">{header}</p>
          <ActionTiles className="mt-3 max-w-lg">
            <ActionTile icon={Pencil} label="Edit" disabled={busy} onClick={() => setEditing(true)} />
            <StatusButtons e={e} base={base} busy={busy} write={write} />
            <ActionTile icon={Trash} label="Delete" danger disabled={busy} onClick={() => setDeleting(true)} />
          </ActionTiles>
        </div>
      )}

      {deleting && (
        <div role="alertdialog" aria-label="Delete this event?" className="rounded-lg border border-border p-3 space-y-2">
          <p className="text-sm text-ink">{`Delete ${e.name}? Its payments and splits stay as they are.`}</p>
          <div className="flex gap-2">
            <Button size="sm" variant="danger" disabled={busy}
              onClick={() => void write(() => eventsApi.remove(e.id), () => { void navigate('/app/events'); }, e.id)}>Delete</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDeleting(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {failed && <p role="alert" className="text-xs text-danger">{failed}</p>}

      <FinoraCard>
        <dl className="grid grid-cols-2 gap-3">
          {figureRows(e.figures).map((r) => (
            <div key={r.label} data-testid={`figure-${r.label}`}>
              <dt className="text-xs text-muted">{r.label}</dt>
              <dd className="text-lg font-semibold text-ink">{rupees(r.amount)}</dd>
            </div>
          ))}
        </dl>
        {e.figures.office && (
          <section aria-label="Office to pay back" className="mt-4 border-t border-dashed pt-3">
            <p className="text-xs text-muted">Office to pay back</p>
            <p className="text-lg font-semibold text-ink">{rupees(e.figures.office.total)}</p>
            <p className="text-xs text-muted">
              {`received ${rupees(e.figures.office.received)} · waiting ${rupees(e.figures.office.waiting)}`}
            </p>
          </section>
        )}
      </FinoraCard>

      {e.people.length > 0 && (
        <FinoraCard>
          <h2 className="text-sm font-semibold text-ink mb-1">People</h2>
          <ul>
            {e.people.map((p) => (
              <li key={p.personKey} className="flex items-center gap-2 border-b border-dashed last:border-b-0">
                <Link to={personPath(p.personKey)} className="flex flex-1 min-w-0 items-center gap-3 py-2.5 hover:bg-black/[0.02]">
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="truncate text-sm font-medium text-ink">{p.name}</span>
                      {p.family && <span className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-black/[0.05] text-muted">Family</span>}
                    </span>
                    <PersonLine owedToYou={p.owedToYou} youOwe={p.youOwe} />
                  </span>
                  <ChevronRight size={14} className="text-muted" aria-hidden />
                </Link>
                {/* PR 4: settle with them from here, on their whole balance (R6: shown while the trip side is open). */}
                {(p.owedToYou > 0 || p.youOwe > 0) && (
                  <button
                    type="button"
                    aria-label={`Settle with ${p.name}`}
                    onClick={() => setSettling(p)}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-full bg-primary-light px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <HandCoins size={14} aria-hidden="true" />
                    Settle
                  </button>
                )}
              </li>
            ))}
          </ul>
        </FinoraCard>
      )}

      <FinoraCard>
        <h2 className="text-sm font-semibold text-ink">Payments</h2>
        <ActionTiles className="mt-2 mb-2">
          <ActionTile icon={Users} label="Someone else paid" disabled={busy} onClick={() => setFriendBill('new')} />
          <ActionTile icon={CirclePlus} label="Add payments" disabled={busy} onClick={() => setPicking(true)} />
        </ActionTiles>
        {added && (
          <p role="status" className="flex items-center gap-2 text-xs text-ink py-1">
            <span className="flex-1 min-w-0 truncate">{`Added ${added.note}.`}</span>
            <Button size="sm" variant="secondary" disabled={busy}
              onClick={() => void write(() => eventsApi.deleteOtherBill(e.id, added.id), () => { setAdded(null); refreshFigures(); })}>Undo</Button>
          </p>
        )}
        {otherBills.length > 0 && (
          <ul aria-label="Bills someone else paid">
            {otherBills.map((b) => (
              <li key={b.id} data-testid={`other-bill-${b.id}`} className="border-b border-dashed">
                <button type="button" onClick={() => setFriendBill(b)}
                  className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-black/[0.02]">
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-sm text-ink">{b.note}</span>
                    <span className="block text-xs text-muted">
                      {[dayMonth(b.date), `Paid by ${b.payerName}`, b.yourPart > 0 ? `your part ${rupees(b.yourPart)}` : 'not your part']
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="text-sm text-ink">{rupees(b.total)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {e.bills.length === 0 && otherBills.length === 0 ? (
          <p className="text-sm text-muted py-2">No payments in this event yet.</p>
        ) : (
          <ul>
            {e.bills.map((b) => (
              <li key={b.txnId} data-testid={`bill-${b.txnId}`} className="flex items-center gap-2 border-b border-dashed last:border-b-0">
                <button type="button" disabled={!b.counted} onClick={() => setSplitting(b)}
                  className="flex-1 min-w-0 flex items-center gap-3 py-2.5 text-left hover:bg-black/[0.02] disabled:cursor-default">
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`truncate text-sm ${b.counted ? 'text-ink' : 'text-muted'}`}>{b.title}</span>
                      {!b.counted && (
                        <span className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-black/[0.05] text-muted">
                          {b.payingBack ? 'Paying back' : 'Not counted'}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted">
                      {[dayMonth(b.date), b.lent ? 'Lent' : null, b.split ? 'Split' : null, b.reimbursable ? 'Office' : null,
                        b.counted && b.split ? `your share ${rupees(b.yourShare)}` : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className={`text-sm ${b.counted ? 'text-ink' : 'text-muted line-through'}`}>{rupees(b.amount)}</span>
                </button>
                <button type="button" aria-label="Remove from event" disabled={busy}
                  onClick={() => void write(() => eventsApi.removeBill(e.id, b.txnId))}
                  className="p-1 text-muted hover:text-ink">
                  <X size={14} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </FinoraCard>

      {splitting && (
        <SplitBillModal
          transaction={{ id: splitting.txnId, amount: splitting.paymentAmount, date: splitting.date,
            description: splitting.title, merchant: splitting.title }}
          onClose={() => { setSplitting(null); void refresh(); }}
          onLinkIt={() => { setLinking(splitting); setSplitting(null); }}
        />
      )}
      {picking && <EventBillPicker event={e} onClose={() => setPicking(false)} />}
      {settling && (
        <TripSettle
          person={e.people.find((x) => x.personKey === settling.personKey) ?? settling}
          trip={{ name: e.name, billIds: new Set(e.bills.map((b) => b.txnId)), otherBillIds: new Set(otherBills.map((b) => b.id)) }}
          onClose={() => setSettling(null)}
        />
      )}
      {friendBill && (
        <FriendBillForm eventId={e.id} bill={friendBill === 'new' ? undefined : friendBill}
          onClose={() => setFriendBill(null)}
          onSaved={(trip) => {
            const before = new Set(otherBills.map((b) => b.id));
            const fresh = friendBill === 'new' ? (trip.otherBills ?? []).find((b) => !before.has(b.id)) : undefined;
            setAdded(fresh ? { id: fresh.id, note: fresh.note } : null);
            setFriendBill(null);
            void refresh();
          }} />
      )}
      {linking && (
        <BillPickerModal mode="credit"
          bill={{ txnId: linking.txnId, label: linking.title, amount: linking.paymentAmount, date: linking.date, category: null }}
          onClose={() => { setLinking(null); void refresh(); }} />
      )}
    </div>
  );
}

/** R3: both sides when both are owed, so the trip shows what nets out. */
function PersonLine({ owedToYou, youOwe }: { owedToYou: number; youOwe: number }) {
  if (owedToYou > 0 && youOwe > 0) {
    return <span className="block text-xs text-ink">{`owes you ${rupees(owedToYou)} · you owe ${rupees(youOwe)}`}</span>;
  }
  if (owedToYou > 0) return <span className="block text-xs text-success">{`owes you ${rupees(owedToYou)}`}</span>;
  if (youOwe > 0) return <span className="block text-xs text-danger">{`you owe ${rupees(youOwe)}`}</span>;
  return <span className="block text-xs text-muted">settled</span>;
}

/** Finished and archived are the user's words for a trip that is over; nothing about money changes. */
function StatusButtons({ e, base, busy, write }: {
  e: TripEvent;
  base: EventRequest;
  busy: boolean;
  write: (call: () => Promise<unknown>) => Promise<void>;
}) {
  const to = (status: TripEvent['status']) => () => void write(() => eventsApi.edit(e.id, { ...base, status }));
  return (
    <>
      {e.status === 'ACTIVE' && <ActionTile icon={CheckCheck} label="Mark finished" disabled={busy} onClick={to('FINISHED')} />}
      {e.status === 'FINISHED' && <ActionTile icon={RotateCcw} label="Mark active" disabled={busy} onClick={to('ACTIVE')} />}
      {e.status === 'ARCHIVED'
        ? <ActionTile icon={ArchiveArrowUp} label="Unarchive" disabled={busy} onClick={to('ACTIVE')} />
        : <ActionTile icon={Archive} label="Archive" disabled={busy} onClick={to('ARCHIVED')} />}
    </>
  );
}
