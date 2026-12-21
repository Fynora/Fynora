import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Card, SectionHeading } from './Card';
import { CategoryPickerModal } from './CategoryPickerModal';
import { QuickSortPattern } from './QuickSortPattern';
import { patternLine, payeeKeyOf } from '../lib/payeePattern';
import { usePersonLabel } from '../lib/personLabel';
import { payoffLine, tagPayoffLine } from '../lib/quickSortPayoff';
import { relationshipLabel, type Relationship } from '../lib/relationships';
import { ProgressBar } from './dashboard/ProgressBar';
import { peopleApi, transactionsApi } from '../api/endpoints';
import { fmtCurrency, fmtDate } from '../lib/format';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { safeStorage } from '../lib/safeStorage';
import { quickSortSkipsSaved, saveQuickSortSkip } from '../lib/quickSortSkips';
import {
  DASHBOARD_QUESTION_LIMIT, DASHBOARD_QUICK_SORT_KEY, isHiddenToday, notNowValue,
} from '../lib/dashboardQuickSort';
import { spacing, useTheme } from '../theme';
import type { CounterpartyWho, QuickSortBatch, QuickSortKind, QuickSortQuestion } from '../types';
import { useReportAvailable } from '../lib/useReportAvailable';
import { WhoStep } from './WhoStep';
import { QuickSortTagLine } from './QuickSortTagLine';

/** The question once "Who is this?" is answered -- the web's WHO_PROMPT. */
const WHO_PROMPT: Record<CounterpartyWho, string> = {
  PERSON: 'What was this person paid for?',
  BUSINESS: 'What kind of shop is this?',
  FINANCIAL_INSTITUTION: 'What was this payment to the bank for?',
};

const PROMPT: Record<QuickSortKind, string> = {
  PERSON_PAID: 'What was this person paid for?',
  SHOP: 'What kind of shop is this?',
  GUESS: '',
  MONEY_IN: 'What was this money?',
};

/**
 * Quick sort on mobile: a few payee questions, biggest money first, one at a time -- the same
 * questions, answers and wording as the web's QuickSortCard. The server (QuickSortService) decides
 * the batch and the answers offered. Laid out for a phone: the count sits beside the title over a
 * progress bar, what the saved answer filed is named above the next question, and "Skip for now" sits apart
 * from the answer chips. {@code onLoaded} tells the screen how many questions the first batch
 * has, so it can keep its full review lists one tap away while there are questions to answer.
 *
 * variant "dashboard" (spec docs/superpowers/specs/2026-11-13-dashboard-quick-sort-design.md): the
 * same questions, at most DASHBOARD_QUESTION_LIMIT per visit, then how many payees are still
 * waiting and {@code onOpenFull} to the full Quick sort. No progress bar, no "Sort 10 more", never
 * "Stop asking about these". "Not now" hides it until tomorrow for accountEmail on this device.
 * {@code onLoaded(0)} also fires whenever it stops showing (hidden today, failed, Not now, nothing
 * left), so the Dashboard can bring its review nudge back.
 */
