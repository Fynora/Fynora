import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { peopleApi, transactionsApi } from '../api/endpoints';
import { CategoryCombobox } from './CategoryCombobox';
import { CategoryCreateEditPanel } from './CategoryCreateEditPanel';
import { Link } from 'react-router-dom';
import type { CounterpartyWho, QuickSortBatch, QuickSortKind, QuickSortQuestion } from '../types';
import { WhoStep } from './WhoStep';
import { formatDate } from '../utils/date';
import { trackNavigation } from '../lib/trackNavigation';
import { patternLine } from '../lib/payeePattern';
import { payoffLine, tagPayoffLine } from '../lib/quickSortPayoff';
import { relationshipLabel, type Relationship } from '../lib/relationships';
import { QuickSortTagLine } from './QuickSortTagLine';
import { QuickSortPattern } from './QuickSortPattern';
import { safeStorage } from '../lib/safeStorage';
import { quickSortSkipsSaved, saveQuickSortSkip } from '../lib/quickSortSkips';
import { useReportAvailable } from '../hooks/useReportAvailable';
import {
  DASHBOARD_QUESTION_LIMIT, DASHBOARD_QUICK_SORT_KEY, isHiddenToday, notNowValue,
} from '../lib/dashboardQuickSort';

function fmt(n: number) {
  return (n < 0 ? '-₹' : '₹') + Math.round(Math.abs(n)).toLocaleString('en-IN');
}

const PROMPT: Record<QuickSortKind, string> = {
  PERSON_PAID: 'What was this person paid for?',
  SHOP: 'What kind of shop is this?',
  GUESS: '',
  MONEY_IN: 'What was this money?',
};

/** The question once "Who is this?" is answered (who-is-this design, 8.1). */
const WHO_PROMPT: Record<CounterpartyWho, string> = {
  PERSON: 'What was this person paid for?',
  BUSINESS: 'What kind of shop is this?',
  FINANCIAL_INSTITUTION: 'What was this payment to the bank for?',
};

/** Query keys every review card refreshes after a category change. */
const AFFECTED_QUERIES = ['transactions', 'recent-transactions', 'dashboard-summary', 'insights', 'ai-insights', 'recurring', 'budgets'];

/**
 * What the last answer filed (spec 2026-11-15-quick-sort-answer-payoff-design.md). Always rendered,
 * empty when there is nothing to say, so a screen reader announces each new line once.
 */
function PayoffLine({ text, onUndo, disabled = false }: { text: string | null; onUndo?: () => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3">
      <p role="status" className={text ? 'text-sm text-ink' : 'sr-only'}>{text ?? ''}</p>
      {text && onUndo && (
        <button type="button" disabled={disabled} className="text-sm font-medium text-primary underline disabled:opacity-60"
          onClick={onUndo}>
          Undo
        </button>
      )}
    </div>
  );
}

/**
 * Quick sort: a few payee questions, biggest money first, in place of studying every waiting row.
 * The server (QuickSortService) decides the batch -- 80% of the waiting money or 10 questions --
 * and the answers offered; this card asks one question at a time. Skip is saved on the server, so a
 * skipped question stays away after a refresh, on other devices and in later batches; the batch
 * says how many it left out for that reason, and "Ask the skipped ones again" brings them back. Progress is the money sorted
 * out of everything that waited, earlier visits included (the batch's sortedTotal), so it carries
 * across "Sort 10 more" and across visits.
 *
 * variant "dashboard" (spec docs/superpowers/specs/2026-11-13-dashboard-quick-sort-design.md): the
 * same questions, at most DASHBOARD_QUESTION_LIMIT per visit, then how many payees are still waiting
 * and a way to the full Quick sort. No progress line, no "Sort 10 more", and never "Stop asking
 * about these": nothing leaves the queue from the Dashboard unless it is answered. "Not now" hides it
 * until tomorrow for accountEmail on this device. Loading, empty and failed all render nothing.
 */
