import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { peopleApi, transactionsApi } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { dayMonth, dueLine, reimbursementLine, rupees, serverMessage } from '../../lib/people';
import { GOT_CASH, GOT_CASH_HINT, fileAsCash, isFiledAsCash } from '../../lib/gotCash';
import { toLocalDateString } from '../../utils/date';
import DueDateForm from './DueDateForm';
import { exactRupees } from '../../lib/shareAmount';
import type { Transaction } from '../../types';
import { SplitBillModal } from './SplitBillModal';
import { EventChooser } from './EventChooser';
import { WhosePicker } from './WhosePicker';

interface Props {
  transaction: Transaction;
  onClose: () => void;
  /** A credit: pick the bill it is a share of. The Ledger closes this window first. */
  onShareOfABill: () => void;
  /** A bill: pick whose money was a share of it (the Split screen's "Link it", and an older server's
   *  "Split this"). */
  onSplit: () => void;
  /** The person's page, by their key. */
  onOpenPerson: (personKey: string) => void;
}

/** The loan answer already on a payment, as its row says it. */
const ANSWER_WORDS: Record<string, string> = {
  LENT: 'Marked as lent', PAID_BACK: 'Marked as paid back', BORROWED: 'Marked as borrowed', REPAID: 'Marked as paid back to them',
};

/** Whether a row has anything to say about money with people: any plain expense (a bill can be split),
 *  or plain money from a person. A transfer, refund or card payment is none of these. */
export function qualifiesForPeople(t: Transaction): boolean {
  if (t.reconciliationStatus !== 'OK') return false;
  return t.type === 'EXPENSE' || (t.type === 'INCOME' && mayBeAPerson(t));
}

/**
 * Whether the payment's People row is worth asking for: a payment to or from a person, or a "Not sure"
 * one whose bank details name no one, which the user can say is someone's (People Part 5).
 */
export function mayBeAPerson(t: Transaction): boolean {
  return t.counterpartyType === 'PERSON' || (t.counterpartyType === 'UNKNOWN' && t.canChoosePerson === true);
}

/**
 * A Ledger row's money with people (spec §7, "Bill") -- the web form of the app's details section
 * (mobile/src/components/people/PeopleTransactionSection.tsx): a bill shows what was paid, the
 * user's share and each share with Undo; any expense can be split; a payment to a person can be
 * marked lent; money from a person can be a share of a bill, paid back or borrowed.
 */
