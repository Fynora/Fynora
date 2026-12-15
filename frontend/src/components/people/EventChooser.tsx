import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays } from 'lucide-react';
import { eventsApi, type EventRef, type EventRequest } from '../../api/endpoints';
import { Button } from '../../design-system';
import { EventForm } from './EventForm';
import { eventPath, isTaken } from '../../lib/events';
import { serverMessage } from '../../lib/people';

/** What to ask before a move: from a known event, or one the server says the payment is in. */
interface Move { to: { id: string; name: string }; from: string | null }

const link = 'text-xs font-medium text-primary hover:underline disabled:opacity-50';

/**
 * Which event a payment is in, inline on the Split screen and the payment's details (people spec
 * Part 16). Each answer saves at once; it never waits for the split's Save. Moving a payment out
 * of another event always asks first.
 */
export function EventChooser({ billId }: { billId: string }) {
  const queryClient = useQueryClient();
  const currentQ = useQuery({ queryKey: ['people', 'events', 'of-bill', billId], queryFn: () => eventsApi.ofBill(billId) });
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<Move | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const listQ = useQuery({ queryKey: ['people', 'events'], queryFn: () => eventsApi.list(), enabled: open });
  const current: EventRef | null = currentQ.data ?? null;

  async function write(call: () => Promise<unknown>, onTaken?: () => void) {
    setBusy(true);
    setFailed(null);
    try {
      await call();
      setOpen(false);
      setAdding(false);
      setAsking(null);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
    } catch (err) {
      if (onTaken && isTaken(err)) onTaken();
      else setFailed(serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  const put = (to: { id: string; name: string }) => {
    if (current?.id === to.id) { setOpen(false); return; }
    if (current) { setAsking({ to, from: current.name }); return; }
    void write(() => eventsApi.addBills(to.id, [billId], false), () => setAsking({ to, from: null }));
  };

  async function createAndAdd(req: EventRequest) {
    setBusy(true);
    setFailed(null);
    try {
      const made = await eventsApi.create(req);
      setBusy(false);
      // A payment already in an event is moved only after asking, as from the list.
      if (current) setAsking({ to: { id: made.id, name: made.name ?? req.name }, from: current.name });
      else await write(() => eventsApi.addBills(made.id, [billId], false),
        () => setAsking({ to: { id: made.id, name: made.name ?? req.name }, from: null }));
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save the event. Please try again."));
      setBusy(false);
    }
  }

  if (currentQ.isLoading) return null;
  const active = (listQ.data ?? []).filter((e) => e.status === 'ACTIVE');

  return (
    <div className="mt-3 rounded-lg border border-border p-3 space-y-2" aria-label="Event" role="group">
      <div className="flex items-center gap-2">
        <CalendarDays size={14} className="text-muted" aria-hidden />
        {current ? (
          <Link to={eventPath(current.id)} className="flex-1 truncate text-sm text-ink hover:underline">{`In ${current.name}`}</Link>
        ) : currentQ.isError ? (
          // Not knowing is not the same as "Not in an event", and offering to add could move it unasked.
          <span className="flex-1 text-sm text-muted">We couldn&apos;t check which event this is in.</span>
        ) : (
          <span className="flex-1 text-sm text-muted">Not in an event</span>
        )}
        {!open && !currentQ.isError && (
          <button type="button" className={link} disabled={busy} onClick={() => setOpen(true)}>
            {current ? 'Change' : 'Add to event'}
          </button>
        )}
      </div>

      {open && !adding && (
        <div className="space-y-1">
          {listQ.isLoading && <p className="text-xs text-muted">Loading events…</p>}
          {active.map((e) => (
            <button key={e.id} type="button" disabled={busy} onClick={() => put(e)}
              className={`block w-full text-left text-sm px-2 py-1 rounded hover:bg-black/[0.04] ${e.id === current?.id ? 'font-semibold text-ink' : 'text-ink'}`}>
              {e.name}
            </button>
          ))}
          <div className="flex flex-wrap gap-3 pt-1">
            <button type="button" className={link} disabled={busy} onClick={() => setAdding(true)}>New event</button>
            {current && (
              <button type="button" className={link} disabled={busy}
                onClick={() => void write(() => eventsApi.removeBill(current.id, billId))}>Not in an event</button>
            )}
            <button type="button" className={link} disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}

      {open && adding && (
        <EventForm busy={busy} onSave={(req) => void createAndAdd(req)} onCancel={() => setAdding(false)} />
      )}

      {asking && (
        <div role="alertdialog" aria-label="Move this payment?" className="rounded-lg border border-border p-2 space-y-2">
          <p className="text-xs text-ink">
            {asking.from ? `Move it from ${asking.from} to ${asking.to.name}?`
              : `This payment is in another event. Move it to ${asking.to.name}?`}
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void write(() => eventsApi.addBills(asking.to.id, [billId], true))}>Move</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {failed && <p role="alert" className="text-xs text-danger">{failed}</p>}
    </div>
  );
}
