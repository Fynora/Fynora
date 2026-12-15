import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  payeeJoinsApi, type JoinBalance, type JoinCandidate, type JoinMain, type JoinPreview, type JoinUndoPreview,
} from '../../api/endpoints';
import type { CounterpartyAnswerType } from '../../types';
import { Button, useDialogA11y } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { rupees, serverMessage } from '../../lib/people';

/** What a join joins to: the candidate's payment, or a person typed in by name (people spec Part 5). */
function joinMainOf(c: JoinCandidate): JoinMain {
  return c.anchorTxnId ? { mainTxnId: c.anchorTxnId } : { mainKey: c.mainKey ?? '' };
}

/**
 * "Same person as…" / "Same payee as…" (payee joins design, 2026-12-01): a bank prints one payee more
 * than one way, and the customer says they are the same. Nothing is joined until the confirm step,
 * which says what changes; every join can be taken back with "Not the same person".
 *
 * Shown only while the server says joining is offered. An older server has no such endpoint, and the
 * page then shows nothing here.
 */
export default function PayeeJoin({ txnId, subject, inDialog = false }: {
  txnId: string;
  subject: 'person' | 'payee';
  /** Shown inside a dialog already (the edit window): the confirm step is drawn in place, not as a
   *  second dialog over it. */
  inDialog?: boolean;
}) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const viewQ = useQuery({ queryKey: ['payee-joins', txnId], queryFn: () => payeeJoinsApi.view(txnId), retry: false });
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState<{ candidate: JoinCandidate; preview: JoinPreview } | null>(null);
  const [undoing, setUndoing] = useState<{ id: string; label: string; preview: JoinUndoPreview } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const word = subject === 'person' ? 'person' : 'payee';

  async function run(write: () => Promise<unknown>, done: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      await write();
      setConfirming(null);
      setUndoing(null);
      setPicking(false);
      setSaved(done);
      refreshFigures();
      for (const key of [['people'], ['transactions'], ['reports'], ['quick-sort']]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
      setConfirming(null);
      setUndoing(null);
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['payee-joins'] });
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function choose(candidate: JoinCandidate) {
    if (inFlight.current) return;
    setFailed(null);
    try {
      setConfirming({ candidate, preview: await payeeJoinsApi.preview(txnId, joinMainOf(candidate)) });
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't check that. Please try again."));
    }
  }

  async function askUndo(id: string, label: string) {
    setFailed(null);
    try {
      setUndoing({ id, label, preview: await payeeJoinsApi.undoPreview(id) });
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't check that. Please try again."));
    }
  }

  const view = viewQ.data;
  if (!view || !view.joinsOffered) return null;

  return (
    <div className="space-y-2">
      {view.joined.length > 0 && (
        <ul className="text-sm">
          {view.joined.map((j) => (
            <li key={j.id} className="flex items-center gap-3 py-1">
              <span className="flex-1 min-w-0 text-ink truncate">
                {`Also ${j.label}`}
                <span className="text-2xs text-muted">{` · ${j.payments} ${j.payments === 1 ? 'payment' : 'payments'}`}</span>
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Not the same ${word}: ${j.label}`}
                onClick={() => void askUndo(j.id, j.label)}
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                {`Not the same ${word}`}
              </button>
            </li>
          ))}
        </ul>
      )}
      {view.canJoin && !picking && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setSaved(null); setFailed(null); setPicking(true); }}>
          {`Same ${word} as…`}
        </Button>
      )}
      {picking && <Picker txnId={txnId} disabled={busy} onPick={(c) => void choose(c)} onClose={() => setPicking(false)} />}
      {confirming && (
        <ConfirmJoin
          inDialog={inDialog}
          word={word}
          candidate={confirming.candidate}
          preview={confirming.preview}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onJoin={(who) => void run(() => payeeJoinsApi.join(txnId, joinMainOf(confirming.candidate), who), 'Joined.')}
        />
      )}
      {undoing && (
        <ConfirmUndo
          inDialog={inDialog}
          word={word}
          label={undoing.label}
          preview={undoing.preview}
          busy={busy}
          onCancel={() => setUndoing(null)}
          onUndo={() => void run(() => payeeJoinsApi.undo(undoing.id), `Not the same ${word} any more.`)}
        />
      )}
      {saved && <p role="status" className="text-success text-xs">{saved}</p>}
      {failed && <p role="alert" className="text-danger text-xs">{failed}</p>}
    </div>
  );
}

function Picker({ txnId, disabled, onPick, onClose }: {
  txnId: string; disabled: boolean; onPick: (c: JoinCandidate) => void; onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const candidatesQ = useQuery({
    queryKey: ['payee-joins', txnId, 'candidates', debounced],
    queryFn: () => payeeJoinsApi.candidates(txnId, debounced || null),
  });
  const list = candidatesQ.data ?? [];
  return (
    <div className="rounded-lg border border-border bg-surface p-3 space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label="Find a person or business"
          placeholder="Find a person or business"
          value={q}
          autoComplete="off"
          onChange={(e) => setQ(e.target.value)}
          className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-base text-ink"
        />
        <Button size="sm" variant="secondary" onClick={onClose}>Close</Button>
      </div>
      {candidatesQ.isLoading ? (
        <p className="text-xs text-muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted">{debounced ? 'No one by that name.' : 'No one else to join.'}</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {list.map((c) => (
            <li key={c.anchorTxnId ?? c.mainKey ?? c.label}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(c)}
                className="w-full text-left flex items-center gap-3 py-2 text-sm border-b border-dashed last:border-b-0 hover:bg-card disabled:opacity-50"
              >
                <span className="flex-1 min-w-0 text-ink truncate">{c.label}</span>
                <span className="text-2xs text-muted">
                  {c.anchorTxnId ? `${c.payments} ${c.payments === 1 ? 'payment' : 'payments'}` : 'Typed in by you'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const WHO: { value: CounterpartyAnswerType | null; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Business' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: 'GOVERNMENT', label: 'Government' },
  { value: null, label: 'Not sure' },
];

function owes(b: number): string {
  return b > 0 ? `owes you ${rupees(b)}` : b < 0 ? `you owe ${rupees(-b)}` : 'all settled';
}

function Dialog({ title, onClose, inDialog, children }: {
  title: string; onClose: () => void; inDialog: boolean; children: React.ReactNode;
}) {
  if (inDialog) {
    return (
      <div role="group" aria-label={title} className="rounded-lg border border-border bg-surface p-3 space-y-3">
        <h4 className="font-semibold text-ink text-sm">{title}</h4>
        {children}
      </div>
    );
  }
  return <OwnDialog title={title} onClose={onClose}>{children}</OwnDialog>;
}

function OwnDialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const panelRef = useDialogA11y({ onClose });
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="payee-join-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto space-y-3"
        >
          <h3 id="payee-join-title" className="font-semibold text-ink text-sm">{title}</h3>
          {children}
        </div>
      </div>
    </>
  );
}

function Balances({ list }: { list: JoinBalance[] }) {
  if (list.length === 0) return null;
  return (
    <ul className="text-xs text-muted">
      {list.map((b, i) => <li key={`${b.label}-${i}`}>{`${b.label}: ${owes(b.owedToUser)}`}</li>)}
    </ul>
  );
}

function ConfirmJoin({ inDialog, word, candidate, preview, busy, onCancel, onJoin }: {
  inDialog: boolean; word: string; candidate: JoinCandidate; preview: JoinPreview; busy: boolean;
  onCancel: () => void; onJoin: (who: CounterpartyAnswerType | null) => void;
}) {
  const [who, setWho] = useState<CounterpartyAnswerType | null>(preview.suggestedType);
  const owing = preview.balancesNow.length > 0 || preview.balanceJoined !== 0;
  return (
    <Dialog title={`Same ${word} as ${candidate.label}?`} onClose={onCancel} inDialog={inDialog}>
      <p className="text-sm text-ink">{`Fynora will read ${preview.payments} payments as one ${word}.`}</p>
      {owing && (
        <div className="text-sm text-ink">
          <p>{`Together: ${owes(preview.balanceJoined)}.`}</p>
          <Balances list={preview.balancesNow} />
        </div>
      )}
      {preview.notes.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-ink space-y-1">
          {preview.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      {preview.askWho && (
        <fieldset>
          <legend className="text-sm font-medium text-ink mb-1">Who is this?</legend>
          <div role="radiogroup" className="flex flex-wrap gap-3 text-sm">
            {WHO.map((c) => (
              <label key={c.label} className="flex items-center gap-1">
                <input type="radio" name="payee-join-who" checked={who === c.value} onChange={() => setWho(c.value)} />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="text-xs text-muted">{`You can undo this with "Not the same ${word}".`}</p>
      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={() => onJoin(preview.askWho ? who : null)}>Join</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </Dialog>
  );
}

function ConfirmUndo({ inDialog, word, label, preview, busy, onCancel, onUndo }: {
  inDialog: boolean; word: string; label: string; preview: JoinUndoPreview; busy: boolean; onCancel: () => void; onUndo: () => void;
}) {
  return (
    <Dialog title={`${label} is not the same ${word}?`} onClose={onCancel} inDialog={inDialog}>
      <p className="text-sm text-ink">Afterwards:</p>
      <Balances list={preview.balancesAfter} />
      {preview.notes.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-ink space-y-1">
          {preview.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      <div className="flex gap-2">
        <Button type="button" disabled={busy} onClick={onUndo}>{`Not the same ${word}`}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </Dialog>
  );
}
