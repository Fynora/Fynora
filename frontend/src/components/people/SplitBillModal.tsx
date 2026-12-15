import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, X } from 'lucide-react';
import { peopleApi, type BillSplit, type SplitMode, type SplitPart, type SplitRequest } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { EventChooser } from './EventChooser';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { dayMonth, latestDueDate, serverMessage } from '../../lib/people';
import { amountText, exactRupees, readShareAmount } from '../../lib/shareAmount';
import { divideByParts, divideEqually, partsFit } from '../../lib/splitMath';
import type { Transaction } from '../../types';
import { toLocalDateString } from '../../utils/date';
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
  if (split.reimburse) return [];
  return split.parts.map((p) => ({
    key: p.partId, partId: p.partId, personKey: p.personKey, label: p.label, amount: amountText(p.amount), parts: p.parts ?? 1,
  }));
}

/** Who pays an office reimbursement back (Part 12): a saved part, someone who sent money before, or a name. */
interface Employer {
  partId?: string;
  personKey?: string;
  newName?: string;
  label: string;
}

/** Where an office reimbursement stands (Part 12). */
function reimbursementStatus(p: SplitPart): string {
  if (p.letGo) return 'not reimbursed';
  if (p.left <= 0) return 'reimbursed ✓';
  if (p.paid > 0) return `${exactRupees(p.left)} left`;
  return 'waiting';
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
  // People Part 12: an office reimbursement instead of a split with friends. An older server sends no
  // reimburse, and gets no Reimbursable tab.
  const [reimbursing, setReimbursing] = useState(false);
  const [employer, setEmployer] = useState<Employer | null>(null);
  const [typingEmployer, setTypingEmployer] = useState<string | null>(null);
  const [wholeBill, setWholeBill] = useState(true);
  const [reimbursed, setReimbursed] = useState('');
  // People Part 13: one due date for every part. Sent only once changed, so a save leaves each part's own
  // date alone otherwise; parts with different dates show none until one is picked.
  const [due, setDue] = useState('');
  const [dueTouched, setDueTouched] = useState(false);
  const [dueMixed, setDueMixed] = useState(false);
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
    const dates = new Set(data.parts.map((p) => p.dueDate ?? ''));
    setDue(dates.size === 1 ? [...dates][0] : '');
    setDueMixed(dates.size > 1);
    setDueTouched(false);
    const own = data.reimburse ? data.parts[0] : undefined;
    setReimbursing(!!data.reimburse);
    setEmployer(own ? { partId: own.partId, personKey: own.personKey, label: own.label } : null);
    setWholeBill(own ? data.mode === 'PARTS' : true);
    setReimbursed(own && data.mode === 'AMOUNT' ? amountText(own.amount) : '');
    setTypingEmployer(null);
  }
  const offersReimbursable = data?.reimburse !== undefined;
  const payersQ = useQuery({
    queryKey: ['people', 'payers'], queryFn: () => peopleApi.payers(), enabled: offersReimbursable && reimbursing, retry: false,
  });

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
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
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
          {splitQ.isError ? "We couldn't load this split. Close this and try again." : 'Loading…'}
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
  const reimbursedAmount = wholeBill ? available : typedAmount(reimbursed);
  const reimburseOver = Number.isNaN(reimbursedAmount) ? 0 : Math.max(0, Math.round((reimbursedAmount - available) * 100) / 100);
  const fits = reimbursing
    ? employer != null && !Number.isNaN(reimbursedAmount) && reimbursedAmount > 0 && reimburseOver === 0
    : rows.length > 0 && rows.length <= MAX_PEOPLE && over === 0 && each.every((n) => !Number.isNaN(n) && n > 0);
  const savedParts = new Map(data.parts.map((p) => [p.partId, p]));

  const switchMode = (next: SplitMode) => edit(() => {
    setReimbursing(false);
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

  const request = (): SplitRequest => {
    if (!reimbursing) return friendsRequest();
    const who = employer?.partId ? { partId: employer.partId }
      : employer?.personKey ? { personKey: employer.personKey } : { newName: employer?.newName };
    return wholeBill
      ? { mode: 'PARTS', userParts: 0, parts: [{ ...who, parts: 1 }], reimburse: true, ...(data.repeats !== undefined ? { repeat } : {}) }
      : { mode: 'AMOUNT', parts: [{ ...who, amount: reimbursedAmount }], reimburse: true, ...(data.repeats !== undefined ? { repeat } : {}) };
  };

  const friendsRequest = (): SplitRequest => ({
    mode,
    userParts: mode === 'PARTS' ? userParts : 1,
    parts: rows.map((r) => ({
      ...(r.partId ? { partId: r.partId } : r.personKey ? { personKey: r.personKey } : { newName: r.newName }),
      ...(mode === 'AMOUNT' ? { amount: typedAmount(r.amount) } : {}),
      ...(mode === 'PARTS' ? { parts: r.parts } : {}),
    })),
    ...(data.repeats !== undefined ? { repeat } : {}),
    ...(offersReimbursable ? { reimburse: false } : {}),
    ...(dueTouched ? { dueDate: due || null, setDueDate: true } : {}),
  });

  const savedEmployer = data.reimburse ? data.parts[0] : undefined;
  const tenYearsOn = latestDueDate(toLocalDateString(new Date()));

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
        {MODES.map((m) => {
          const on = !reimbursing && mode === m.mode;
          return (
            <button key={m.mode} type="button" role="tab" aria-selected={on} disabled={busy}
              onClick={() => !on && switchMode(m.mode)}
              className={`flex-1 rounded-md px-2 py-1 text-xs font-medium ${on ? 'bg-primary text-on-primary' : 'border border-border text-ink'}`}>
              {m.label}
            </button>
          );
        })}
        {offersReimbursable && (
          <button type="button" role="tab" aria-selected={reimbursing} disabled={busy}
            onClick={() => !reimbursing && edit(() => setReimbursing(true))}
            className={`flex-1 rounded-md px-2 py-1 text-xs font-medium ${reimbursing ? 'bg-primary text-on-primary' : 'border border-border text-ink'}`}>
            Reimbursable
          </button>
        )}
      </div>

      {reimbursing ? (
        <div className="space-y-3 mb-2">
          <div>
            <p className="text-xs text-muted mb-1">Who pays you back?</p>
            {employer ? (
              <div role="group" aria-label={employer.label} className="space-y-1">
                <div className="flex items-center gap-3 text-sm">
                  <span className="flex-1 min-w-0">
                    <span className="block truncate text-ink">{employer.label}</span>
                    {savedEmployer && employer.partId === savedEmployer.partId && (
                      <span className="text-2xs text-muted">{reimbursementStatus(savedEmployer)}</span>
                    )}
                  </span>
                  <button type="button" disabled={busy} className={link}
                    onClick={() => edit(() => setEmployer(null))}>Change</button>
                </div>
                {savedEmployer && employer.partId === savedEmployer.partId && !edited && (
                  <PartActions part={savedEmployer} reimbursement busy={busy} paying={paying === savedEmployer.partId}
                    cash={paying === savedEmployer.partId ? cash : null}
                    onPay={() => { setPaying(savedEmployer.partId); setCash(null); }}
                    onCash={setCash}
                    onCancel={() => { setPaying(null); setCash(null); }}
                    write={(call) => void write(call, () => { setPaying(null); setCash(null); })} />
                )}
              </div>
            ) : typingEmployer !== null ? (
              <form className="flex items-center gap-2" onSubmit={(e) => {
                e.preventDefault();
                const name = typingEmployer.trim();
                if (name) edit(() => { setEmployer({ newName: name, label: name }); setTypingEmployer(null); });
              }}>
                <input aria-label="Who pays you back" value={typingEmployer} maxLength={60} disabled={busy}
                  onChange={(e) => setTypingEmployer(e.target.value)}
                  className="flex-1 rounded-md border border-border bg-card px-2 py-1 text-base text-ink" />
                <Button size="sm" type="submit" disabled={busy || !typingEmployer.trim()}>Use this name</Button>
              </form>
            ) : (
              <ul>
                {payersQ.isLoading && <li className="text-xs text-muted">Loading…</li>}
                {payersQ.isError && !payersQ.data && (
                  <li className="text-xs text-muted">We couldn't load who has paid you before. Type a name instead.</li>
                )}
                {(payersQ.data ?? []).map((p) => (
                  <li key={p.personKey}>
                    <button type="button" disabled={busy}
                      onClick={() => edit(() => setEmployer({ personKey: p.personKey, label: p.label }))}
                      className="w-full text-left text-xs py-1 text-ink hover:bg-surface disabled:opacity-50">
                      {p.latest ? `${p.label} · last sent ${dayMonth(p.latest)}` : p.label}
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" disabled={busy} className={link} onClick={() => setTypingEmployer('')}>Someone else</button>
                </li>
              </ul>
            )}
          </div>
          <fieldset className="space-y-1">
            <legend className="sr-only">How much is paid back</legend>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="reimbursed" checked={wholeBill} disabled={busy}
                onChange={() => edit(() => setWholeBill(true))} />
              The whole bill
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="radio" name="reimbursed" checked={!wholeBill} disabled={busy}
                onChange={() => edit(() => setWholeBill(false))} />
              Part of it
            </label>
            {!wholeBill && (
              <input aria-label="Amount reimbursed" inputMode="decimal" value={reimbursed} disabled={busy}
                onChange={(e) => edit(() => setReimbursed(e.target.value))}
                className="w-28 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink" />
            )}
          </fieldset>
          <p className={`text-sm font-medium ${reimburseOver > 0 ? 'text-danger' : 'text-ink'}`}>
            {reimburseOver > 0 ? `${exactRupees(reimburseOver)} over`
              : `Your share ${exactRupees(Number.isNaN(reimbursedAmount) ? available : available - reimbursedAmount)}`}
          </p>
          {edited && savedEmployer && <p className="text-xs text-muted">Save first to mark it paid.</p>}
        </div>
      ) : (<>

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
      </>)}

      {!reimbursing && (
        <div className="mt-3">
          <label className="block text-xs text-muted">
            Due by (optional)
            <input
              type="date"
              value={due}
              min={t.date}
              max={tenYearsOn}
              disabled={busy}
              onChange={(e) => {
                const value = e.target.value;
                edit(() => { setDue(value); setDueTouched(true); });
              }}
              className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-ink"
            />
          </label>
          {dueMixed && !dueTouched && (
            <p className="text-xs text-muted mt-1">Each person has their own date. Pick one to set it for everyone.</p>
          )}
        </div>
      )}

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
            <p className="text-xs text-muted">
              {reimbursing ? 'Later bills to the same payee, in the same category, are marked reimbursable too.'
                : 'Later bills to the same payee, in the same category, are split this way too.'}
            </p>
          ) : data.repeats && (
            <p className="text-xs text-muted">Save to stop repeating. Bills already split stay split.</p>
          )}
        </div>
      )}

      {/* Trips (people spec Part 16): saves on its own, not with Save. */}
      <EventChooser billId={t.id} />

      <div className="flex flex-wrap items-center gap-2 mt-3">
        <Button size="sm" disabled={busy || !fits} onClick={() => void write(() => peopleApi.saveBillSplit(t.id, request()))}>Save</Button>
        {data.mode != null && !confirmingUndo && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingUndo(true)}>
            {data.reimburse ? 'Undo' : 'Undo split'}
          </Button>
        )}
      </div>
      {confirmingUndo && (
        <div role="alertdialog" aria-label="Undo this split?" className="mt-2 rounded-lg border border-border p-3 space-y-2">
          <p className="text-xs text-ink">
            {data.reimburse ? 'Undo this? It is no longer reimbursable, and any payment marked on it is removed.'
              : 'Undo this split? Its parts, and any payments marked on them, are removed.'}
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

      {!reimbursing && (
        <p className="text-xs text-muted mt-3">
          Money already received from someone?{' '}
          <button type="button" disabled={busy} onClick={onLinkIt} className={link}>Link it</button>
        </p>
      )}
      {failed && <p role="alert" className="text-danger text-xs mt-2">{failed}</p>}
    </Frame>
  );
}