export function PeopleModal({ transaction: t, onClose, onShareOfABill, onSplit, onOpenPerson }: Props) {
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [undoingSplit, setUndoingSplit] = useState(false);
  const inFlight = useRef(false);
  const [editingDue, setEditingDue] = useState(false);
  // Whether the user just said, or took back, "I got cash for this" here; null: neither yet.
  const [gotCash, setGotCash] = useState<boolean | null>(null);
  const panelRef = useDialogA11y({ onClose, closeDisabled: busy });

  const isBill = t.type === 'EXPENSE';
  const incoming = t.type === 'INCOME';
  // An older server has no such endpoint: the shares are then simply not shown.
  const sharesQ = useQuery({ queryKey: ['people', 'bill', t.id], queryFn: () => peopleApi.billShares(t.id), enabled: isBill, retry: false });
  // Whether Fynora can tell who this payment was with, who, and what the user already answered on it.
  // An older server has no such endpoint: the row then offers what it always did.
  const rowQ = useQuery({
    queryKey: ['people', 'payment', t.id], queryFn: () => peopleApi.paymentPeople(t.id),
    enabled: mayBeAPerson(t), retry: false,
  });

  // People spec Part 7: the bill's split. An older server has none: "Split this" then links money in.
  const splitQ = useQuery({
    queryKey: ['people', 'split', t.id], queryFn: () => peopleApi.billSplit(t.id), enabled: isBill, retry: false,
  });
  const split = splitQ.data;
  const isSplit = split?.mode != null;

  async function save(write: () => Promise<unknown>, done: string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      await write();
      refreshFigures();
      setSaved(done);
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const shares = sharesQ.data ?? [];
  const cameBack = shares.reduce((sum, s) => sum + s.amount, 0);
  const amount = Math.abs(t.amount);
  const row = rowQ.data;
  const person = row?.person ?? null;
  // A "Not sure" payment counts as a person's once the user said whose it is (People Part 5).
  const isPerson = t.counterpartyType === 'PERSON' || row?.personChosen === true;
  const fromPerson = incoming && isPerson;
  const answer = row?.answer ?? null;
  // People Part 13: an open Lent or Borrowed loan says when it is due, and it is changed here.
  const loanOpen = row?.answerOpen === true && (answer?.direction === 'LENT' || answer?.direction === 'BORROWED');
  const today = toLocalDateString(new Date());
  // Loan answers wait for the row, so a button the server would refuse never flashes up; an older
  // server's failure brings back today's rules.
  const canAnswer = row ? row.trackable : rowQ.isError;
  const lentOrRepaid = answer?.direction === 'LENT' || answer?.direction === 'REPAID';
  const notAnswered = (direction: string) => answer?.direction !== direction;
  // A payment out that can carry a loan answer, not yet answered either way.
  const payOut = isBill && isPerson && canAnswer && shares.length === 0 && !lentOrRepaid && !isSplit && !gotCash;
  // Needs no one payee, unlike a loan: nothing is kept about the person. It waits for the row all the
  // same, so it never shows on a payment already answered.
  const canSayCash = isBill && isPerson && (row !== undefined || rowQ.isError) && !answer && shares.length === 0 && !isSplit
    && !(gotCash ?? isFiledAsCash(t.categoryName));
  // The user owes this person: paying them is paying back (an older server sends no balance).
  const owesThem = (row?.owedToUser ?? 0) < 0;
  // Money in that is already someone's share of a bill: only what is left beside the shares can be
  // answered (the server refuses the whole, which would have deleted the shares). An older server
  // sends no figure: the whole payment, as before.
  const shared = fromPerson ? row?.shared ?? 0 : 0;
  const leftover = Math.round((amount - shared) * 100) / 100;
  const allShared = shared > 0 && leftover <= 0;
  const part = shared > 0 && leftover > 0 ? leftover : undefined;
  const answerWith = (direction: 'PAID_BACK' | 'BORROWED') =>
    part === undefined ? peopleApi.addEntry(t.id, direction) : peopleApi.addEntry(t.id, direction, part);

  type Go = { then: () => void } | { write: () => Promise<unknown>; done: string };
  const actions: { label: string; go: Go }[] = [
    // A lent bill is not a shared bill (the server refuses the link).
    // Once split, the summary's Edit opens it; a bill the server says can't be split offers nothing.
    ...(isBill && !lentOrRepaid && !isSplit && !gotCash && split?.canSplit !== false
      ? [{ label: 'Split this', go: { then: () => (splitQ.isError ? onSplit() : setSplitting(true)) } }]
      : []),
    // A bill with shares is not a loan (the server refuses it). Once answered either way, the answer
    // line and its Undo say it; to someone the user owes, it is a repayment, not a loan (Part 3).
    ...(payOut && !owesThem
      ? [{ label: 'Lent', go: { write: () => peopleApi.addEntry(t.id, 'LENT'), done: 'Saved as lent.' } }]
      : []),
    ...(payOut && owesThem
      ? [{ label: 'Paid them back', go: { write: () => peopleApi.addEntry(t.id, 'REPAID'), done: 'Saved as paid back to them.' } }]
      : []),
    ...(canSayCash
      ? [{ label: GOT_CASH, go: { write: () => fileAsCash(t.id).then(() => setGotCash(true)), done: 'Saved as Cash Withdrawal. What you owe each other is unchanged.' } }]
      : []),
    ...(fromPerson ? [{ label: 'Share of a bill', go: { then: onShareOfABill } }] : []),
    ...(fromPerson && canAnswer && !allShared && notAnswered('PAID_BACK')
      ? [{ label: 'Paid back', go: { write: () => answerWith('PAID_BACK'), done: 'Saved as paid back.' } }]
      : []),
    ...(fromPerson && canAnswer && !allShared && notAnswered('BORROWED')
      ? [{ label: 'Borrowed', go: { write: () => answerWith('BORROWED'), done: 'Saved as borrowed.' } }]
      : []),
    ...(person ? [{ label: `See ${person.label}`, go: { then: () => onOpenPerson(person.personKey) } }] : []),
  ];
  // People spec Part 5: the user can say whose an unclear payment is (an older server can't).
  const canChoose = row?.canChoosePerson === true;
  const chosen = row?.personChosen === true;
  // Fynora can't tell who this was with: say so where the loan answers would be.
  const unclear = row?.trackable === false && !chosen
    ? (canChoose
      ? (incoming
        ? "Your bank didn't show who this came from. Say whose payment it is to keep track of a loan."
        : "Your bank didn't show who this was paid to. Say whose payment it is to keep track of a loan.")
      : (incoming
        ? "Your bank didn't show who this came from clearly enough to keep track of a loan."
        : "Your bank didn't show who this was paid to clearly enough to keep track of a loan."))
    : null;
  const pick = (who: { personKey: string } | { newName: string }) =>
    void save(() => peopleApi.choosePerson(t.id, who).then(() => {
      setPicking(false);
      // Someone new can be joined to their UPI id at once: "Same person as…" lists them.
      void queryClient.invalidateQueries({ queryKey: ['payee-joins'] });
    }), 'Saved.');
  const sharedLine = !canAnswer ? null
    : part !== undefined ? `${rupees(shared)} of this is a share of a bill, so Paid back and Borrowed are for the other ${rupees(leftover)}.`
    : allShared ? 'All of this is linked as shares of bills. Undo a share on its bill to mark it paid back or borrowed.'
    : null;

  if (splitting) {
    // In place of this window, not over it: closing it comes back here.
    return <SplitBillModal transaction={t} onClose={() => setSplitting(false)} onLinkIt={onSplit} />;
  }

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={busy ? undefined : onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="people-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto"
        >
          <div className="flex items-center justify-between mb-1">
            <h3 id="people-title" className="font-semibold text-ink text-sm">With people</h3>
            <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>
          <p className="text-xs text-muted mb-3">
            {t.merchant || t.description} · {t.type === 'INCOME' ? '+' : '-'}{rupees(amount)} · {dayMonth(t.date)}
          </p>

          {/* Trips (people spec Part 16): only the user's own plain payments go in an event. */}
          {isBill && t.reconciliationStatus === 'OK' && <div className="mb-3"><EventChooser billId={t.id} /></div>}

          {split && isSplit && (
            <div className="border border-border rounded-lg p-3 mb-3 space-y-2">
              <div className="flex items-center gap-3">
                <p className="flex-1 text-sm font-semibold text-ink">
                  {split.reimburse && split.parts[0] ? reimbursementLine(split.parts[0])
                    : `Split with ${split.parts.length} · your share ${exactRupees(split.yourShare)}`}
                </p>
                <button type="button" disabled={busy} onClick={() => setSplitting(true)}
                  className="text-xs font-medium text-primary hover:underline disabled:opacity-50">
                  Edit
                </button>
                {!undoingSplit && (
                  <button type="button" disabled={busy} onClick={() => setUndoingSplit(true)}
                    className="text-xs font-medium text-primary hover:underline disabled:opacity-50">
                    {split.reimburse ? 'Undo' : 'Undo split'}
                  </button>
                )}
              </div>
              {undoingSplit && (
                <div role="alertdialog" aria-label={split.reimburse ? 'Undo this?' : 'Undo this split?'} className="space-y-2">
                  <p className="text-xs text-ink">
                    {split.reimburse ? 'Undo this? It is no longer reimbursable, and any payment marked on it is removed.'
                      : 'Undo this split? Its parts, and any payments marked on them, are removed.'}
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy}
                      onClick={() => void save(async () => {
                        await peopleApi.undoBillSplit(t.id);
                        setUndoingSplit(false);
                        await queryClient.invalidateQueries({ queryKey: ['people', 'split', t.id] });
                      }, split.reimburse ? 'Undone.' : 'Split undone.')}>
                      Yes, undo it
                    </Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => setUndoingSplit(false)}>Keep it</Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {isBill && shares.length > 0 && (
            <div className="border border-border rounded-lg p-3 mb-3 space-y-1">
              <p className="text-sm font-semibold text-ink">{`Your share ${rupees(split && isSplit ? split.yourShare : Math.max(0, amount - cameBack))}`}</p>
              <p className="text-xs text-muted">{`Paid ${rupees(amount)} · ${rupees(cameBack)} came back`}</p>
              <ul>
                {shares.map((s) => (
                  <li key={s.creditId} className="flex items-center gap-3 text-sm py-1">
                    <span className="flex-1 min-w-0 truncate text-ink">{`${s.label} · ${dayMonth(s.date)}`}</span>
                    <span className="font-medium text-success">{`+${rupees(s.amount)}`}</span>
                    {s.fromRule ? (
                      // A rule's share is undone by removing the rule, on the person's page.
                      <span className="text-2xs text-muted">Every month</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void save(() => peopleApi.unlink(s.creditId, t.id), null)}
                        aria-label={`Undo the share from ${s.label}`}
                        className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                      >
                        Undo
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {gotCash && (
            <div className="flex items-center gap-3 mb-2">
              <p className="flex-1 text-sm font-medium text-ink">You got cash for this</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(() => transactionsApi.undoCategory(t.id).then(() => setGotCash(false)), 'Undone.')}
                aria-label="Undo got cash for this"
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                Undo
              </button>
            </div>
          )}
          {answer && (
            // Undo needs no identity check, so it shows even on a payment Fynora can't tell apart.
            <div className="flex items-center gap-3 mb-2">
              <p className="flex-1 text-sm font-medium text-ink">
                {`${ANSWER_WORDS[answer.direction] ?? 'Answered'} · ${rupees(answer.amount)}`}
                {loanOpen && answer.dueDate && (() => {
                  const due = dueLine(answer.dueDate, today);
                  return <span className={`block text-xs font-normal ${due.late ? 'text-warning' : 'text-muted'}`}>{due.text}</span>;
                })()}
              </p>
              {loanOpen && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditingDue(true)}
                  aria-label="Due date for this loan"
                  className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                >
                  Due date
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(() => peopleApi.deleteEntry(answer.id), 'Undone.')}
                aria-label={`Undo ${(ANSWER_WORDS[answer.direction] ?? 'the answer').toLowerCase()}`}
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                Undo
              </button>
            </div>
          )}
          {answer && loanOpen && editingDue && (
            <div role="group" aria-labelledby="payment-due-title" className="mb-3 rounded-lg border border-border p-3">
              <DueDateForm borrowed={answer.direction === 'BORROWED'} loanDay={t.date} dueDate={answer.dueDate ?? null} today={today}
                titleId="payment-due-title" onCancel={() => setEditingDue(false)}
                onSave={(d) => {
                  setEditingDue(false);
                  void save(() => peopleApi.setEntryDueDate(answer.id, d), 'Saved.');
                }} />
            </div>
          )}
          {chosen && person && (
            <div className="flex items-center gap-3 mb-2">
              <p className="flex-1 text-sm text-ink">
                {`You said this was ${person.label}'s payment.`}
                {/* The answer was saved under this person: the server refuses a change until it is undone. */}
                {answer && <span className="block text-xs text-muted">Undo the answer first to change whose payment this is.</span>}
              </p>
              {!answer && (<>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPicking(true)}
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                Change
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void save(() => peopleApi.clearPerson(t.id), 'Done. Fynora no longer says whose payment this is.')}
                className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                Not their payment
              </button>
              </>)}
            </div>
          )}
          {picking ? (
            <WhosePicker txnId={t.id} disabled={busy} onPick={pick} onClose={() => setPicking(false)} />
          ) : (
          <div className="flex flex-wrap gap-2">
            {canChoose && !chosen && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicking(true)}>
                Whose payment is this?
              </Button>
            )}
            {actions.map(({ label, go }) => (
              <Button
                key={label}
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => ('then' in go ? go.then() : void save(go.write, go.done))}
              >
                {label}
              </Button>
            ))}
          </div>
          )}
          {canSayCash && !picking && <p className="text-xs text-muted mt-2">{GOT_CASH_HINT}</p>}
          {unclear && <p className="text-xs text-muted mt-2">{unclear}</p>}
          {sharedLine && <p className="text-xs text-muted mt-2">{sharedLine}</p>}
          {saved && <p role="status" className="text-success text-xs mt-2">{saved}</p>}
          {failed && <p role="alert" className="text-danger text-xs mt-2">{failed}</p>}
        </div>
      </div>
    </>
  );
}
