import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { peopleApi, type PersonDetail, type PersonTimelineItem, type PersonRef, type RelationshipPreview } from '../api/endpoints';
import { Button, FinoraCard, SectionHeader, Skeleton, useDialogA11y } from '../design-system';
import { useInvalidateMoneyFigures } from '../lib/invalidateMoneyFigures';
import type { SeeAllState } from '../lib/payeePattern';
import { dayMonth, dueLine, rupees, serverMessage } from '../lib/people';
import { upiPayUrl, UPI_PAYMENT_LIMIT_PAISE } from '../lib/upiPay';
import { toLocalDateString } from '../utils/date';
import { summaryText } from '../lib/personSummary';
import { handOver, useAskForMoney } from '../components/people/AskForMoney';
import PayeeJoin from '../components/people/PayeeJoin';
import { CashForm, cashInDoubt, cashSaved, cashUnsure } from '../components/people/CashForm';
import DueDateForm from '../components/people/DueDateForm';
import { SummaryPreview } from '../components/people/SummaryPreview';
import { useAuth } from '../context/AuthContext';
import { trackNavigation } from '../lib/trackNavigation';
import {
  RELATIONSHIP_GROUPS, isFamilyTag, relationshipCategory, relationshipHelper, relationshipLabel, shownRelationship,
  type Relationship,
} from '../lib/relationships';

/** One line of the history, in the words of the approved loan mockup (and the app's person page). */
function describe(item: PersonTimelineItem): string {
  const amount = rupees(item.amount);
  switch (item.kind) {
    // Their part of a bill the user split (people Part 7) comes as a loan they owe.
    case 'LENT': return item.splitBillId ? `Their part of a split bill ${amount}` : `You lent ${amount}`;
    case 'PAID_BACK': return `Paid back ${amount}`;
    // The user's part of a bill a friend paid (Part 16 PR 3) comes as money borrowed.
    case 'BORROWED': return item.otherBillId ? `Your part of a bill they paid ${amount}` : `You borrowed ${amount}`;
    case 'REPAID': return `You paid back ${amount}`;
    case 'CASH_SETTLED': return `Settled in cash ${amount}`;
    case 'LET_GO': return `Let go ${amount}`;
    case 'SHARE': return `Their share of a bill ${amount}`;
  }
}

/**
 * One person (spec §7, "Person page"): the balance both ways, the history of lent, back and shares,
 * the every-month rules for them (removed here), and who they are to the user (relationships spec
 * §5.1) -- a family person is never asked "lent?" or "settle it?", and a service tag files their
 * payments. Reached from Insights' With people and a Ledger row, not the
 * sidebar.
 */
export default function Person() {
  const { personKey = '' } = useParams();
  // A fresh page per person: a name being typed, or a message, never carries from one to the next.
  return <PersonPage key={personKey} personKey={personKey} />;
}