export function QuickSortCard({ variant = 'full', accountEmail = null, onAvailable }: {
  variant?: 'full' | 'dashboard';
  /** The signed-in account, for the dashboard variant's "Not now". */
  accountEmail?: string | null;
  /** Told whether the dashboard variant has anything to show, once that is known. */
  onAvailable?: (available: boolean) => void;
} = {}) {
  const dashboard = variant === 'dashboard';
  const [hidden, setHidden] = useState(() =>
    dashboard && isHiddenToday(safeStorage.getItem(DASHBOARD_QUICK_SORT_KEY), accountEmail, new Date()));
  const queryClient = useQueryClient();
  const [batch, setBatch] = useState<QuickSortBatch | null>(null);
  const [unloadable, setUnloadable] = useState(false);
  const [index, setIndex] = useState(0);
  const [startTotal, setStartTotal] = useState<number | null>(null);
  const [answeredInBatch, setAnsweredInBatch] = useState(0);
  // The line after an answer (spec 2026-11-15-quick-sort-answer-payoff-design.md): until the next
  // answer or skip.
  const [payoff, setPayoff] = useState<string | null>(null);
  // Questions skipped (or put back by an Undo) since the last batch was loaded. The ones skipped
  // before that are the batch's own count, batch.skipped.
  const [skippedHere, setSkippedHere] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const answering = useRef(false);
  // "Stop asking about these" taken for this batch's rest: that money left the queue unsorted, and
  // the rest is no longer offered. Questions skipped earlier are still waiting.
  const [restStopped, setRestStopped] = useState(false);
  // "Who is this?" for the current question: undefined until picked, null for Not sure.
  const [who, setWho] = useState<CounterpartyWho | null | undefined>(undefined);
  // "Who is X to you?" (people relationships spec §6): the questions whose person was tagged here, so
  // the line is not offered twice, and the Undo for the last tag that filed anything.
  const [taggedIds, setTaggedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [tagUndo, setTagUndo] = useState<{
    personKey: string; undoId: string; relationship: Relationship; previousRelationship: Relationship | null;
    /** The question's money when the tag answered it: Undo puts it back as waiting. */
    answeredTotal: number | null;
  } | null>(null);

  function load(first = false) {
    // After every skip taken so far is saved, here or on another screen, or the batch would ask them again.
    void quickSortSkipsSaved()
      .then(() => (dashboard ? transactionsApi.quickSort(false, 'DASHBOARD') : transactionsApi.quickSort()))
      .then((b) => {
        setBatch(b);
        // The server now counts every skip it saved (batch.skipped); one it could not save is back
        // in the batch as a question.
        setSkippedHere(0);
        // A fresh batch's canTag is the server's word: a tag undone since is offered again.
        setTaggedIds(new Set());
        setIndex(0);
        setAnsweredInBatch(0);
        setRestStopped(false);
        setStartTotal((prev) => prev ?? b.waitingTotal);
      })
      .catch(() => {
        // The first fetch failing leaves the card hidden: the full review lists still work. A
        // later one keeps the card and says so.
        if (first) setUnloadable(true);
        else setError("We couldn't load more questions. Please try again.");
      });
  }
  // One fetch per mount; "Not now" earlier today skips it. Mount-only on purpose: "Not now" pressed
  // later sets hidden, which must not refetch, and load is a fresh closure every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (!hidden) load(true); }, []);

  // The dashboard asks the batch's first few, in the server's order.
  const asked = !batch ? 0 : dashboard ? Math.min(batch.questions.length, DASHBOARD_QUESTION_LIMIT) : batch.questions.length;
  // Every skipped question still waiting: the ones skipped before this batch and the ones since.
  const skipped = (batch?.skipped ?? 0) + skippedHere;
  // Still waiting once this visit's few are done: the batch's unasked questions, the ones skipped here
  // (skipping files nothing), and every payee after the batch. Not the ones skipped on an earlier
  // visit: the Dashboard does not come back to say a question it was told to skip is still waiting.
  const stillWaiting = batch ? batch.questions.length - asked + skippedHere + batch.rest.questions : 0;
  // The dashboard's card is kept while a tag's Undo is on offer, even with nothing left to ask.
  const dashboardDone = index >= asked && stillWaiting === 0 && !tagUndo;
  useReportAvailable(hidden || unloadable ? false : batch ? !!startTotal && !dashboardDone : undefined, onAvailable);

  // Hidden only when the first batch found nothing waiting; a later empty batch (everything left
  // was skipped) still shows the end of the run.
  if (hidden || !batch || !startTotal) return null;

  const current: QuickSortQuestion | undefined = index < asked ? batch.questions[index] : undefined;
  const restOffered = batch.rest.questions > 0 && !restStopped;
  // Nothing left to ask, offer or come back to.
  const allSorted = !current && !restOffered && skipped === 0;
  // Out of everything that waited, earlier visits included: the server's sorted money, this
  // batch's answers moved across from waiting, and a stopped rest out of the count altogether.
  // A server without sortedTotal counts this batch only. Exactly 100 once all is sorted: amounts
  // carry paise, and summed in another order than the server's total they can land a hair under.
  const sortedBefore = batch.sortedTotal ?? 0;
  const everWaiting = sortedBefore + batch.waitingTotal - (restStopped ? batch.rest.amount : 0);
  const sortedPct = allSorted ? 100 : everWaiting > 0
    ? Math.max(0, Math.min(100, Math.floor(((sortedBefore + answeredInBatch) / everWaiting) * 100)))
    : 0;

  function refreshViews() {
    for (const key of AFFECTED_QUERIES) void queryClient.invalidateQueries({ queryKey: [key] });
  }

  /** The answers to offer: the list for the picked who, else the question's own list. */
  function answersFor(q: QuickSortQuestion): string[] {
    return (q.askWho && who && q.answersByWho?.[who]) || q.answers;
  }

  /** The question to ask: the picked who's, else the kind's. */
  function promptFor(q: QuickSortQuestion): string {
    // Money received keeps its own question ("paid for" would ask about money the customer got), and
    // a guess keeps "Fynora thinks: ...", which its Correct button confirms.
    if (q.askWho && who && q.kind !== 'MONEY_IN' && q.kind !== 'GUESS') return WHO_PROMPT[who];
    return q.kind === 'GUESS' ? `Fynora thinks: ${q.currentCategory}` : PROMPT[q.kind];
  }

  /** The line shows for a person the server says can be tagged; after "Who is this?", only once Person is picked. */
  function canTag(q: QuickSortQuestion): boolean {
    return q.canTag === true && !taggedIds.has(q.id) && (!q.askWho || who === 'PERSON');
  }

  async function tag(q: QuickSortQuestion, relationship: Relationship) {
    setSaving(true);
    setError(null);
    try {
      const result = await transactionsApi.quickSortTag(q.anchorTransactionId, relationship,
        dashboard ? 'DASHBOARD' : undefined, q.askWho ? who ?? null : undefined);
      setPayoff(tagPayoffLine(result, relationshipLabel(relationship), q.payee, fmt));
      setTaggedIds((ids) => new Set(ids).add(q.id));
      setTagUndo(result.undoId && result.personKey
        ? {
          personKey: result.personKey, undoId: result.undoId, relationship,
          previousRelationship: result.previousRelationship ?? null, answeredTotal: result.answered ? q.total : null,
        }
        : null);
      if (result.answered) {
        setAnsweredInBatch((n) => n + q.total);
        setIndex((i) => i + 1);
        setWho(undefined);
        setShowMore(false);
        setCreating(null);
      }
      refreshViews();
    } catch {
      setError("We couldn't save that answer. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function undoTag() {
    if (!tagUndo) return;
    setSaving(true);
    setError(null);
    try {
      const { answeredTotal, ...undo } = tagUndo;
      const { restored } = await peopleApi.undoRelationship(undo);
      // The question's payments are waiting again: counted as a skipped question, not as sorted, so
      // "Ask the skipped ones again" (or the Dashboard's waiting count) brings the payee back.
      if (restored > 0 && answeredTotal !== null) {
        setAnsweredInBatch((n) => n - answeredTotal);
        setSkippedHere((n) => n + 1);
      }
      setPayoff(restored > 0 ? 'Undone.' : "This can't be undone: who they are has changed since.");
      setTagUndo(null);
      refreshViews();
    } catch {
      setError("We couldn't undo that. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function answer(q: QuickSortQuestion, category: string) {
    // The new-category box can be pressed again while its answer is on the way. A second answer would move two
    // questions on, and the one between would never be seen.
    if (answering.current) return;
    answering.current = true;
    setSaving(true);
    setError(null);
    setTagUndo(null);
    // Sent only for a question that asked who, so a question without the step answers exactly as before.
    const whoArg = q.askWho ? [who ?? null] as const : [] as const;
    try {
      const result = await (dashboard
        ? transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind, 'DASHBOARD', ...whoArg)
        : q.askWho
          ? transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind, undefined, ...whoArg)
          : transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind));
      setPayoff(payoffLine(result, category, q.payee, fmt));
      setAnsweredInBatch((n) => n + q.total);
      setIndex((i) => i + 1);
      setWho(undefined);
      setShowMore(false);
      setCreating(null);
      refreshViews();
    } catch {
      setError("We couldn't save that answer. Please try again.");
    } finally {
      answering.current = false;
      setSaving(false);
    }
  }

  function skip(q: QuickSortQuestion) {
    saveQuickSortSkip(q.id, dashboard ? 'DASHBOARD' : undefined);
    setPayoff(null);
    setTagUndo(null);
    setSkippedHere((n) => n + 1);
    setIndex((i) => i + 1);
    setWho(undefined);
    setShowMore(false);
    setCreating(null);
    setError(null);
  }

  async function sortMore() {
    setError(null);
    try {
      await transactionsApi.quickSortMore();
    } catch {
      // Only a usage counter; the next batch is what matters.
    }
    load();
  }

  async function askSkippedAgain() {
    setSaving(true);
    setError(null);
    try {
      await quickSortSkipsSaved();
      await transactionsApi.quickSortAskSkippedAgain();
      load();
    } catch {
      setError("We couldn't bring the skipped questions back. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function stopAsking() {
    if (!batch) return;
    setSaving(true);
    setError(null);
    try {
      await transactionsApi.quickSortKeepRest(batch.rest.transactionIds);
      setRestStopped(true);
      refreshViews();
    } catch {
      setError("We couldn't stop these questions. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function notNow() {
    safeStorage.setItem(DASHBOARD_QUICK_SORT_KEY, notNowValue(accountEmail, new Date()));
    setHidden(true);
  }

  if (dashboard) {
    if (dashboardDone) return null;
    return (
      <section className="rounded-xl border border-border bg-card p-4 space-y-3" aria-label="Sort a few payments">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Sparkles size={16} className="text-primary" /> Sort a few payments
          </h2>
          {current && <span className="text-xs text-muted">{index + 1} of {asked}</span>}
        </div>
        <PayoffLine text={payoff} onUndo={tagUndo ? () => void undoTag() : undefined} disabled={saving} />

        {current ? (
          <div className="space-y-3">
            <div>
              <p className="text-base font-semibold text-ink">{current.payee}</p>
              {patternLine(current) ? <QuickSortPattern key={current.id} question={current} /> : (
                <p className="text-xs text-muted">
                  {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmt(current.total)}
                </p>
              )}
            </div>
            {current.askWho && <WhoStep value={who} onPick={setWho} disabled={saving} />}
            <p className="text-sm text-ink">
              {promptFor(current)}
            </p>
            <div className="flex flex-wrap gap-2">
              {current.kind === 'GUESS' && current.currentCategory && (
                <button type="button" disabled={saving}
                  className="rounded-full border border-border px-3 py-1.5 text-sm text-ink hover:bg-black/5 disabled:opacity-60"
                  onClick={() => void answer(current, current.currentCategory!)}>
                  Correct
                </button>
              )}
              {answersFor(current)
                .filter((a) => !(current.kind === 'GUESS' && a === current.currentCategory))
                .map((a) => (
                  <button key={a} type="button" disabled={saving}
                    className="rounded-full border border-border px-3 py-1.5 text-sm text-ink hover:bg-black/5 disabled:opacity-60"
                    onClick={() => void answer(current, a)}>
                    {a}
                  </button>
                ))}
              <button type="button" disabled={saving}
                className="rounded-full border border-dashed border-border px-3 py-1.5 text-sm text-muted"
                onClick={() => setShowMore((v) => !v)}>
                {current.kind === 'GUESS' ? 'Change' : 'More…'}
              </button>
            </div>
            {showMore && (creating !== null ? (
              <CategoryCreateEditPanel
                mode="create"
                initialName={creating}
                onSaved={(c) => void answer(current, c.name)}
                onCancel={() => setCreating(null)}
              />
            ) : (
              <CategoryCombobox
                value=""
                onChange={(name) => { if (name) void answer(current, name); }}
                onCreateNew={(text) => setCreating(text)}
              />
            ))}
            {canTag(current) && (
              <QuickSortTagLine payee={current.payee} disabled={saving} onPick={(t) => void tag(current, t)} />
            )}
            <div className="flex justify-end gap-3">
              <button type="button" disabled={saving} className="text-sm text-muted underline" onClick={() => skip(current)}>
                Skip
              </button>
              <button type="button" disabled={saving} className="text-sm text-muted underline" onClick={notNow}>
                Not now
              </button>
            </div>
          </div>
        ) : stillWaiting > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink">
              {stillWaiting} {stillWaiting === 1 ? 'person or business' : 'people or businesses'} still to sort
            </p>
            <Link to="/app/transactions?sort=1" onClick={() => trackNavigation('transactions', 'contextual')}
              className="text-sm font-medium text-primary underline">
              Open Quick sort
            </Link>
          </div>
        )}

        {error && <p className="text-sm text-danger">{error}</p>}
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3" aria-label="Quick sort">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Sparkles size={16} className="text-primary" /> Quick sort
          {!allSorted && current && (
            <span className="text-xs font-normal text-muted">
              Question {index + 1} of {batch.questions.length}
            </span>
          )}
        </h2>
        <p className="text-xs text-muted">You've sorted {sortedPct}% of the money waiting for a category</p>
      </div>
      <PayoffLine text={payoff} onUndo={tagUndo ? () => void undoTag() : undefined} disabled={saving} />

      {allSorted && <p className="text-sm text-ink">That's all for now. You can change any category later in Transactions.</p>}

      {!allSorted && current && (
        <div className="space-y-3">
          <div>
            <p className="text-base font-semibold text-ink">{current.payee}</p>
            {patternLine(current) ? <QuickSortPattern key={current.id} question={current} /> : (
              <p className="text-xs text-muted">
                {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmt(current.total)} · latest {formatDate(current.latestDate) || current.latestDate}
              </p>
            )}
            {current.largeOneOff && (
              <p className="mt-1 inline-block rounded bg-accent-blue-bg px-2 py-0.5 text-xs text-ink">Large one-off payment</p>
            )}
          </div>

          {current.askWho && <WhoStep value={who} onPick={setWho} disabled={saving} />}
          <p className="text-sm text-ink">
            {promptFor(current)}
          </p>

          <div className="flex flex-wrap gap-2">
            {current.kind === 'GUESS' && current.currentCategory && (
              <button type="button" disabled={saving}
                className="rounded-full bg-primary px-3 py-1.5 text-sm font-medium text-on-primary disabled:opacity-60"
                onClick={() => void answer(current, current.currentCategory!)}>
                Correct
              </button>
            )}
            {answersFor(current)
              .filter((a) => !(current.kind === 'GUESS' && a === current.currentCategory))
              .map((a) => (
                <button key={a} type="button" disabled={saving}
                  className="rounded-full border border-border px-3 py-1.5 text-sm text-ink hover:bg-black/5 disabled:opacity-60"
                  onClick={() => void answer(current, a)}>
                  {a}
                </button>
              ))}
            <button type="button" disabled={saving}
              className="rounded-full border border-dashed border-border px-3 py-1.5 text-sm text-muted"
              onClick={() => setShowMore((v) => !v)}>
              {current.kind === 'GUESS' ? 'Change' : 'More…'}
            </button>
            <button type="button" disabled={saving} className="px-3 py-1.5 text-sm text-muted underline" onClick={() => skip(current)}>
              Skip
            </button>
          </div>

          {showMore && (creating !== null ? (
            <CategoryCreateEditPanel
              mode="create"
              initialName={creating}
              onSaved={(c) => void answer(current, c.name)}
              onCancel={() => setCreating(null)}
            />
          ) : (
            <CategoryCombobox
              value=""
              onChange={(name) => { if (name) void answer(current, name); }}
              onCreateNew={(text) => setCreating(text)}
            />
          ))}

          {canTag(current) && (
            <QuickSortTagLine payee={current.payee} disabled={saving} onPick={(t) => void tag(current, t)} />
          )}

          {/* Only without a pattern (an older server, or a one-row question): the pattern line opens the
              payee's payments itself. */}
          {!patternLine(current) && current.samples.length > 0 && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Show payments</summary>
              <ul className="mt-1 space-y-0.5">
                {current.samples.map((s) => (
                  <li key={s.id}>{s.date} · {fmt(s.amount)} · {s.description}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {!allSorted && !current && (
        restOffered ? (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saving}
                className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-on-primary disabled:opacity-60"
                onClick={() => void sortMore()}>
                Sort 10 more
              </button>
              <button type="button" disabled={saving}
                className="rounded-lg border border-border px-3 py-2 text-sm text-ink disabled:opacity-60"
                onClick={() => void stopAsking()}>
                Stop asking about these
              </button>
            </div>
            <p className="text-xs text-muted">
              {batch.rest.payments} {batch.rest.payments === 1 ? 'payment' : 'payments'} ({fmt(batch.rest.amount)}) stay as Personal Transfer or Other. You can change any of them later in Transactions.
            </p>
          </div>
        ) : (
          // Not all sorted, nothing to ask or offer: only skipped questions are left.
          <div className="space-y-2">
            <p className="text-sm text-ink">
              You skipped {skipped} {skipped === 1 ? "question. It's" : "questions. They're"} still waiting.
            </p>
            <button type="button" disabled={saving}
              className="rounded-lg border border-border px-3 py-2 text-sm text-ink disabled:opacity-60"
              onClick={() => void askSkippedAgain()}>
              Ask the skipped ones again
            </button>
          </div>
        )
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
    </section>
  );
}
