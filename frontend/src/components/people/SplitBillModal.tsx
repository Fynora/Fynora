import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, X } from 'lucide-react';
import { peopleApi, type BillSplit, type SplitMode, type SplitPart, type SplitRequest } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { dayMonth, serverMessage } from '../../lib/people';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { divideByParts, divideEqually, partsFit } from '../../lib/splitMath';
import type { Transaction } from '../../types';
import { WhosePicker } from './WhosePicker';

/** The server's limits on one split (PeopleDtos.SplitRequest / PartRequest). */
const MAX_PEOPLE = 20;
const MAX_PARTS = 100;

const MODES: { mode: SplitMode; label: string }[] = [
  { mode: 'EQUAL', label: 'Equally' },
  { mode: 'AMOUNT', label: 'By amount' },
  { mode: 'PARTS', label: 'By parts' },
];

/** One person on the screen: a saved part (partId), one of the user's people, or someone new by name. */
interface Row {
  key: string;
  partId?: string;
  personKey?: string;
  newName?: string;
  label: string;
  /** As typed, By amount. */
  amount: string;
  /** By parts. */
  parts: number;
}

/** A typed amount in rupees, read as the share field reads one (1,000 and 1000.50 included), or NaN. */
const typedAmount = (text: string): number => {
  const read = readShareAmount(text, Number.MAX_SAFE_INTEGER / 100);
  return read.ok ? read.amount : NaN;
};

function rowsOf(split: BillSplit): Row[] {
  return split.parts.map((p) => ({
    key: p.partId, partId: p.partId, personKey: p.personKey, label: p.label, amount: amountText(p.amount), parts: p.parts ?? 1,
  }));
}

/** Where a saved part stands, in the words of the approved mockup. */
function status(p: SplitPart): string {
  if (p.letGo) return 'let go';
  if (p.left <= 0 && p.letGoOnPersonPage > 0) return 'let go';
  if (p.left <= 0) return 'paid ✓';
  if (p.paid > 0) return `${exactRupees(p.left)} left`;
  return 'waiting';
}

/**
 * Split a bill (people spec Part 7): equally, by amount or by parts, with the user and the people they
 * split it with. A split bill opens filled in; Save replaces its parts (a kept part keeps its
 * payments). Each saved part can be marked paid, by money that came in or in cash, or let go.
 */
/** What the window needs of the bill: Insights opens it from a question, with no full transaction. */
export type SplitBill = Pick<Transaction, 'id' | 'amount' | 'date' | 'description' | 'merchant'>;

