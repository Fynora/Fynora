import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { eventsApi, type EventRequest } from '../api/endpoints';
import { Button, FinoraCard, Skeleton } from '../design-system';
import { EventForm } from '../components/people/EventForm';
import { dateRange, eventPath, orderEvents } from '../lib/events';
import { rupees, serverMessage } from '../lib/people';
import { trackNavigation } from '../lib/trackNavigation';

const STATUS_WORD = { ACTIVE: null, FINISHED: 'Finished', ARCHIVED: 'Archived' } as const;

/** Events (people spec Part 16): trips and other occasions, each a page of what it cost and who owes. */
export default function Events() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const eventsQ = useQuery({ queryKey: ['people', 'events'], queryFn: () => eventsApi.list() });
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = useMemo(() => orderEvents(eventsQ.data ?? [], showArchived), [eventsQ.data, showArchived]);
  const anyArchived = (eventsQ.data ?? []).some((e) => e.status === 'ARCHIVED');

  async function create(req: EventRequest) {
    setBusy(true);
    setFailed(null);
    try {
      const made = await eventsApi.create(req);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
      void navigate(eventPath(made.id));
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save the event. Please try again."));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <Link to="/app/people" onClick={() => trackNavigation('people', 'contextual')} className="inline-flex items-center gap-1 text-xs font-medium text-primary">
        <ChevronLeft size={14} aria-hidden /> People
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl md:text-3xl font-bold text-ink font-display">Events</h1>
        {!adding && <Button size="sm" onClick={() => setAdding(true)}>New event</Button>}
      </div>

      {adding && (
        <FinoraCard>
          <EventForm busy={busy} onSave={(req) => void create(req)} onCancel={() => { setAdding(false); setFailed(null); }} />
          {failed && <p role="alert" className="mt-2 text-xs text-danger">{failed}</p>}
        </FinoraCard>
      )}

      {eventsQ.isLoading ? (
        <Skeleton.Region label="Loading your events">
          <Skeleton.Block className="h-32 w-full" />
        </Skeleton.Region>
      ) : !eventsQ.data ? (
        <FinoraCard>
          <p className="text-sm text-muted">We couldn&apos;t load your events.</p>
          <Button className="mt-3" size="sm" variant="secondary" onClick={() => void eventsQ.refetch()}>Try again</Button>
        </FinoraCard>
      ) : eventsQ.data.length === 0 ? (
        <FinoraCard>
          <p className="text-sm text-muted">Group a trip&apos;s payments to see what it cost and who owes you.</p>
        </FinoraCard>
      ) : (
        <FinoraCard>
          {shown.length === 0 && <p className="text-sm text-muted">All your events are archived.</p>}
          <ul>
            {shown.map((e) => {
              const dates = dateRange(e.startDate, e.endDate);
              const word = STATUS_WORD[e.status];
              return (
                <li key={e.id} data-testid="event-row" className="border-b border-dashed last:border-b-0">
                  <Link to={eventPath(e.id)} className="flex items-center gap-3 py-2.5 hover:bg-black/[0.02]">
                    <span className="flex-1 min-w-0">
                      <span className="flex items-center gap-2 min-w-0">
                        <span data-testid="event-name" className="truncate text-sm font-medium text-ink">{e.name}</span>
                        {word && <span className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-black/[0.05] text-muted">{word}</span>}
                      </span>
                      {dates && <span className="block text-xs text-muted">{dates}</span>}
                      <span className="block text-xs text-muted">
                        {`${e.billCount} ${e.billCount === 1 ? 'payment' : 'payments'} · ${rupees(e.total)}`}
                      </span>
                    </span>
                    <ChevronRight size={14} className="text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
          {anyArchived && (
            <label className="mt-2 flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={showArchived} onChange={(ev) => setShowArchived(ev.target.checked)} />
              Show archived
            </label>
          )}
        </FinoraCard>
      )}
    </div>
  );
}
