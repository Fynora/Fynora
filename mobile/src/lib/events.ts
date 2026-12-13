import type { EventFigures, EventListItem } from '../api/endpoints';
import { PEOPLE_EVENT_BILL_TAKEN } from '../api/errorCodes';
import { fmtDate, withSep, fromLocalDateString } from './format';

/** One figure on the trip page, in the spec's words (people spec Part 16, section 7). */
export interface FigureRow { label: string; amount: number }

/** The trip figures in order. You owe and Net only once the user owes someone on the trip: until
 *  then Net is the same as Owed to you, and You owe would always read zero. */
export function figureRows(f: EventFigures): FigureRow[] {
  const rows: FigureRow[] = [
    { label: 'Trip total', amount: f.total },
    { label: 'You paid', amount: f.youPaid },
    { label: 'Your share', amount: f.yourShare },
    { label: 'Owed to you', amount: f.owedToYou },
  ];
  if (f.youOwe > 0) rows.push({ label: 'You owe', amount: f.youOwe }, { label: 'Net', amount: f.net });
  return rows;
}

const RANK: Record<EventListItem['status'], number> = { ACTIVE: 0, FINISHED: 1, ARCHIVED: 2 };

/** Active first, then finished; archived only when asked for. The server's order is kept within each. */
export function orderEvents(list: EventListItem[], showArchived: boolean): EventListItem[] {
  return list
    .filter((e) => showArchived || e.status !== 'ARCHIVED')
    .map((e, i) => ({ e, i }))
    .sort((a, b) => RANK[a.e.status] - RANK[b.e.status] || a.i - b.i)
    .map(({ e }) => e);
}

/** "3 Dec": the start of a range in one year. */
export function dayMonth(d: string): string {
  return withSep(fromLocalDateString(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

/** "3 Dec – 7 Dec 2026", "From 3 Dec 2026", "Until 7 Dec 2026", or null with no dates. */
export function dateRange(start: string | null, end: string | null): string | null {
  if (start && end) {
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    return `${sameYear ? dayMonth(start) : fmtDate(start)} – ${fmtDate(end)}`;
  }
  if (start) return `From ${fmtDate(start)}`;
  if (end) return `Until ${fmtDate(end)}`;
  return null;
}

/** The payment is already in another event (the server asks for move first). */
export function isTaken(err: unknown): boolean {
  return (err as { response?: { data?: { errorCode?: string } } } | null)?.response?.data?.errorCode === PEOPLE_EVENT_BILL_TAKEN;
}

/** The server takes at most this many payments in one request (EventService.MAX_BILLS_AT_ONCE). */
export const MAX_BILLS_AT_ONCE = 200;

/** Tick or untick a payment in the picker. At the server's limit a new tick is refused (the same list
 *  back); unticking always works. */
export function toggleChosen(chosen: string[], id: string): string[] {
  if (chosen.includes(id)) return chosen.filter((x) => x !== id);
  return chosen.length < MAX_BILLS_AT_ONCE ? [...chosen, id] : chosen;
}

/** A payment the server found in another event, with that event's name (may be empty). */
export interface TakenBill { billId: string; eventId: string; eventName: string }

/** The payments a refusal says are in other events; empty when the server sent no usable list. */
export function takenOf(err: unknown): TakenBill[] {
  const raw = (err as { response?: { data?: { details?: { taken?: unknown } } } } | null)?.response?.data?.details?.taken;
  if (!Array.isArray(raw)) return [];
  const ok = raw.every((t) => t && typeof t === 'object'
    && typeof (t as TakenBill).billId === 'string' && typeof (t as TakenBill).eventId === 'string'
    && typeof (t as TakenBill).eventName === 'string');
  return ok ? (raw as TakenBill[]) : [];
}

/** The picker's question before moving payments out of other events: which payment, and from where. */
export function moveQuestion(taken: TakenBill[], titleOf: (billId: string) => string | null): string {
  const names = [...new Set(taken.map((t) => t.eventName).filter((n) => n !== ''))];
  if (taken.length === 1) {
    const title = titleOf(taken[0].billId);
    if (title && names.length === 1) return `${title} is in ${names[0]}. Move it here?`;
    if (names.length === 1) return `One of these is in ${names[0]}. Move it here?`;
    return 'One of these is in another event. Move it here?';
  }
  if (taken.length === 0) return 'One of these is in another event. Move it here?';
  if (names.length === 1 && taken.every((t) => t.eventName === names[0])) {
    return `${taken.length} of these are in ${names[0]}. Move them here?`;
  }
  return names.length > 0
    ? `${taken.length} of these are in other events (${names.join(', ')}). Move them here?`
    : `${taken.length} of these are in other events. Move them here?`;
}
