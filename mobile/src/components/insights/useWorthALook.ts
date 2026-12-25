import { useCallback, useMemo, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { aiInsightsApi, insightsApi, type InsightAcknowledgement, type LookAtResponse } from '../../api/endpoints';
import { withBypass } from '../../lib/changeSync';
import { ackEntry, isAcked, lookAtKey, lookAtRowsFromServer, rowAck, savedRef, type LookAtRow } from '../../lib/insightsFeed';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import type { TrackInsights } from './useInsightsEvents';

const ACKS = ['insight-acknowledgements'];
/** Every month's list. */
const LISTS = ['ai-insights', 'look-at'];
const NOT_SAVED = "We couldn't save that. Please try again.";

/** A row marked done on this visit, and where it stood. `done` is false once undone, until the list has it again. */
interface Kept { row: LookAtRow; at: number; done: boolean }
export interface ShownRow { row: LookAtRow; state: 'open' | 'done' | 'saved' }

/** What one visit to the page holds for one month's rows, so another month and back still offers Undo. */
interface MonthMemory {
  kept: Map<string, Kept>;
  /** The last change still being saved for each row. */
  queue: Map<string, Promise<void>>;
  /** The newest tap on each row. An earlier one's result is not shown over it. */
  turns: Map<string, object>;
}
export type VisitMemory = Map<string | null, MonthMemory>;

function memoryOf(visit: VisitMemory, month: string | null): MonthMemory {
  let memory = visit.get(month);
  if (!memory) visit.set(month, memory = { kept: new Map(), queue: new Map(), turns: new Map() });
  return memory;
}

/**
 * The "Worth a look" rows of one month and what can be done with them. Done is saved at once; its line stays,
 * with Undo, until the tab is left, also when the list is read again. Changes to one row reach the server in
 * the order they were made, so an Undo never overtakes the Done it takes back.
 */
export function useWorthALook(month: string | null, track: TrackInsights, visit: VisitMemory) {
  const client = useQueryClient();
  const listQ = useQuery({ queryKey: lookAtKey(month), queryFn: () => aiInsightsApi.lookAt(month ?? undefined), retry: false });
  const acksQ = useQuery({ queryKey: ACKS, queryFn: () => insightsApi.acknowledgements(), retry: false });
  const memory = memoryOf(visit, month);
  const [kept, setKept] = useState(() => new Map(memory.kept));
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo((): ShownRow[] => {
    const acks = new Set((acksQ.data ?? []).map((a) => ackEntry(a.kind, a.itemKey)));
    const out: ShownRow[] = (listQ.data ? lookAtRowsFromServer(listQ.data.rows) : [])
      .filter((row) => !kept.get(row.key)?.done && !isAcked(row, acks))
      .map((row) => ({ row, state: row.saved ? 'saved' : 'open' }));
    const listed = new Set(out.map((r) => r.row.key));
    // Lowest place first, so each goes back exactly where it stood.
    for (const k of [...kept.values()].sort((a, b) => a.at - b.at)) {
      if (!listed.has(k.row.key)) out.splice(Math.min(k.at, out.length), 0, { row: k.row, state: k.done ? 'done' : 'open' });
    }
    return out;
  }, [listQ.data, acksQ.data, kept]);

  const keep = useCallback((key: string, next: Kept | null) => {
    if (next) memory.kept.set(key, next); else memory.kept.delete(key);
    setKept(new Map(memory.kept));
  }, [memory]);

  const setAck = useCallback((entry: InsightAcknowledgement, on: boolean) =>
    client.setQueryData<InsightAcknowledgement[]>(ACKS, (list) => {
      const others = (list ?? []).filter((a) => !(a.kind === entry.kind && a.itemKey === entry.itemKey));
      return on ? [...others, entry] : others;
    }), [client]);

  /** In every month's list: a question about a person or a repeating payment is in them all, and the tab's
   *  dot reads the newest month's. */
  const setSaved = useCallback((key: string, saved: boolean) =>
    client.setQueriesData<LookAtResponse>({ queryKey: LISTS }, (list) =>
      list && { ...list, rows: list.rows.map((r) => (r.key === key ? { ...r, saved } : r)) }), [client]);

  /** Runs after whatever is still being saved for the same row. */
  const inOrder = useCallback((key: string, work: () => Promise<void>) => {
    const next = (memory.queue.get(key) ?? Promise.resolve()).then(work);
    memory.queue.set(key, next);
    void next.finally(() => { if (memory.queue.get(key) === next) memory.queue.delete(key); });
  }, [memory]);

  /** An answer asked for before a change was saved does not have it, and can still arrive: it is dropped for a new one.
   * Bypass: this is a read, and waiting for the change stamp would leave the old answer time to land. */
  function askAgain() {
    for (const queryKey of [LISTS, ACKS]) {
      if (client.isFetching({ queryKey }) > 0) withBypass(() => { void client.invalidateQueries({ queryKey }); });
    }
  }

  function change(
    row: LookAtRow, now: () => void, send: () => Promise<unknown>, back: () => void,
    after?: (newest: () => boolean) => unknown,
  ) {
    const turn = {};
    memory.turns.set(row.key, turn);
    const newest = () => memory.turns.get(row.key) === turn;
    setError(null);
    now();
    inOrder(row.key, async () => {
      try {
        await send();
      } catch {
        if (!newest()) return;
        hapticError();
        back();
        setError(NOT_SAVED);
        AccessibilityInfo.announceForAccessibility(NOT_SAVED);
        return;
      }
      if (!newest()) return;
      now();
      askAgain();
      await after?.(newest);
    });
  }

  const again = () => client.invalidateQueries({ queryKey: LISTS });

  function done(row: LookAtRow) {
    const ack = rowAck(row);
    if (!ack) return;
    track('INSIGHTS_ROW_DONE');
    const at = Math.max(rows.findIndex((r) => r.row.key === row.key), 0);
    change(row,
      () => { keep(row.key, { row, at, done: true }); setAck(ack, true); },
      () => insightsApi.acknowledge(ack.kind, ack.itemKey),
      () => { keep(row.key, null); setAck(ack, false); },
      () => hapticSuccess());
  }

  function undo(row: LookAtRow) {
    const ack = rowAck(row);
    const was = kept.get(row.key);
    if (!ack || !was) return;
    track('INSIGHTS_ROW_UNDONE');
    change(row,
      () => { keep(row.key, { ...was, done: false }); setAck(ack, false); },
      () => insightsApi.undoAcknowledge(ack.kind, ack.itemKey),
      () => { keep(row.key, was); setAck(ack, true); },
      // Once the list has the row again it stands there by itself.
      async (newest) => { await again(); if (newest()) keep(row.key, null); });
  }

  /** A question that was answered: the row goes, with nothing to undo. */
  function answered(row: LookAtRow) {
    const ack = rowAck(row);
    keep(row.key, null);
    if (!ack) return;
    change(row, () => setAck(ack, true), () => insightsApi.acknowledge(ack.kind, ack.itemKey), () => setAck(ack, false), () => again());
  }

  function later(row: LookAtRow) {
    track('INSIGHTS_ROW_SAVED');
    change(row, () => setSaved(row.key, true), () => insightsApi.saveRow(savedRef(row)), () => setSaved(row.key, false));
  }

  function reopen(row: LookAtRow) {
    change(row, () => setSaved(row.key, false), () => insightsApi.unsaveRow(savedRef(row)), () => setSaved(row.key, true));
  }

  const status: 'loading' | 'error' | 'ready' =
    // Held back because the phone is offline, it would otherwise load for ever.
    listQ.data ? 'ready' : listQ.isError || listQ.fetchStatus === 'paused' ? 'error' : 'loading';
  return { status, rows, error, retry: () => void listQ.refetch(), done, undo, answered, later, reopen };
}