function PersonPage({ personKey }: { personKey: string }) {
  // Opened from the People list, the way back is People; from anywhere else it stays Insights.
  const fromPeople = (useLocation().state as { from?: string } | null)?.from === 'people';
  const queryClient = useQueryClient();
  const refreshFigures = useInvalidateMoneyFigures();
  const personQ = useQuery({ queryKey: ['people', 'person', personKey], queryFn: () => peopleApi.person(personKey), enabled: !!personKey });
  const [failed, setFailed] = useState<string | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  // Cash is answered where it was typed: the foot of the page, where the rest is said, can be off the screen.
  const [aboutCash, setAboutCash] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // What the Undo beside "Saved." does: the server's Undo of a tag save, or (after None, which the
  // server's Undo cannot name) saving the tag they had again.
  const [undo, setUndo] = useState<{ run: () => Promise<unknown>; previous: Relationship | null } | null>(null);
  // A service tag waiting on "File them" (spec §5.1).
  const [confirm, setConfirm] = useState<{ tag: Relationship; previous: Relationship | null; preview: RelationshipPreview } | null>(null);

  async function save(write: () => Promise<unknown>, done: string | null | (() => string | null) = null,
    words?: (err: unknown) => string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setAboutCash(!!words);
    setSaved(null);
    setUndo(null);
    try {
      await write();
      refreshFigures();
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setSaved(typeof done === 'function' ? done() : done);
    } catch (err) {
      setFailed(words?.(err) ?? serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const p = personQ.data;

  // People Part 13: the loan whose due date is being set, and today as the user's calendar has it.
  const [dueFor, setDueFor] = useState<PersonTimelineItem | null>(null);
  const today = toLocalDateString(new Date());
  function saveDue(item: PersonTimelineItem, dueDate: string | null) {
    setDueFor(null);
    const entryId = item.entryId;
    const partId = item.partId;
    void save(() => (entryId ? peopleApi.setEntryDueDate(entryId, dueDate)
      : partId ? peopleApi.setPartDueDate(partId, dueDate) : Promise.resolve()), 'Saved.');
  }

  // The summary to share (people spec Part 10). The pay link needs the user's saved UPI id; with
  // none saved (or it cannot be read) the summary goes without one, and nothing is asked here. It
  // carries the user's own notes, which are private: the exact text is shown first, and nothing
  // leaves until they press Share (Sid 2026-12-03).
  const { fullName } = useAuth();
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const opening = useRef(false);
  // Ask with a QR card (Sid 2026-12-10): beside Share summary, only when they owe the user.
  const { ask, prompt: askPrompt } = useAskForMoney();
  async function openSummary() {
    if (!p || opening.current) return;
    opening.current = true;
    setShareNotice(null);
    try {
      let payUrl: string | null = null;
      if (p.owedToUser > 0) {
        const saved = await queryClient.fetchQuery({
          queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
        }).catch(() => null);
        if (saved?.ownUpiId) {
          // Above what one UPI payment can be, the link carries no amount: the friend types what
          // they pay now, rather than a request no UPI app can pay.
          const owedPaise = Math.round(p.owedToUser * 100);
          payUrl = upiPayUrl({ upiId: saved.ownUpiId, payeeName: fullName, amountPaise: owedPaise > UPI_PAYMENT_LIMIT_PAISE ? null : owedPaise });
        }
      }
      setPreview(summaryText(p, payUrl));
    } finally {
      opening.current = false;
    }
  }

  function saveCash(amount: number, owed: number) {
    return save(async () => {
      try {
        await peopleApi.payCash(personKey, amount, owed);
      } catch (err) {
        // The balance here may be an old one: read it again before anything more is typed against it.
        if (cashInDoubt(err)) {
          refreshFigures();
          setCashOpen(false);
        }
        throw err;
      }
      setCashOpen(false);
    }, cashSaved(amount, owed), cashUnsure);
  }

  /** Shows the tag at once, before the person is read again. */
  function showTag(tag: Relationship | null) {
    queryClient.setQueryData<PersonDetail>(['people', 'person', personKey],
      (known) => (known ? { ...known, relationship: tag, family: tag !== null && isFamilyTag(tag) } : known));
  }

  function saveTag(tag: Relationship | null, previous: Relationship | null) {
    setConfirm(null);
    return save(async () => {
      const done = await peopleApi.setRelationship(personKey, tag);
      showTag(tag);
      // The server's Undo needs the tag the save set; after None it is saving the old tag again. The
      // page shows what the server then holds: a stale Undo (the tag changed since) does nothing.
      setUndo({
        run: tag
          ? () => peopleApi.undoRelationship({ personKey, undoId: done.undoId, relationship: tag, previousRelationship: previous })
          : () => peopleApi.setRelationship(personKey, previous),
        previous,
      });
    }, 'Saved.');
  }

  /** Undo, then reads the person back: a stale Undo (the tag changed since, here or on another
   *  device) does nothing on the server, and the page says so rather than "Undone." */
  function runUndo(u: { run: () => Promise<unknown>; previous: Relationship | null }) {
    let undone = true;
    return save(async () => {
      await u.run();
      const now = await peopleApi.person(personKey);
      undone = shownRelationship(now) === u.previous;
    }, () => (undone ? 'Undone.' : "This can't be undone: who they are has changed since."));
  }

  async function chooseTag(tag: Relationship | null) {
    if (!p || inFlight.current) return;
    const previous = shownRelationship(p);
    if (tag === previous) return;
    if (!tag || !relationshipCategory(tag)) {
      void saveTag(tag, previous);
      return;
    }
    // A service tag says first what it will file; with nothing to file there is nothing to ask. The
    // last save's Undo stays until another save starts: Cancel here must not lose it.
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setAboutCash(false);
    let preview: RelationshipPreview;
    try {
      preview = await peopleApi.relationshipPreview(personKey, tag);
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
      return;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    if (preview.willFile > 0) setConfirm({ tag, previous, preview });
    else void saveTag(tag, previous);
  }

  // Rename (people spec Part 8): null while not editing, else what is in the Name field.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  useEffect(() => {
    // The field that had the focus is gone: hand it back, so a keyboard user keeps their place.
    if (nameDraft === null && wasEditing.current) renameButton.current?.focus();
    wasEditing.current = nameDraft !== null;
  }, [nameDraft]);
  async function saveName(name: string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setAboutCash(false);
    setSaved(null);
    try {
      const kept = await peopleApi.renamePerson(personKey, name);
      // Transactions narrowed to this person, gone back to from here, opens with the new name.
      queryClient.setQueriesData<PersonRef>({ queryKey: ['people', 'of-payment'] },
        (known) => (known?.personKey === kept.personKey ? kept : known));
      refreshFigures();
      void queryClient.invalidateQueries({ queryKey: ['people'] });
      setNameDraft(null);
      // The server keeps the bank's name for one with nothing to see in it.
      setSaved(name !== null && kept.label === name.trim() ? 'Name saved.' : "Back to the bank's name.");
    } catch (err) {
      // The field stays open with what was typed, so it can be fixed.
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      {fromPeople ? (
        <Link to="/app/people" onClick={() => trackNavigation('people', 'contextual')} className="inline-flex items-center gap-1 text-xs font-medium text-primary">
          <ArrowLeft size={14} aria-hidden /> People
        </Link>
      ) : (
        <Link to="/app/insights" onClick={() => trackNavigation('insights', 'contextual')} className="inline-flex items-center gap-1 text-xs font-medium text-primary">
          <ArrowLeft size={14} aria-hidden /> Insights
        </Link>
      )}

      {personQ.isLoading ? (
        <Skeleton.Region label="Loading this person">
          <Skeleton.Block className="h-24 w-full" />
        </Skeleton.Region>
      ) : !p ? (
        <FinoraCard>
          <p className="text-muted text-sm">We couldn&apos;t load this person. Refresh the page to try again.</p>
        </FinoraCard>
      ) : (
        <>
          <FinoraCard>
            {nameDraft === null ? (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="text-xl font-semibold text-ink">{p.label}</h1>
                <Button ref={renameButton} size="sm" variant="secondary" disabled={busy} onClick={() => { setFailed(null); setNameDraft(p.label); }}>
                  Rename
                </Button>
              </div>
            ) : (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (nameDraft.trim() === p.label) { setNameDraft(null); setFailed(null); } else void saveName(nameDraft);
                }}
              >
                <label className="flex flex-col gap-1 text-xs text-muted">
                  Name
                  <input
                    autoFocus
                    value={nameDraft}
                    maxLength={60}
                    // Someone else's name: never corrected, nor filled in with the user's own.
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setNameDraft(null); setFailed(null); } }}
                    className="rounded-md border border-border bg-surface px-3 py-1.5 text-base text-ink"
                  />
                </label>
                <Button size="sm" type="submit" disabled={busy}>Save name</Button>
                <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => { setNameDraft(null); setFailed(null); }}>
                  Cancel
                </Button>
              </form>
            )}
            {p.bankLabel && (
              <p className="text-xs text-muted mt-1">
                {`Bank name: ${p.bankLabel}`}
                {' '}
                <button type="button" className="text-primary font-medium" disabled={busy} onClick={() => void saveName(null)}>
                  Use the bank&apos;s name
                </button>
              </p>
            )}
            <p className={`text-lg font-semibold mt-1 ${p.owedToUser > 0 ? 'text-success' : p.owedToUser < 0 ? 'text-danger' : 'text-ink'}`}>
              {p.owedToUser > 0 ? `Owes you ${rupees(p.owedToUser)}` : p.owedToUser < 0 ? `You owe ${rupees(-p.owedToUser)}` : 'All settled'}
            </p>
            {p.owedToUser !== 0 && p.since && <p className="text-xs text-muted">{`Open since ${dayMonth(p.since)}`}</p>}
            {p.paymentTxnId && (
              <Link
                to={`/app/transactions?person=${encodeURIComponent(p.paymentTxnId)}`}
                state={{ payee: p.label, incoming: false } satisfies SeeAllState}
                onClick={() => trackNavigation('transactions', 'contextual')}
                className="inline-block mt-2 text-sm font-medium text-primary underline"
              >
                Show all payments
              </Link>
            )}
            {(summaryText(p, null) || p.owedToUser > 0) && (
              <div className="mt-2">
                <div className="flex flex-wrap gap-2">
                  {p.owedToUser > 0 && (
                    <Button size="sm" onClick={() => ask({ label: p.label, owed: p.owedToUser })}>Ask</Button>
                  )}
                  {summaryText(p, null) && (
                    <Button size="sm" variant="secondary" onClick={() => void openSummary()}>Share summary</Button>
                  )}
                </div>
                {shareNotice && <p role="status" className="text-xs text-success break-all mt-1">{shareNotice}</p>}
                {askPrompt}
              </div>
            )}
            {p.owedToUser !== 0 && cashOpen && (
              <div className="mt-3">
                <CashForm label={p.label} owed={p.owedToUser} busy={busy} onCancel={() => setCashOpen(false)}
                  onSave={(amount) => void saveCash(amount, p.owedToUser)} />
              </div>
            )}
            {p.owedToUser !== 0 && !cashOpen && (
              // Settling here, any time: Insights only asks after the balance has been open 60 days.
              // "Let it go" is only for what they owe the user (D2).
              <div className="flex flex-wrap gap-2 mt-3">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setFailed(null); setSaved(null); setCashOpen(true); }}>
                  {p.owedToUser > 0 ? 'Paid in cash' : 'Paid them in cash'}
                </Button>
                {p.owedToUser > 0 && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void save(() => peopleApi.settle(personKey, 'LET_GO'), 'Let go.')}>
                    Let it go
                  </Button>
                )}
              </div>
            )}
            {aboutCash && saved && <p role="status" className="text-success text-xs mt-2">{saved}</p>}
            {aboutCash && failed && <p role="alert" className="text-danger text-xs mt-2">{failed}</p>}
          </FinoraCard>

          {p.timeline.length > 0 && (
            <FinoraCard>
              <SectionHeader title="History" />
              <ul>
                {p.timeline.map((item, i) => {
                  const entryId = item.entryId;
                  // People Part 13: an open loan (or split part) can say when it is due. An older server
                  // sends no open flag, and no due date is offered.
                  const canDue = item.open === true && (!!entryId || !!item.partId);
                  const due = item.open && item.dueDate ? dueLine(item.dueDate, today) : null;
                  return (
                    <li key={entryId ?? item.partId ?? `${item.date}-${item.kind}-${item.txnId ?? i}`} className="flex items-center gap-3 text-sm border-b border-dashed py-2 last:border-b-0">
                      <span className="w-14 text-2xs text-muted">{dayMonth(item.date)}</span>
                      <span className="flex-1 text-ink">
                        {describe(item)}
                        {due && <span className={`block text-xs ${due.late ? 'text-warning' : 'text-muted'}`}>{due.text}</span>}
                      </span>
                      {canDue && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setDueFor(item)}
                          aria-label={`Due date for ${describe(item).toLowerCase()}`}
                          className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                        >
                          Due date
                        </button>
                      )}
                      {/* A share has no entry: it is undone on its bill. An older server sends no ids. */}
                      {entryId && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void save(() => peopleApi.deleteEntry(entryId), 'Undone.')}
                          aria-label={`Undo ${describe(item).toLowerCase()}`}
                          className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                        >
                          Undo
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </FinoraCard>
          )}

          {p.rules.length > 0 && (
            <FinoraCard>
              <SectionHeader title="Every month" />
              <ul>
                {p.rules.map((r) => {
                  const name = r.billCategory ?? 'bill';
                  return (
                    <li key={r.id} className="flex items-center gap-3 text-sm border-b border-dashed py-2 last:border-b-0">
                      <span className="flex-1 min-w-0">
                        <span className="block text-ink">{`${name} shares, every month`}</span>
                        {r.billMerchant && <span className="block text-2xs text-muted truncate">{r.billMerchant}</span>}
                      </span>
                      <Button size="sm" variant="danger" disabled={busy} aria-label={`Remove the ${name} rule`} onClick={() => void save(() => peopleApi.removeSplitRule(r.id))}>
                        Remove
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </FinoraCard>
          )}

          {/* Payee joins: one person the bank prints two ways. Shown only while the server offers it. */}
          {p.paymentTxnId && (
            <div className="px-1">
              <PayeeJoin txnId={p.paymentTxnId} subject="person" />
            </div>
          )}

          <FinoraCard>
            <label htmlFor="person-relationship" className="block font-medium text-ink text-sm">{`Who is ${p.label} to you?`}</label>
            <select
              id="person-relationship"
              value={confirm?.tag ?? shownRelationship(p) ?? ''}
              disabled={busy}
              onChange={(e) => void chooseTag((e.target.value || null) as Relationship | null)}
              className="mt-2 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-ink"
            >
              <option value="">None</option>
              {RELATIONSHIP_GROUPS.map((g) => (
                <optgroup key={g.title} label={g.title}>
                  {g.tags.map((t) => <option key={t} value={t}>{relationshipLabel(t)}</option>)}
                </optgroup>
              ))}
            </select>
            {relationshipHelper(shownRelationship(p), p.label) && (
              <p className="text-xs text-muted mt-1">{relationshipHelper(shownRelationship(p), p.label)}</p>
            )}
          </FinoraCard>
          {dueFor && (
            <DueDateDialog item={dueFor} today={today} onClose={() => setDueFor(null)} onSave={(d) => saveDue(dueFor, d)} />
          )}
          {confirm && (
            <FileConfirm
              name={p.label}
              preview={confirm.preview}
              onCancel={() => setConfirm(null)}
              onFile={() => void saveTag(confirm.tag, confirm.previous)}
            />
          )}
          {preview && (
            <SummaryPreview
              to={p.label}
              text={preview}
              hasNotes={(p.openItems ?? []).some((i) => !!i.note)}
              onClose={() => setPreview(null)}
              onShare={async () => {
                // Straight from the press: a browser only opens its share sheet from the click itself.
                const notice = await handOver(preview, 'summary', p.label);
                setPreview(null);
                setShareNotice(notice);
              }}
            />
          )}
          {!aboutCash && saved && (
            <p role="status" className="text-success text-xs">
              {saved}
              {undo && (
                <>
                  {' '}
                  <button type="button" disabled={busy} className="font-medium text-primary hover:underline disabled:opacity-50"
                    onClick={() => void runUndo(undo)}>
                    Undo
                  </button>
                </>
              )}
            </p>
          )}
          {!aboutCash && failed && <p role="alert" className="text-danger text-xs">{failed}</p>}
        </>
      )}
    </div>
  );
}

/** People Part 13: the due date form, as a dialog over the person page. */
function DueDateDialog({ item, today, onClose, onSave }: {
  item: PersonTimelineItem; today: string; onClose: () => void; onSave: (dueDate: string | null) => void;
}) {
  const panelRef = useDialogA11y({ onClose });
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="due-date-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-sm p-5 pointer-events-auto"
        >
          <DueDateForm borrowed={item.kind === 'BORROWED'} loanDay={item.date} dueDate={item.dueDate ?? null} today={today}
            titleId="due-date-title" onCancel={onClose} onSave={onSave} />
        </div>
      </div>
    </>
  );
}

/** Before a service tag files their payments (spec §5.1): how many, where to, and what stays. */
function FileConfirm({ name, preview, onCancel, onFile }: {
  name: string; preview: RelationshipPreview; onCancel: () => void; onFile: () => void;
}) {
  const panelRef = useDialogA11y({ onClose: onCancel });
  const n = preview.willFile;
  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onCancel} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="file-confirm-title"
          tabIndex={-1}
          className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-md p-5 pointer-events-auto space-y-3"
        >
          <h3 id="file-confirm-title" className="font-semibold text-ink text-sm">
            {`File ${n} ${n === 1 ? 'payment' : 'payments'} to ${name}, and future ones, as ${preview.categoryName}?`}
          </h3>
          {preview.keptAsSet > 0 && <p className="text-sm text-muted">{`${preview.keptAsSet} you set yourself stay as they are.`}</p>}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>
            <Button type="button" onClick={onFile}>File them</Button>
          </div>
        </div>
      </div>
    </>
  );
}
