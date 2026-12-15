import { useState } from 'react';
import type { EventRequest } from '../../api/endpoints';
import { Button } from '../../design-system';

/** The server's limit on an event's name (EventService.MAX_NAME). */
export const MAX_EVENT_NAME = 60;

/**
 * An event's name and optional dates (people spec Part 16). Dates only pre-filter the payment
 * picker; a payment outside them can still be added.
 */
export function EventForm({ initial, busy, onSave, onCancel }: {
  initial?: EventRequest;
  busy: boolean;
  onSave: (req: EventRequest) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [start, setStart] = useState(initial?.startDate ?? '');
  const [end, setEnd] = useState(initial?.endDate ?? '');
  const backwards = start !== '' && end !== '' && end < start;
  const canSave = !busy && name.trim() !== '' && !backwards;

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) onSave({ name: name.trim(), startDate: start || null, endDate: end || null });
      }}
    >
      <label className="block text-sm">
        <span className="text-muted">Name</span>
        <input
          aria-label="Event name"
          value={name}
          maxLength={MAX_EVENT_NAME}
          disabled={busy}
          placeholder="Goa trip"
          onChange={(e) => setName(e.target.value)}
          className="mt-1 w-full border border-border rounded-lg px-3 py-2 bg-transparent text-ink"
        />
      </label>
      <div className="flex gap-3">
        <label className="flex-1 text-sm">
          <span className="text-muted">Starts</span>
          <input type="date" aria-label="Starts" value={start} disabled={busy} onChange={(e) => setStart(e.target.value)}
            className="mt-1 w-full border border-border rounded-lg px-3 py-2 bg-transparent text-ink" />
        </label>
        <label className="flex-1 text-sm">
          <span className="text-muted">Ends</span>
          <input type="date" aria-label="Ends" value={end} min={start || undefined} disabled={busy} onChange={(e) => setEnd(e.target.value)}
            className="mt-1 w-full border border-border rounded-lg px-3 py-2 bg-transparent text-ink" />
        </label>
      </div>
      <p className="text-xs text-muted">Dates are optional. Payments outside them can still be added.</p>
      {backwards && <p role="alert" className="text-xs text-danger">Choose an end date on or after the start date.</p>}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={!canSave}>Save</Button>
        <Button size="sm" type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
