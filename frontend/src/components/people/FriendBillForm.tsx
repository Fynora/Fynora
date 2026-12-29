import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, X } from 'lucide-react';
import { eventsApi, peopleApi, type OtherBill, type SplitMode, type TripEvent } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { CategoryBoxOpenNote } from '../CategoryBoxOpenNote';
import { CategoryCombobox } from '../CategoryCombobox';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { friendBillParts, otherBillRequest, type FriendBillForm as FormState } from '../../lib/events';
import { serverMessage } from '../../lib/people';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { partsFit } from '../../lib/splitMath';
import { toLocalDateString } from '../../utils/date';
import { WhosePicker } from './WhosePicker';

/** The server's limits on a friend's bill (PeopleDtos.OtherBillRequest). */
const MAX_PEOPLE = 20;
const MAX_PARTS = 100;
const MAX_NOTE = 60;

const MODES: { mode: SplitMode; label: string }[] = [
  { mode: 'EQUAL', label: 'Equally' },
  { mode: 'AMOUNT', label: 'By amount' },
  { mode: 'PARTS', label: 'By parts' },
];

type Who = { key: string; label: string } | { newName: string; label: string };

/** Someone on the bill other than the payer and the user. */
interface Row { rowKey: string; who: Who; amount: string; parts: number }

/** A typed amount in rupees (1,000 and 1000.50 included), or NaN. */
const typed = (text: string): number => {
  const read = readShareAmount(text, Number.MAX_SAFE_INTEGER / 100);
  return read.ok ? read.amount : NaN;
};

const whoOf = (pick: { personKey: string } | { newName: string }, label: string): Who =>
  'personKey' in pick ? { key: pick.personKey, label } : { newName: pick.newName, label };

/**
 * "Someone else paid" (people spec Part 16, section 6): a bill a friend paid on the trip, with the user's
 * part and anyone else's. The payer's part is what is left over and is never typed. Every amount shown is
 * divided the way the server divides it, so what Save stores is what the screen showed. {@code onSaved} gets
 * the trip as the server returns it after a save or delete.
 */