/** A saved part's payments (each with Undo), and Mark paid / Let go, or Undo let go. An office reimbursement
 *  (Part 12) says Not reimbursed, and asks first. */
function PartActions({ part, reimbursement = false, busy, paying, cash, onPay, onCash, onCancel, write }: {
  part: SplitPart;
  reimbursement?: boolean;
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
  const [confirmingNo, setConfirmingNo] = useState(false);
  // Part 12: how much of the chosen credit paid this back; a salary credit carries only part of it.
  const [payBack, setPayBack] = useState(() => amountText(part.left));
  const payBackAmount = typedAmount(payBack);
  const payBackOk = !Number.isNaN(payBackAmount) && payBackAmount > 0;
  const creditPayment = (creditId: string) => (reimbursement && payBackAmount !== part.left
    ? { creditId, amount: payBackAmount } : { creditId });
  // Each time: what is left now, not what was typed for an earlier payment.
  const markPaid = () => { setPayBack(amountText(part.left)); onPay(); };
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
          {reimbursement ? 'Undo not reimbursed' : 'Undo let go'}
        </button>
      ) : confirmingNo ? (
        <div role="alertdialog" aria-label="Not reimbursed?" className="rounded-lg border border-border p-2 space-y-1">
          <p className="text-xs text-ink">{`${exactRupees(part.left)} goes back into your spending, in this bill's own category.`}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => { setConfirmingNo(false); write(() => peopleApi.letPartGo(part.partId)); }}>
              Yes, not reimbursed
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirmingNo(false)}>Cancel</Button>
          </div>
        </div>
      ) : part.left > 0 && !paying && (
        <div className="flex gap-3">
          <button type="button" disabled={busy} className={link} onClick={markPaid}>Mark paid</button>
          {reimbursement ? (
            <button type="button" disabled={busy} className={link} onClick={() => setConfirmingNo(true)}>Not reimbursed</button>
          ) : (
            <button type="button" disabled={busy} className={link} onClick={() => write(() => peopleApi.letPartGo(part.partId))}>Let go</button>
          )}
        </div>
      )}
      {paying && cash === null && (
        <div className="rounded-lg border border-border bg-surface p-2 space-y-1">
          <p className="text-2xs text-muted">{reimbursement ? 'Which money paid this back?' : `Which money paid ${part.label}'s part?`}</p>
          {reimbursement && (
            <label className="flex items-center gap-2 text-xs text-muted">
              Amount paid back
              <input aria-label="Amount paid back" inputMode="decimal" value={payBack} disabled={busy}
                onChange={(e) => setPayBack(e.target.value)}
                className="w-28 rounded-md border border-border bg-card px-2 py-1 text-right text-base text-ink" />
            </label>
          )}
          {creditsQ.isLoading ? (
            <p className="text-xs text-muted">Loading…</p>
          ) : creditsQ.isError && !creditsQ.data ? (
            <p className="text-xs text-muted">We couldn&apos;t load the money that came in. Close this and try again.</p>
          ) : (creditsQ.data ?? []).length === 0 ? (
            <p className="text-xs text-muted">No money came in around then.</p>
          ) : (
            <ul>
              {(creditsQ.data ?? []).map((c) => (
                <li key={c.creditId}>
                  <button type="button" disabled={busy || (reimbursement && !payBackOk)}
                    onClick={() => write(() => peopleApi.payPart(part.partId, creditPayment(c.creditId)))}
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