export function QuickSortPanel({ onLoaded, variant = 'full', accountEmail = null, onOpenFull, onSeeAll, plain = false, onAvailable }: {
  onLoaded?: (questions: number) => void;
  variant?: 'full' | 'dashboard';
  /** The signed-in account, for the dashboard variant's "Not now". */
  accountEmail?: string | null;
  /** Dashboard variant: open the full Quick sort. */
  onOpenFull?: () => void;
  /** Open Transactions narrowed to this question's payee (see seeAllFilters); without it the payments
   *  list offers no "See all". */
  onSeeAll?: (question: QuickSortQuestion) => void;
  /** Dashboard variant: without a card of its own, for a page that already frames it. */
  plain?: boolean;
  /** Dashboard variant: told whether there is anything to show, once that is known. Unlike onLoaded it
   *  stays true while a tag can still be undone. */
  onAvailable?: (available: boolean) => void;
}) {
  const dashboard = variant === 'dashboard';
  // Dashboard: null until the stored "Not now" is read (SecureStore is async), so nothing flashes.
  const [hidden, setHidden] = useState<boolean | null>(dashboard ? null : false);
  const c = useTheme();
  const queryClient = useQueryClient();
  const [batch, setBatch] = useState<QuickSortBatch | null>(null);
  const [unloadable, setUnloadable] = useState(false);
  const [index, setIndex] = useState(0);
  const [startTotal, setStartTotal] = useState<number | null>(null);
  const [answeredInBatch, setAnsweredInBatch] = useState(0);
  // Questions skipped (or put back by an Undo) since the last batch was loaded. The ones skipped
  // before that are the batch's own count, batch.skipped.
  const [skippedHere, setSkippedHere] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // "Stop asking about these" taken for this batch's rest: that money left the queue unsorted, and
  // the rest is no longer offered. Questions skipped earlier are still waiting.
  const [restStopped, setRestStopped] = useState(false);
  // The answer just saved, named above the next question: without it the question swaps with
  // nothing on screen saying the last one landed. Since spec 2026-11-15-quick-sort-answer-payoff-design.md
  // it also says what the answer filed and whether Fynora remembers the payee, and it stays above
  // "All sorted" and the Dashboard ending. Cleared by anything that is not a saved answer.
  const [saved, setSaved] = useState<{ question: QuickSortQuestion; line: (payee: string) => string } | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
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

  function load(first: boolean) {
    // From when it was asked, not answered: a rename in between is newer than these names.
    const askedAt = Date.now();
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
        setLoadedAt(askedAt);
        setIndex(0);
        setAnsweredInBatch(0);
        setRestStopped(false);
        setStartTotal((prev) => prev ?? b.waitingTotal);
        if (first) onLoaded?.(b.questions.length);
      })
      .catch(() => {
        // The first fetch failing hides the panel: the screen's full lists still work. A later one
        // keeps the panel and says so.
        if (first) {
          setUnloadable(true);
          onLoaded?.(0);
        } else {
          setError("We couldn't load more questions. Please try again.");
        }
      });
  }
  // Loads once, on mount. Dashboard: reads "Not now" first and skips the fetch if it was taken today.
  useEffect(() => {
    if (!dashboard) {
      load(true);
      return;
    }
    let cancelled = false;
    safeStorage.getItem(DASHBOARD_QUICK_SORT_KEY)
      .catch(() => null)
      .then((stored) => {
        if (cancelled) return;
        if (isHiddenToday(stored, accountEmail, new Date())) {
          setHidden(true);
          onLoaded?.(0);
        } else {
          setHidden(false);
          load(true);
        }
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only: props and load are fixed for this visit
  }, []);

  // The dashboard asks the batch's first few, in the server's order. Still waiting once they are
  // done: the unasked rest of the batch, the ones skipped here (skipping files nothing), and every
  // payee after the batch. Not the ones skipped on an earlier visit: the Dashboard does not come back
  // to say a question it was told to skip is still waiting.
  const asked = batch ? (dashboard ? Math.min(batch.questions.length, DASHBOARD_QUESTION_LIMIT) : batch.questions.length) : 0;
  const stillWaiting = batch ? batch.questions.length - asked + skippedHere + batch.rest.questions : 0;
  // Every skipped question still waiting: the ones skipped before this batch and the ones since.
  const skipped = (batch?.skipped ?? 0) + skippedHere;
  const dashboardFinished = dashboard && batch !== null && index >= asked && stillWaiting === 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- onLoaded is the screen's callback, not state
  useEffect(() => { if (dashboardFinished && index > 0) onLoaded?.(0); }, [dashboardFinished]);
  // The card is kept while a tag's Undo is on offer, even with nothing left to ask.
  const dashboardDone = dashboardFinished && !tagUndo;
  useReportAvailable(hidden || unloadable ? false : batch ? !!startTotal && !dashboardDone : undefined, onAvailable);

  // This panel can stay mounted under a person's page (Category review): a rename there shows here
  // without loading the questions again, which would lose the place in them.
  const asking = batch && index < asked ? batch.questions[index] : undefined;
  const askingName = usePersonLabel(asking && payeeKeyOf(asking.id), loadedAt);
  const savedName = usePersonLabel(saved ? payeeKeyOf(saved.question.id) : undefined, loadedAt);

  // Hidden only when the first batch found nothing waiting; a later empty batch (everything left
  // was skipped) still shows the end of the run.
  if (hidden !== false || !batch || !startTotal) return null;

  const current: QuickSortQuestion | undefined = asking && { ...asking, payee: askingName ?? asking.payee };
  const lastSaved = saved?.line(savedName ?? saved.question.payee);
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
        dashboard ? 'DASHBOARD' : undefined, ...(q.askWho ? [who ?? null] as const : [] as const));
      hapticSuccess();
      const line = (payee: string) => tagPayoffLine(result, relationshipLabel(relationship), payee, fmtCurrency);
      setSaved({ question: q, line });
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
      }
      AccessibilityInfo.announceForAccessibility(line(q.payee));
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setError("We couldn't save that answer. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function undoTag() {
    if (!tagUndo || !saved) return;
    const question = saved.question;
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
      hapticSuccess();
      const text = restored > 0 ? 'Undone.' : "This can't be undone: who they are has changed since.";
      setSaved({ question, line: () => text });
      setTagUndo(null);
      AccessibilityInfo.announceForAccessibility(text);
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setError("We couldn't undo that. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function answer(q: QuickSortQuestion, category: string) {
    setSaving(true);
    setError(null);
    setSaved(null);
    setTagUndo(null);
    // Sent only for a question that asked who, so a question without the step answers exactly as before.
    const whoArg = q.askWho ? [who ?? null] as const : [] as const;
    try {
      const result = await (dashboard
        ? transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind, 'DASHBOARD', ...whoArg)
        : q.askWho
          ? transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind, undefined, ...whoArg)
          : transactionsApi.quickSortAnswer(q.anchorTransactionId, category, q.kind));
      hapticSuccess();
      setAnsweredInBatch((n) => n + q.total);
      setIndex((i) => i + 1);
      setWho(undefined);
      const line = (payee: string) => payoffLine(result, category, payee, fmtCurrency);
      setSaved({ question: q, line });
      // Announced here, once: iOS ignores accessibilityLiveRegion, and both would say it twice on Android.
      AccessibilityInfo.announceForAccessibility(line(q.payee));
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setError("We couldn't save that answer. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  function skip(q: QuickSortQuestion) {
    saveQuickSortSkip(q.id, dashboard ? 'DASHBOARD' : undefined);
    setTagUndo(null);
    setSkippedHere((n) => n + 1);
    setIndex((i) => i + 1);
    setWho(undefined);
    setError(null);
    setSaved(null);
  }

  async function sortMore() {
    setSaved(null);
    try {
      await transactionsApi.quickSortMore();
    } catch {
      // Only a usage counter; the next batch is what matters.
    }
    load(false);
  }

  async function askSkippedAgain() {
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      await quickSortSkipsSaved();
      await transactionsApi.quickSortAskSkippedAgain();
      load(false);
    } catch {
      hapticError();
      setError("We couldn't bring the skipped questions back. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function stopAsking() {
    if (!batch) return;
    setSaving(true);
    setError(null);
    setSaved(null);
    try {
      await transactionsApi.quickSortKeepRest(batch.rest.transactionIds);
      hapticSuccess();
      setRestStopped(true);
      invalidateFinancialData(queryClient);
    } catch {
      hapticError();
      setError("We couldn't stop these questions. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const chip = (label: string, onPress: () => void, primary = false) => (
    <Pressable
      key={label}
      onPress={onPress}
      disabled={saving}
      accessibilityRole="button"
      style={[styles.chip, primary
        ? { backgroundColor: c.primary, borderColor: c.primary }
        : { borderColor: c.border }, saving && styles.dimmed]}
    >
      {/* onPrimary, not white: dark mode's primary is near-white, and white on it was unreadable. */}
      <Text style={[styles.chipText, { color: primary ? c.onPrimary : c.ink }]}>{label}</Text>
    </Pressable>
  );

  /** What the last answer or tag did; after a tag that filed payments, with its Undo. */
  const payoff = (text: string) => (
    <View style={styles.savedRow}>
      <Text style={[styles.saved, styles.grow, { color: c.successInk }]} testID="quick-sort-payoff">{text}</Text>
      {tagUndo ? (
        <Pressable onPress={() => void undoTag()} disabled={saving} accessibilityRole="button"
          style={[styles.undo, saving && styles.dimmed]}>
          <Text style={[styles.skipText, { color: c.primary }]}>Undo</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const tagLine = (q: QuickSortQuestion) => canTag(q)
    ? <QuickSortTagLine payee={q.payee} disabled={saving} onPick={(t) => void tag(q, t)} />
    : null;

  function notNow() {
    void safeStorage.setItem(DASHBOARD_QUICK_SORT_KEY, notNowValue(accountEmail, new Date()));
    setHidden(true);
    onLoaded?.(0);
  }

  if (dashboard) {
    if (dashboardDone) return null;
    const Frame = plain ? View : Card;
    return (
      <Frame style={plain ? undefined : styles.card}>
        <SectionHeading
          title="Sort a few payments"
          action={current ? (
            <Text
              style={[styles.counter, { color: c.mutedInk }]}
              accessibilityLabel={`Question ${index + 1} of ${asked}`}
            >
              {index + 1} of {asked}
            </Text>
          ) : undefined}
        />
        {lastSaved ? payoff(lastSaved) : null}
        {current ? (
          <View>
            <Text style={[styles.payee, { color: c.ink }]}>{current.payee}</Text>
            {patternLine(current) ? <QuickSortPattern key={current.id} question={current} onSeeAll={onSeeAll} /> : (
              <Text style={[styles.meta, { color: c.mutedInk }]}>
                {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmtCurrency(current.total)}
              </Text>
            )}
            {current.askWho ? <WhoStep value={who} onPick={setWho} disabled={saving} /> : null}
            <Text style={[styles.body, { color: c.ink }]}>
              {promptFor(current)}
            </Text>
            <View style={styles.chips} testID="quick-sort-answers">
              {current.kind === 'GUESS' && current.currentCategory
                ? chip('Correct', () => void answer(current, current.currentCategory!))
                : null}
              {answersFor(current)
                .filter((a) => !(current.kind === 'GUESS' && a === current.currentCategory))
                .map((a) => chip(a, () => void answer(current, a)))}
              {chip(current.kind === 'GUESS' ? 'Change' : 'More…', () => setPickerOpen(true))}
            </View>
            {tagLine(current)}
            <View style={styles.dashboardActions}>
              <Pressable onPress={() => skip(current)} disabled={saving} accessibilityRole="button" style={[styles.skip, saving && styles.dimmed]}>
                <Text style={[styles.skipText, { color: c.mutedInk }]}>Skip</Text>
              </Pressable>
              <Pressable onPress={notNow} disabled={saving} accessibilityRole="button" style={[styles.skip, saving && styles.dimmed]}>
                <Text style={[styles.skipText, { color: c.mutedInk }]}>Not now</Text>
              </Pressable>
            </View>
          </View>
        ) : stillWaiting > 0 ? (
          <View>
            <Text style={[styles.body, { color: c.ink }]}>
              {stillWaiting} {stillWaiting === 1 ? 'person or business' : 'people or businesses'} still to sort
            </Text>
            <View style={styles.chips}>{chip('Open Quick sort', () => onOpenFull?.())}</View>
          </View>
        ) : null}
        {error ? <Text style={[styles.body, { color: c.dangerInk }]}>{error}</Text> : null}
        <CategoryPickerModal
          visible={pickerOpen}
          title="Choose a category"
          silent
          selectedName={null}
          onSelect={(category) => {
            setPickerOpen(false);
            if (current) void answer(current, category.name);
          }}
          onClose={() => setPickerOpen(false)}
        />
      </Frame>
    );
  }

  return (
    <Card style={styles.card}>
      <SectionHeading
        title="Quick sort"
        action={current ? (
          <Text
            style={[styles.counter, { color: c.mutedInk }]}
            accessibilityLabel={`Question ${index + 1} of ${batch.questions.length}`}
          >
            {index + 1} of {batch.questions.length}
          </Text>
        ) : undefined}
      />
      <ProgressBar percent={sortedPct} color={c.primary} testID="quick-sort-progress" />
      <Text style={[styles.progress, { color: c.mutedInk }]}>
        You've sorted {sortedPct}% of the money waiting for a category
      </Text>

      {lastSaved ? payoff(lastSaved) : null}

      {allSorted ? (
        <Text style={[styles.body, { color: c.ink }]}>That's all for now. You can change any category later in Transactions.</Text>
      ) : current ? (
        <View>
          <Text style={[styles.payee, { color: c.ink }]}>{current.payee}</Text>
          {patternLine(current) ? <QuickSortPattern key={current.id} question={current} onSeeAll={onSeeAll} /> : (
            <Text style={[styles.meta, { color: c.mutedInk }]}>
              {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmtCurrency(current.total)} · latest {fmtDate(current.latestDate) ?? current.latestDate}
            </Text>
          )}
          {current.largeOneOff ? (
            <Text style={[styles.badge, { color: c.ink, backgroundColor: c.border }]}>Large one-off payment</Text>
          ) : null}
          {current.askWho ? <WhoStep value={who} onPick={setWho} disabled={saving} /> : null}
          <Text style={[styles.body, { color: c.ink }]}>
            {promptFor(current)}
          </Text>
          <View style={styles.chips} testID="quick-sort-answers">
            {current.kind === 'GUESS' && current.currentCategory
              ? chip('Correct', () => void answer(current, current.currentCategory!), true)
              : null}
            {answersFor(current)
              .filter((a) => !(current.kind === 'GUESS' && a === current.currentCategory))
              .map((a) => chip(a, () => void answer(current, a)))}
            {chip(current.kind === 'GUESS' ? 'Change' : 'More…', () => setPickerOpen(true))}
          </View>
          {tagLine(current)}
          {/* Apart from the answers: Skip saves nothing, and as a chip among them it read as one. */}
          <Pressable onPress={() => skip(current)} disabled={saving} accessibilityRole="button" style={[styles.skip, saving && styles.dimmed]}>
            <Text style={[styles.skipText, { color: c.mutedInk }]}>Skip for now</Text>
          </Pressable>
        </View>
      ) : restOffered ? (
        <View>
          <View style={styles.chips}>
            {chip('Sort 10 more', () => void sortMore(), true)}
            {chip('Stop asking about these', () => void stopAsking())}
          </View>
          <Text style={[styles.meta, { color: c.mutedInk }]}>
            {batch.rest.payments} {batch.rest.payments === 1 ? 'payment' : 'payments'} ({fmtCurrency(batch.rest.amount)}) stay as Personal Transfer or Other. You can change any of them later in Transactions.
          </Text>
        </View>
      ) : (
        // Not all sorted, nothing to ask or offer: only skipped questions are left.
        <View>
          <Text style={[styles.body, { color: c.ink }]}>
            You skipped {skipped} {skipped === 1 ? "question. It's" : "questions. They're"} still waiting.
          </Text>
          <View style={styles.chips}>{chip('Ask the skipped ones again', () => void askSkippedAgain())}</View>
        </View>
      )}

      {error ? <Text style={[styles.body, { color: c.dangerInk }]}>{error}</Text> : null}

      <CategoryPickerModal
        visible={pickerOpen}
        title="Choose a category"
        // The pick is the answer; the answer's success or error is its one haptic.
        silent
        selectedName={null}
        onSelect={(category) => {
          setPickerOpen(false);
          if (current) void answer(current, category.name);
        }}
        onClose={() => setPickerOpen(false)}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.md },
  progress: { fontSize: 12, marginTop: 6, marginBottom: spacing.sm },
  counter: { fontSize: 12, fontWeight: '600' },
  saved: { fontSize: 12, fontWeight: '600', marginBottom: spacing.sm },
  savedRow: { flexDirection: 'row', alignItems: 'center', columnGap: spacing.sm },
  grow: { flex: 1 },
  // 44pt tall, like Skip: the smallest comfortable touch target.
  undo: { minHeight: 44, justifyContent: 'center', marginBottom: spacing.sm },
  payee: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 2 },
  badge: {
    alignSelf: 'flex-start', fontSize: 10, fontWeight: '700', marginTop: 4,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, overflow: 'hidden',
  },
  body: { fontSize: 14, marginTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.sm },
  // At least 44pt tall, the smallest comfortable touch target; 8pt of padding alone left them
  // shorter. The padding stays so large text still clears the chip's edge.
  chip: {
    borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, justifyContent: 'center',
  },
  chipText: { fontSize: 14, fontWeight: '600' },
  dimmed: { opacity: 0.5 },
  skip: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: spacing.xs },
  skipText: { fontSize: 13, fontWeight: '600' },
  // Skip and Not now side by side, apart from the answers; wraps at the largest text sizes.
  dashboardActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, marginTop: spacing.xs },
});