export function FriendBillForm({ eventId, bill, onClose, onSaved }: {
  eventId: string;
  bill?: OtherBill;
  onClose: () => void;
  onSaved: (trip: TripEvent) => void;
}) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const mine = bill?.parts.find((p) => p.personKey == null);
  const today = toLocalDateString(new Date());

  const [payer, setPayer] = useState<Who | null>(bill ? { key: bill.payerKey, label: bill.payerName } : null);
  const [pickingPayer, setPickingPayer] = useState(false);
  const [note, setNote] = useState(bill?.note ?? '');
  const [totalText, setTotalText] = useState(bill ? amountText(bill.total) : '');
  const [date, setDate] = useState(bill?.date ?? today);
  const [categoryName, setCategoryName] = useState(bill?.category ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(bill?.categoryId ?? null);
  const [mode, setMode] = useState<SplitMode>(bill?.mode ?? 'EQUAL');
  const [payerParts, setPayerParts] = useState(bill?.payerParts ?? 1);
  const [includeMe, setIncludeMe] = useState(bill ? mine != null : true);
  const [myParts, setMyParts] = useState(mine?.parts ?? 1);
  const [myAmount, setMyAmount] = useState(mine ? amountText(mine.amount) : '');
  const nextKey = useRef(0);
  const [rows, setRows] = useState<Row[]>(() => (bill?.parts ?? []).filter((p) => p.personKey != null).map((p) => ({
    rowKey: `saved-${nextKey.current++}`, who: { key: p.personKey as string, label: p.name }, amount: amountText(p.amount), parts: p.parts ?? 1,
  })));
  const [boxOpen, setBoxOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });
  const locked = bill != null && !bill.editable;

  const total = typed(totalText);
  // The user's entry first when on the bill, then everyone else's, as the server reads them.
  const entries = mode === 'AMOUNT'
    ? [...(includeMe ? [typed(myAmount)] : []), ...rows.map((r) => typed(r.amount))]
    : [...(includeMe ? [myParts] : []), ...rows.map((r) => r.parts)];
  const division = Number.isNaN(total) ? null : mode === 'AMOUNT'
    ? { each: entries, payer: partsFit(total, entries.filter((n) => !Number.isNaN(n))).yours }
    : friendBillParts(total, mode, entries, payerParts);
  const over = division && mode === 'AMOUNT' ? partsFit(total, entries.filter((n) => !Number.isNaN(n))).over : 0;
  const mineShown = includeMe ? division?.each[0] : undefined;
  const othersShown = division ? division.each.slice(includeMe ? 1 : 0) : rows.map(() => NaN);
  const noteOk = note.trim() !== '' && note.trim().length <= MAX_NOTE;
  const fits = !locked && payer != null && noteOk && !Number.isNaN(total) && total > 0 && date !== '' && date <= today
    && entries.length > 0 && rows.length <= MAX_PEOPLE && over === 0 && division != null
    && division.each.every((n) => !Number.isNaN(n) && n > 0);

  const edit = (change: () => void) => {
    change();
    setFailed(null);
  };

  const onBill = (who: Who): boolean =>
    'key' in who && ((payer != null && 'key' in payer && payer.key === who.key) || rows.some((r) => 'key' in r.who && r.who.key === who.key));

  const add = (pick: { personKey: string } | { newName: string }, label: string) => {
    const who = whoOf(pick, label);
    setAdding(false);
    if (onBill(who)) { setFailed(`${label} is already on this bill.`); return; }
    edit(() => setRows([...rows, { rowKey: `new-${nextKey.current++}`, who, amount: '', parts: 1 }]));
  };

  const pickPayer = (pick: { personKey: string } | { newName: string }, label: string) => {
    const who = whoOf(pick, label);
    setPickingPayer(false);
    if ('key' in who && rows.some((r) => 'key' in r.who && r.who.key === who.key)) {
      setFailed(`${label} is already on this bill. Take them off first.`);
      return;
    }
    edit(() => setPayer(who));
  };

  const switchMode = (next: SplitMode) => edit(() => {
    // By amount starts from what the screen showed, so switching keeps the division.
    if (next === 'AMOUNT' && division) {
      if (mineShown !== undefined && !Number.isNaN(mineShown)) setMyAmount(amountText(mineShown));
      setRows(rows.map((r, i) => (Number.isNaN(othersShown[i]) ? r : { ...r, amount: amountText(othersShown[i]) })));
    }
    setMode(next);
  });

  const form = (): FormState => ({
    payer: payer && 'key' in payer ? { key: payer.key } : { newName: payer?.newName ?? '' },
    date, total, note, categoryId, mode, payerParts, includeMe, myParts, myAmount: typed(myAmount),
    others: rows.map((r) => ({ ...('key' in r.who ? { key: r.who.key } : { newName: r.who.newName }), amount: typed(r.amount), parts: r.parts })),
  });

  async function write(call: () => Promise<TripEvent>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    try {
      const trip = await call();
      queryClient.setQueryData(['people', 'events', eventId], trip);
      refreshFigures();
      onSaved(trip);
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const save = () => void write(() => (bill
    ? eventsApi.updateOtherBill(eventId, bill.id, otherBillRequest(form()))
    : eventsApi.addOtherBill(eventId, otherBillRequest(form()))));

  const stepper = (label: string, value: number, min: number, set: (n: number) => void) => (
    <span className="flex items-center gap-1">
      <button type="button" aria-label={`Fewer parts for ${label}`} disabled={busy || locked || value <= min}
        onClick={() => edit(() => set(value - 1))} className="rounded border border-border p-0.5 disabled:opacity-40">
        <Minus size={12} />
      </button>
      <span className="w-6 text-center text-xs text-ink">{value}</span>
      <button type="button" aria-label={`More parts for ${label}`} disabled={busy || locked || value >= MAX_PARTS}
        onClick={() => edit(() => set(value + 1))} className="rounded border border-border p-0.5 disabled:opacity-40">
        <Plus size={12} />
      </button>
    </span>
  );
  const shown = (n: number | undefined) => (n === undefined || Number.isNaN(n) ? '—' : exactRupees(n));
  const amountField = (label: string, value: string, set: (v: string) => void) => (
    <input aria-label={`Amount for ${label}`} inputMode="decimal" value={value} disabled={busy || locked}
      onChange={(e) => edit(() => set(e.target.value))}
      className="w-24 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink" />
  );
  const field = 'mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink';
  const link = 'text-xs font-medium text-primary hover:underline disabled:opacity-50';

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={busy ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="friend-bill-title" tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md max-h-[90vh] overflow-y-auto p-5 pointer-events-auto space-y-3">
          <div className="flex items-center justify-between">
            <h3 id="friend-bill-title" className="font-semibold text-ink text-sm">{bill ? 'A bill someone else paid' : 'Someone else paid'}</h3>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          {locked && (
            <p className="text-xs text-muted">
              {`You've paid ${bill.payerName} for this, so it can't be changed or deleted.`}
            </p>
          )}

          <div>
            <p className="text-xs text-muted">Who paid</p>
            {pickingPayer ? (
              <WhosePicker txnId={`friend-bill:${eventId}`} disabled={busy} find={peopleApi.splitCandidates}
                onPick={pickPayer} onClose={() => setPickingPayer(false)} />
            ) : payer ? (
              <p className="flex items-center gap-2 text-sm text-ink">
                <span className="flex-1 truncate">{payer.label}</span>
                {!locked && <button type="button" disabled={busy} className={link} onClick={() => setPickingPayer(true)}>Change</button>}
              </p>
            ) : (
              <button type="button" disabled={busy} className={link} onClick={() => setPickingPayer(true)}>Who paid?</button>
            )}
          </div>

          <label className="block text-xs text-muted">
            What for
            <input value={note} maxLength={MAX_NOTE} disabled={busy || locked} onChange={(e) => edit(() => setNote(e.target.value))} className={field} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-muted">
              Date
              <input type="date" value={date} max={today} disabled={busy || locked} onChange={(e) => {
                const value = e.target.value;
                edit(() => setDate(value));
              }} className={field} />
            </label>
            <label className="block text-xs text-muted">
              Total
              <input inputMode="decimal" value={totalText} disabled={busy || locked} onChange={(e) => edit(() => setTotalText(e.target.value))} className={field} />
            </label>
          </div>
          <div>
            {locked ? (
              <>
                <p className="block text-xs text-muted">Category (optional)</p>
                <p className="text-sm text-ink">{categoryName || 'None'}</p>
              </>
            ) : (
              <>
                <label htmlFor="friend-bill-category" className="block text-xs text-muted">Category (optional)</label>
                <CategoryCombobox inputId="friend-bill-category" value={categoryName}
                  onChange={(name) => edit(() => { setCategoryName(name); setCategoryId(null); })}
                  onSelect={(c) => setCategoryId(c.id)} onBoxOpen={setBoxOpen} />
              </>
            )}
          </div>

          <div role="tablist" aria-label="How to split" className="flex gap-1">
            {MODES.map((m) => (
              <button key={m.mode} type="button" role="tab" aria-selected={mode === m.mode} disabled={busy || locked}
                onClick={() => mode !== m.mode && switchMode(m.mode)}
                className={`flex-1 rounded-md px-2 py-1 text-xs font-medium ${mode === m.mode ? 'bg-primary text-on-primary' : 'border border-border text-ink'}`}>
                {m.label}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={includeMe} disabled={busy || locked} onChange={(e) => {
              const on = e.target.checked;
              edit(() => setIncludeMe(on));
            }} />
            I was on this bill
          </label>

          <ul className="space-y-2">
            {payer && (
              <li role="group" aria-label={`${payer.label} (paid)`} className="flex items-center gap-3 text-sm">
                <span className="flex-1 min-w-0 truncate text-ink">{`${payer.label} (paid)`}</span>
                {mode === 'PARTS' && stepper(payer.label, payerParts, 0, setPayerParts)}
                <span className="w-24 text-right font-medium text-ink">{shown(division?.payer)}</span>
              </li>
            )}
            {includeMe && (
              <li role="group" aria-label="You" className="flex items-center gap-3 text-sm border-t border-dashed border-border pt-2">
                <span className="flex-1 text-ink">You</span>
                {mode === 'PARTS' && stepper('you', myParts, 1, setMyParts)}
                {mode === 'AMOUNT' ? amountField('You', myAmount, setMyAmount)
                  : <span className="w-24 text-right font-medium text-ink">{shown(mineShown)}</span>}
              </li>
            )}
            {rows.map((r, i) => (
              <li key={r.rowKey} role="group" aria-label={r.who.label} className="flex items-center gap-3 text-sm border-t border-dashed border-border pt-2">
                <span className="flex-1 min-w-0 truncate text-ink">{r.who.label}</span>
                {mode === 'PARTS' && stepper(r.who.label, r.parts, 1, (n) => setRows(rows.map((x) => (x.rowKey === r.rowKey ? { ...x, parts: n } : x))))}
                {mode === 'AMOUNT'
                  ? amountField(r.who.label, r.amount, (v) => setRows(rows.map((x) => (x.rowKey === r.rowKey ? { ...x, amount: v } : x))))
                  : <span className="w-24 text-right font-medium text-ink">{shown(othersShown[i])}</span>}
                {!locked && (
                  <button type="button" aria-label={`Remove ${r.who.label}`} disabled={busy}
                    onClick={() => edit(() => setRows(rows.filter((x) => x.rowKey !== r.rowKey)))} className="text-muted hover:text-ink">
                    <X size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!locked && (adding ? (
            <WhosePicker txnId={`friend-bill:${eventId}`} disabled={busy} find={peopleApi.splitCandidates} onPick={add} onClose={() => setAdding(false)} />
          ) : rows.length < MAX_PEOPLE && (
            <button type="button" disabled={busy} onClick={() => setAdding(true)} className={link}>+ Add someone</button>
          ))}
          {over > 0 && <p className="text-sm font-medium text-danger">{`${exactRupees(over)} over`}</p>}

          <CategoryBoxOpenNote open={boxOpen} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={busy || !fits || boxOpen} onClick={save}>Save</Button>
            {bill && !locked && !confirmingDelete && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingDelete(true)}>Delete</Button>
            )}
          </div>
          {confirmingDelete && bill && (
            <div role="alertdialog" aria-label="Delete this bill?" className="rounded-lg border border-border p-3 space-y-2">
              <p className="text-xs text-ink">{`Delete ${bill.note}? What you owe ${bill.payerName} for it goes too.`}</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => void write(() => eventsApi.deleteOtherBill(eventId, bill.id))}>Yes, delete it</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingDelete(false)}>Keep it</Button>
              </div>
            </div>
          )}
          {failed && <p role="alert" className="text-danger text-xs">{failed}</p>}
        </div>
      </div>
    </>
  );
}