export function SplitBillModal({ transaction: t, onClose, onLinkIt }: {
  transaction: SplitBill;
  onClose: () => void;
  /** "Money already received from someone? Link it": the older flow, which links a credit as a share. */
  onLinkIt: () => void;
}) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const splitKey = ['people', 'split', t.id];
  const splitQ = useQuery({ queryKey: splitKey, queryFn: () => peopleApi.billSplit(t.id), retry: false });
  const data = splitQ.data;

  const [mode, setMode] = useState<SplitMode>('EQUAL');
  const [userParts, setUserParts] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  // People Part 7c: "Repeat every month". An older server sends no repeats, and gets no switch.
  const [repeat, setRepeat] = useState(false);
  // Changed since the split was loaded or saved: per-part actions wait for a save.
  const [edited, setEdited] = useState(false);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<string | null>(null);
  const [cash, setCash] = useState<string | null>(null);
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);
  const nextKey = useRef(0);
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });

  // What the server holds, each time it changes, unless the user has edits of their own on screen
  // (set while rendering, React's way to follow a value without an effect).
  const [seededFrom, setSeededFrom] = useState<BillSplit | null>(null);
  if (data && data !== seededFrom && !edited) {
    setSeededFrom(data);
    setMode(data.mode ?? 'EQUAL');
    setUserParts(data.userParts ?? 1);
    setRows(rowsOf(data));
    setRepeat(data.repeats ?? false);
  }

  async function write(call: () => Promise<BillSplit | void>, after?: () => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    try {
      const result = await call();
      refreshFigures();
      void queryClient.invalidateQueries({ queryKey: ['people', 'payment', t.id] });
      if (result) {
        setEdited(false);
        queryClient.setQueryData(splitKey, result);
      }
      after?.();
    } catch (err) {
      setFailed(serverMessage(err, "Couldn't save that. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const edit = (change: () => void) => {
    change();
    setEdited(true);
    setPaying(null);
    setCash(null);
    setFailed(null);
  };

  if (!data) {
    return (
      <Frame panelRef={panelRef} t={t} busy={busy} onClose={onClose}>
        <p className="text-xs text-muted">
          {splitQ.isError ? "Couldn't load this split. Close and try again." : 'Loading…'}
        </p>
      </Frame>
    );
  }
  if (!data.canSplit && data.mode == null) {
    return (
      <Frame panelRef={panelRef} t={t} busy={busy} onClose={onClose}>
        <p className="text-sm text-ink">{data.cannotSplitReason ?? "This payment can't be split."}</p>
      </Frame>
    );
  }

  const available = data.available;
  const amounts = rows.map((r) => typedAmount(r.amount));
  const preview = mode === 'EQUAL' ? divideEqually(available, rows.length)
    : mode === 'PARTS' ? divideByParts(available, rows.map((r) => r.parts), userParts)
    : null;
  const fit = partsFit(available, amounts.filter((n) => !Number.isNaN(n)));
  const each = preview ? preview.each : amounts;
  const yours = preview ? preview.yours : fit.yours;
  const over = preview ? 0 : fit.over;
  const fits = rows.length > 0 && rows.length <= MAX_PEOPLE && over === 0
    && each.every((n) => !Number.isNaN(n) && n > 0);
  const savedParts = new Map(data.parts.map((p) => [p.partId, p]));

  const switchMode = (next: SplitMode) => edit(() => {
    // By amount starts from what the screen showed, so switching keeps the division.
    if (next === 'AMOUNT') setRows(rows.map((r, i) => ({ ...r, amount: Number.isNaN(each[i]) ? r.amount : amountText(each[i]) })));
    setMode(next);
  });

  const add = (who: { personKey: string } | { newName: string }, label: string) => {
    if ('personKey' in who && rows.some((r) => r.personKey === who.personKey)) {
      setFailed(`${label} is already in this split.`);
      setAdding(false);
      return;
    }
    edit(() => {
      setRows([...rows, { key: `new-${nextKey.current++}`, ...who, label, amount: '', parts: 1 }]);
      setAdding(false);
    });
  };

  const request = (): SplitRequest => ({
    mode,
    userParts: mode === 'PARTS' ? userParts : 1,
    parts: rows.map((r) => ({
      ...(r.partId ? { partId: r.partId } : r.personKey ? { personKey: r.personKey } : { newName: r.newName }),
      ...(mode === 'AMOUNT' ? { amount: typedAmount(r.amount) } : {}),
      ...(mode === 'PARTS' ? { parts: r.parts } : {}),
    })),
    ...(data.repeats !== undefined ? { repeat } : {}),
  });

  const stepper = (label: string, value: number, min: number, set: (n: number) => void) => (
    <span className="flex items-center gap-1">
      <button type="button" aria-label={`Fewer parts for ${label}`} disabled={busy || value <= min}
        onClick={() => edit(() => set(value - 1))} className="rounded border border-border p-0.5 disabled:opacity-40">
        <Minus size={12} />
      </button>
      <span className="w-6 text-center text-xs text-ink">{value}</span>
      <button type="button" aria-label={`More parts for ${label}`} disabled={busy || value >= MAX_PARTS}
        onClick={() => edit(() => set(value + 1))} className="rounded border border-border p-0.5 disabled:opacity-40">
        <Plus size={12} />
      </button>
    </span>
  );

  const link = 'text-xs font-medium text-primary hover:underline disabled:opacity-50';

  return (
    <Frame panelRef={panelRef} t={t} busy={busy} onClose={onClose}>
      {available < data.billAmount && (
        <p className="text-xs text-muted mb-2">
          {`${exactRupees(data.billAmount - available)} of this is linked as shares already, so the split is of ${exactRupees(available)}.`}
        </p>
      )}
      <div role="tablist" aria-label="How to split" className="flex gap-1 mb-3">
        {MODES.map((m) => (
          <button key={m.mode} type="button" role="tab" aria-selected={mode === m.mode} disabled={busy}
            onClick={() => mode !== m.mode && switchMode(m.mode)}
            className={`flex-1 rounded-md px-2 py-1 text-xs font-medium ${mode === m.mode ? 'bg-primary text-on-primary' : 'border border-border text-ink'}`}>
            {m.label}
          </button>
        ))}
      </div>

      <ul className="space-y-2 mb-2">
        <li role="group" aria-label="You" className="flex items-center gap-3 text-sm">
          <span className="flex-1 text-ink">You</span>
          {mode === 'PARTS' && stepper('you', userParts, 0, setUserParts)}
          <span className="w-24 text-right font-medium text-ink">{exactRupees(yours)}</span>
        </li>
        {rows.map((r, i) => {
          const saved = r.partId ? savedParts.get(r.partId) : undefined;
          return (
            <li key={r.key} role="group" aria-label={r.label} className="border-t border-dashed border-border pt-2 space-y-1">
              <div className="flex items-center gap-3 text-sm">
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-ink">{r.label}</span>
                  {saved && <span className="text-2xs text-muted">{status(saved)}</span>}
                </span>
                {mode === 'PARTS' && stepper(r.label, r.parts, 1, (n) => setRows(rows.map((x) => (x.key === r.key ? { ...x, parts: n } : x))))}
                {mode === 'AMOUNT' ? (
                  <input
                    aria-label={`Amount for ${r.label}`}
                    inputMode="decimal"
                    value={r.amount}
                    disabled={busy}
                    onChange={(e) => edit(() => setRows(rows.map((x) => (x.key === r.key ? { ...x, amount: e.target.value } : x))))}
                    className="w-24 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink"
                  />
                ) : (
                  <span className="w-24 text-right font-medium text-ink">{exactRupees(each[i])}</span>
                )}
                <button type="button" aria-label={`Remove ${r.label}`} disabled={busy}
                  onClick={() => edit(() => setRows(rows.filter((x) => x.key !== r.key)))} className="text-muted hover:text-ink">
                  <X size={14} />
                </button>
              </div>
              {saved && !edited && (
                <PartActions part={saved} busy={busy} paying={paying === saved.partId} cash={paying === saved.partId ? cash : null}
                  onPay={() => { setPaying(saved.partId); setCash(null); }}
                  onCash={setCash}
                  onCancel={() => { setPaying(null); setCash(null); }}
                  write={(call) => void write(call, () => { setPaying(null); setCash(null); })} />
              )}
            </li>
          );
        })}
      </ul>

      {adding ? (
        <WhosePicker txnId={`split:${t.id}`} disabled={busy} find={peopleApi.splitCandidates} onPick={add} onClose={() => setAdding(false)} />
      ) : rows.length < MAX_PEOPLE && (
        <button type="button" disabled={busy} onClick={() => setAdding(true)} className={link}>+ Add someone</button>
      )}

      <p className={`mt-3 text-sm font-medium ${over > 0 ? 'text-danger' : 'text-ink'}`}>
        {over > 0 ? `${exactRupees(over)} over` : `Total ${exactRupees(available)} ✓`}
      </p>
      {edited && data.parts.length > 0 && <p className="text-xs text-muted">Save first to mark parts paid.</p>}

      {data.repeats !== undefined && (
        <div className="mt-3">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={repeat} disabled={busy} onChange={(e) => {
              const on = e.target.checked;
              edit(() => setRepeat(on));
            }} />
            Repeat every month
          </label>
          {repeat ? (
            <p className="text-xs text-muted">Later bills to the same payee, in the same category, are split this way too.</p>
          ) : data.repeats && (
            <p className="text-xs text-muted">Save to stop repeating. Bills already split stay split.</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mt-3">
        <Button size="sm" disabled={busy || !fits} onClick={() => void write(() => peopleApi.saveBillSplit(t.id, request()))}>Save</Button>
        {data.mode != null && !confirmingUndo && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingUndo(true)}>Undo split</Button>
        )}
      </div>
      {confirmingUndo && (
        <div role="alertdialog" aria-label="Undo this split?" className="mt-2 rounded-lg border border-border p-3 space-y-2">
          <p className="text-xs text-ink">
            Undo this split? Its parts, and any payments marked on them, are removed.
            {data.repeats ? ' Other months keep their splits, and later bills still repeat.' : ''}
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy}
              onClick={() => void write(() => peopleApi.undoBillSplit(t.id), () => {
                void queryClient.invalidateQueries({ queryKey: splitKey });
                onClose();
              })}>
              Yes, undo it
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingUndo(false)}>Keep it</Button>
          </div>
        </div>
      )}

      <p className="text-xs text-muted mt-3">
        Money already received from someone?{' '}
        <button type="button" disabled={busy} onClick={onLinkIt} className={link}>Link it</button>
      </p>
      {failed && <p role="alert" className="text-danger text-xs mt-2">{failed}</p>}
    </Frame>
  );
}

/** A saved part's payments (each with Undo), and Mark paid / Let go, or Undo let go. */
function PartActions({ part, busy, paying, cash, onPay, onCash, onCancel, write }: {
  part: SplitPart;
  busy: boolean;
  paying: boolean;
  /** The cash amount being typed, or null when the credit list shows. */
  cash: string | null;
  onPay: () => void;
  onCash: (text: string | null) => void;
  onCancel: () => void;
  write: (call: () => Promise<BillSplit>) => void;
}) {
  const link = 'text-xs font-medium text-primary hover:underline disabled:opacity-50';
  const creditsQ = useQuery({
    queryKey: ['people', 'split-credits', part.partId],
    queryFn: () => peopleApi.partCredits(part.partId),
    enabled: paying && cash === null,
    retry: false,
  });
  const cashAmount = cash === null ? NaN : typedAmount(cash);
  return (
    <div className="pl-2 space-y-1">
      {part.payments.map((p) => {
        const words = p.creditId ? `${exactRupees(p.amount)} paid ${dayMonth(p.date)}` : `${exactRupees(p.amount)} in cash`;
        return (
          <div key={p.paymentId} className="flex items-center gap-2 text-xs text-muted">
            <span className="flex-1">{p.creditId ? words : `${words} · ${dayMonth(p.date)}`}</span>
            <button type="button" disabled={busy} aria-label={`Undo ${words}`} className={link}
              onClick={() => write(() => peopleApi.unpayPart(p.paymentId))}>
              Undo
            </button>
          </div>
        );
      })}
      {part.cashOnPersonPage > 0 && (
        <p className="text-xs text-muted">{`${exactRupees(part.cashOnPersonPage)} in cash, marked on their page`}</p>
      )}
      {(part.paidBackOnPersonPage ?? 0) > 0 && (
        <p className="text-xs text-muted">{`${exactRupees(part.paidBackOnPersonPage ?? 0)} paid back, marked on their page`}</p>
      )}
      {part.letGoOnPersonPage > 0 && (
        <p className="text-xs text-muted">{`${exactRupees(part.letGoOnPersonPage)} let go on their page`}</p>
      )}
      {part.letGo ? (
        <button type="button" disabled={busy} className={link} onClick={() => write(() => peopleApi.undoLetPartGo(part.partId))}>
          Undo let go
        </button>
      ) : part.left > 0 && !paying && (
        <div className="flex gap-3">
          <button type="button" disabled={busy} className={link} onClick={onPay}>Mark paid</button>
          <button type="button" disabled={busy} className={link} onClick={() => write(() => peopleApi.letPartGo(part.partId))}>Let go</button>
        </div>
      )}
      {paying && cash === null && (
        <div className="rounded-lg border border-border bg-surface p-2 space-y-1">
          <p className="text-2xs text-muted">{`Which money paid ${part.label}'s part?`}</p>
          {creditsQ.isLoading ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : creditsQ.isError && !creditsQ.data ? (
            <p className="text-xs text-muted">Couldn't load the money that came in.</p>
          ) : (creditsQ.data ?? []).length === 0 ? (
            <p className="text-xs text-muted">No money came in around then.</p>
          ) : (
            <ul>
              {(creditsQ.data ?? []).map((c) => (
                <li key={c.creditId}>
                  <button type="button" disabled={busy}
                    onClick={() => write(() => peopleApi.payPart(part.partId, { creditId: c.creditId }))}
                    className="w-full text-left text-xs py-1 text-ink hover:bg-card disabled:opacity-50">
                    {`${c.label} · ${dayMonth(c.date)} · ${exactRupees(c.remaining)}`}
                    {c.suggested && <>{' '}<span className="ml-1 font-medium text-primary">Suggested</span></>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-3">
            <button type="button" disabled={busy} className={link} onClick={() => onCash(amountText(part.left))}>Paid in cash</button>
            <button type="button" disabled={busy} className={link} onClick={onCancel}>Cancel</button>
          </div>
        </div>
      )}
      {paying && cash !== null && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!Number.isNaN(cashAmount) && cashAmount > 0) write(() => peopleApi.payPart(part.partId, { creditId: null, amount: cashAmount }));
          }}
        >
          <input
            aria-label={`Cash from ${part.label}`}
            inputMode="decimal"
            value={cash}
            disabled={busy}
            onChange={(e) => onCash(e.target.value)}
            className="w-24 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink"
          />
          <Button size="sm" type="submit" disabled={busy || Number.isNaN(cashAmount) || cashAmount <= 0}>Save cash</Button>
          <button type="button" disabled={busy} className={link} onClick={onCancel}>Cancel</button>
        </form>
      )}
    </div>
  );
}

function Frame({ panelRef, t, busy, onClose, children }: {
  panelRef: React.RefObject<HTMLDivElement | null>;
  t: SplitBill;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={busy ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="split-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md max-h-[90vh] overflow-y-auto p-5 pointer-events-auto"
        >
          <div className="flex items-center justify-between mb-1">
            <h3 id="split-title" className="font-semibold text-ink text-sm">Split this bill</h3>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          <p className="text-xs text-muted mb-3">
            {`${t.merchant || t.description} · ${exactRupees(Math.abs(t.amount))} · ${dayMonth(t.date)}`}
          </p>
          {children}
        </div>
      </div>
    </>
  );
}
