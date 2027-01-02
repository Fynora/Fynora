import { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type CategoryOption, type CategoryScope } from '../../api/endpoints';
import { CONFLICT, TXN_CHANGED_SINCE } from '../../api/errorCodes';
import { CategoryDeleteForm } from '../../components/CategoryDeleteForm';
import { CategoryList } from '../../components/CategoryList';
import { CategoryLookForm } from '../../components/CategoryLookForm';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { IconButton, Said } from '../../components/sheet/SheetParts';
import { refusalCode } from '../../lib/accountForm';
import { isOffline, toUserMessage } from '../../lib/apiError';
import { AppAlert } from '../../lib/appAlert';
import { scopeQuestion, TAG_NOT_SAVED, takeTagOff, type ScopeQuestion } from '../../lib/askCategoryScope';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { rowTitle } from '../../lib/ledgerRows';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { isGone, notFoundElsewhere } from '../../lib/paymentGone';
import { readPayment } from '../../lib/readPayment';
import { sentOrFound } from '../../lib/sentOrFound';
import { spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { BankCorrectionFace } from './BankCorrectionFace';
import { ChangeNote, type Change } from './ChangeNote';
import { DetailsFace, type DetailsLinks } from './DetailsFace';
import { EditFace } from './EditFace';
import { holds, payloadOf, readDraft, type Draft } from './paymentDraft';
import type { PaymentFace, PaymentTools, Run } from './paymentTools';
import { scopeHeading, ScopeFace } from './ScopeFace';
import { TransferFace } from './TransferFace';
import { WhyFace } from './WhyFace';

type Root = 'details' | 'category';
/** How a payment's sheet was opened. `visit` is new each time. */
export interface Entry { root: Root; visit: number }

/** Where someone is in the sheet, and what they have in hand there. */
interface Flow {
  /** The opening of the sheet, and the payment, it belongs to. */
  of: string;
  /** The faces gone through, the one shown last. */
  stack: PaymentFace[];
  search: string;
  /** What is being edited, from opening its form until it is left. */
  draft: Draft | null;
  ask: { question: ScopeQuestion; category: string; answer: (scope: CategoryScope) => void } | null;
  /** The category being made, edited or deleted, and where the payments of a deleted one go. */
  own: { name: string; category?: CategoryOption; target: CategoryOption | null };
}

const HEADINGS: Record<PaymentFace, string> = {
  details: 'Payment', category: 'Category', scope: '', look: 'New category', remove: 'Delete category', move: 'Move its payments to', edit: 'Edit payment',
  transfer: 'Find the other side', why: 'Why this category?', correction: 'Bank correction',
};

/**
 * Everything about one payment, in one sheet whose content changes: a second sheet opened from this one has failed
 * on iPhones before. Only an alert, and the phone's own date picker, may come over it.
 */
export function PaymentSheet({ payment, entry, place, total, canStep, onStep, accountNames, categories, share, note, deleting, onNote, onClose, onClosed, onChanged, onGone, onLeave, links }: {
  /** Null while it is closed. */
  payment: Transaction | null;
  entry: Entry;
  /** Where it is in the list, or -1. */
  place: number;
  total: number | undefined;
  canStep: (by: number) => boolean;
  onStep: (by: number) => void;
  accountNames: Map<string, string>;
  categories: CategoryOption[] | undefined;
  share: number | undefined;
  note: Change | null;
  deleting: boolean;
  onNote: (note: Change | null) => void;
  onClose: () => void;
  onClosed: () => void;
  onChanged: (latest?: Transaction) => void;
  /** The server says it is not there any more. */
  onGone: (id: string) => void;
  onLeave: (then: () => void) => void;
  links: (t: Transaction) => Omit<DetailsLinks, 'deleting' | 'onConfirmCategory'>;
}) {
  // It keeps showing the payment while it slides away.
  const [last, setLast] = useState(payment);
  if (payment && payment !== last) setLast(payment);
  const shown = payment ?? last;
  if (!shown) return null;
  return (
    <Sheet
      {...{ entry, place, total, canStep, onStep, accountNames, categories, share, note, deleting, onNote, onClose, onClosed, onChanged, onGone, onLeave, links }}
      payment={shown} open={payment !== null}
    />
  );
}

function Sheet({ payment: t, open, entry, place, total, canStep, onStep, accountNames, categories, share, note, deleting, onNote, onClose, onClosed, onChanged, onGone, onLeave, links }:
  Omit<React.ComponentProps<typeof PaymentSheet>, 'payment'> & { payment: Transaction; open: boolean }) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const of = `${entry.visit}-${t.id}`;
  const fresh = (): Flow => ({ of, stack: [entry.root], search: '', draft: null, ask: null, own: { name: '', target: null } });
  const [kept, setFlow] = useState(fresh);
  const flow = kept.of === of ? kept : fresh();
  if (flow !== kept) setFlow(flow);
  /** Only while it is still that opening of that payment: what was asked for can be answered after it was left. */
  const change = (to: (now: Flow) => Partial<Flow>) => setFlow((now) => (now.of === of ? { ...now, ...to(now) } : now));
  const face = flow.stack[flow.stack.length - 1];
  const { draft } = flow;

  // ---- one change at a time
  const running = useRef(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [failed, setFailed] = useState<{ of: string; text: string } | null>(null);
  const busy = saving !== null || formBusy || deleting;
  const run: Run = async (action, otherwise, code, quiet = false) => {
    if (running.current || deleting) return false;
    running.current = true;
    setSaving(code);
    setFailed(null);
    const startedAt = requestStartedAt();
    try {
      await action();
      if (!quiet) hapticSuccess();
      return true;
    } catch (e) {
      hapticError();
      reportTransportFailure(e, code, startedAt);
      if (isGone(e)) onGone(t.id);
      else setFailed({ of, text: typeof otherwise === 'string' ? toUserMessage(e, otherwise) : await otherwise(e) });
      return false;
    } finally {
      running.current = false;
      setSaving(null);
    }
  };

  // ---- moving about in it
  // Counted up by everything that leaves the question behind, so a late answer to it is dropped.
  const asked = useRef(0);
  const [looking, setLooking] = useState(false);
  const forget = () => { asked.current += 1; setLooking(false); setFailed(null); };
  const go = (to: PaymentFace) => {
    forget();
    change((now) => ({ stack: [...now.stack, to], ...(to === 'edit' ? { draft: { base: t, typed: {} } } : {}), ...(to === 'category' ? { search: '' } : {}) }));
  };
  const close = () => { forget(); onClose(); };
  const done = () => {
    if (entry.root === 'category') { close(); return; }
    change(() => ({ stack: ['details'], draft: null, ask: null }));
  };
  const pop = () => {
    forget();
    change((now) => ({ stack: now.stack.slice(0, -1), ...(face === 'edit' ? { draft: null } : {}) }));
  };
  /** Asks first when something was typed that would be lost. */
  const guarded = (leave: () => void) => {
    if (!draft || !readDraft(draft).dirty) { leave(); return; }
    Keyboard.dismiss();
    AppAlert.alert('Leave without saving?', 'What you changed here will be lost.', [
      { text: 'Stay', style: 'cancel' }, { text: 'Leave', style: 'destructive', onPress: leave },
    ]);
  };
  const back = flow.stack.length === 1 ? null : face === 'edit' ? () => guarded(pop) : pop;

  const tools: PaymentTools = { payment: t, busy: busy || looking, run, changed: onChanged, say: (said) => onNote({ ...said, about: t.id }), go, done, leave: onLeave };

  const why = useQuery({ queryKey: ['transaction-explanation', t.id], queryFn: () => transactionsApi.explanation(t.id), enabled: open, retry: false });
  const gone = open && isGone(why.error);
  const sayGone = useRef(onGone);
  useEffect(() => { sayGone.current = onGone; }, [onGone]);
  useEffect(() => { if (gone) sayGone.current(t.id); }, [gone, t.id]);

  // ---- which payments a category is for
  async function lookUp(category: string, answer: (scope: CategoryScope | undefined, others: number) => void) {
    forget();
    const mine = asked.current;
    Keyboard.dismiss();
    setLooking(true);
    const question = await scopeQuestion(t.id, { category, type: draft?.base.type ?? t.type, queryClient });
    if (asked.current !== mine) return;
    setLooking(false);
    if ('scope' in question) { answer(question.scope, 0); return; }
    const others = question.kind === 'others' ? question.similar : 0;
    change((now) => ({ stack: [...now.stack, 'scope'], ask: { question, category, answer: (scope) => answer(scope, others) } }));
  }
  const dropQuestion = () => change((now) => ({ stack: now.stack.filter((f) => f !== 'scope'), ask: null }));

  function saveCategory(category: string, scope: CategoryScope | undefined, others: number) {
    const confirms = category === t.categoryName;
    void run(async () => {
      const latest = await sentOrFound(
        transactionsApi.updateCategory(t.id, category, scope), t.id, t.date, (now) => now.categoryName === category && !(confirms && now.needsCategoryReview),
      );
      onChanged(latest);
      tools.say(savedWords(t, category, scope, others));
      done();
    }, async (e) => {
      dropQuestion();
      // Without a reply, and without being able to look, it is not known which category it has.
      if (isOffline(e)) return toUserMessage(e, '');
      return t.categoryId ? `Couldn't save. The category is still ${t.categoryName}.` : "Couldn't save the category. Try again.";
    }, 'ledger:apply-category');
  }

  const changeCategory = (category: string) => void lookUp(category, (scope, others) => saveCategory(category, scope, others));

  function pick({ name }: { name: string }) {
    if (draft) {
      forget();
      change((now) => ({ stack: now.stack.slice(0, now.stack.indexOf('edit') + 1), draft: now.draft && { ...now.draft, typed: { ...now.draft.typed, category: name } } }));
      return;
    }
    if (t.categoryId && name === t.categoryName && !t.needsCategoryReview) { done(); return; }
    changeCategory(name);
  }

  // ---- saving the form
  function saveDraft(edited: Draft) {
    const { now, touched, canSave } = readDraft(edited);
    if (!canSave || busy || looking) return;
    const send = (applyTo?: CategoryScope) => void run(async () => {
      const payload = payloadOf(edited, applyTo);
      const latest = await sentOrFound(transactionsApi.update(t.id, payload), t.id, now.date!, (found) => holds(found, payload));
      onChanged(latest);
      if (touched('category') && applyTo !== 'ONLY_THIS') tools.say({ text: 'Fynora will use this for future transactions like this one.' });
      done();
    }, async (e) => {
      dropQuestion();
      return [TXN_CHANGED_SINCE, CONFLICT].includes(refusalCode(e) ?? '') ? takeLatest(edited.base)
        : toUserMessage(e, "We couldn't save these changes. Please try again.");
    }, 'edit-transaction:save');
    // Asked only for a category changed on its own: the others are looked up by the payee and direction stored now.
    if (touched('category') && now.category && !touched('bankText') && !touched('type')) void lookUp(now.category, send);
    else { forget(); Keyboard.dismiss(); send(); }
  }

  const rebase = (base: Transaction) => change((now) => ({ draft: now.draft && { ...now.draft, base } }));
  /** Someone, or Fynora itself, changed the payment while it was being edited. */
  async function takeLatest(base: Transaction): Promise<string> {
    const latest = await readPayment(base.id, base.date).catch(() => null);
    onChanged(latest ?? undefined);
    if (!latest) return 'This payment changed since you opened it. Close it and open it again to change it.';
    rebase(latest);
    return 'This payment changed since you opened it. What you typed is kept. Save again to use it.';
  }

  // ---- the user's own categories
  function categoriesChanged() {
    void queryClient.invalidateQueries({ queryKey: ['categories'] });
    // A rename or a deletion changes the payments that have it.
    onChanged();
  }
  function lookSaved(saved: CategoryOption) {
    if (!flow.own.category) {
      void queryClient.invalidateQueries({ queryKey: ['categories'] });
      change((now) => ({ stack: now.stack.filter((f) => f !== 'look') }));
      pick(saved);
      return;
    }
    const was = flow.own.category.name;
    categoriesChanged();
    change((now) => ({
      search: '', stack: now.stack.filter((f) => f !== 'look'),
      draft: now.draft && now.draft.typed.category === was ? { ...now.draft, typed: { ...now.draft.typed, category: saved.name } } : now.draft,
    }));
  }
  function removed(was: CategoryOption) {
    categoriesChanged();
    change((now) => {
      if (!now.draft) return { stack: now.stack.filter((f) => f !== 'remove') };
      const { category, ...typed } = now.draft.typed;
      return { stack: now.stack.filter((f) => f !== 'remove'), draft: { ...now.draft, typed: category === was.name || category === undefined ? typed : { ...typed, category } } };
    });
    // Its payments were moved to another one, a change like any other: read again, or the save is refused as stale.
    if (draft) void readPayment(draft.base.id, draft.base.date).then((latest) => { if (latest) rebase(latest); }, () => {});
  }

  const openPerson = () => guarded(() => void run(async () => {
    const { personKey } = await peopleApi.personOf(t.id).catch(notFoundElsewhere);
    links(t).onOpenPerson(personKey);
  }, "Couldn't open this person. Try again.", 'ledger:open-person', true));

  const category = categories?.find((own) => own.id === t.categoryId);
  const heading = face === 'scope' && flow.ask ? scopeHeading(flow.ask.question, flow.ask.category) : face === 'look' && flow.own.category ? 'Edit category' : HEADINGS[face];
  const details = face === 'details';
  const list = { query: flow.search, onQuery: (search: string) => change(() => ({ search })) };
  const words = saving === 'ledger:apply-category' ? 'Saving…' : looking ? 'One moment…' : null;

  return (
    <FaceSheet
      open={open} testID="payment-sheet" heading={heading} spokenHeading={details ? rowTitle(t) : undefined}
      sub={details && place !== -1 && total !== undefined ? `${(place + 1).toLocaleString('en-IN')} of ${Math.max(total, place + 1).toLocaleString('en-IN')}` : undefined}
      faceKey={`${of}-${flow.stack.join()}`} busy={busy} back={back} onClose={() => guarded(close)} onClosed={onClosed}
      actions={details ? (
        <>
          <IconButton icon="chevron-up" label="Previous payment" disabled={busy || !canStep(-1)} onPress={() => { forget(); onStep(-1); }} />
          <IconButton icon="chevron-down" label="Next payment" disabled={busy || !canStep(1)} onPress={() => { forget(); onStep(1); }} />
        </>
      ) : undefined}
    >
      {words ? <Text accessibilityLiveRegion="polite" style={[typography.bodyM, styles.said, { color: c.mutedInk }]}>{words}</Text> : null}
      {failed?.of === of ? <View style={styles.said}><Said tone="danger" text={failed.text} /></View> : null}
      {note?.about === t.id ? (
        <View style={styles.said}><ChangeNote change={note} onUndone={onChanged} onClose={() => onNote(null)} /></View>
      ) : null}
      <View key={`${of}-${face}`} pointerEvents={busy || looking ? 'none' : 'auto'} style={styles.face}>
        {face === 'details' ? (
          <DetailsFace
            tools={tools} accountName={accountNames.get(t.accountId)} category={category} share={share} why={why}
            links={{ ...links(t), deleting, onConfirmCategory: () => changeCategory(t.categoryName) }}
          />
        ) : face === 'category' ? (
          <CategoryList
            tiles selectedName={draft ? readDraft(draft).now.category : t.categoryId ? t.categoryName : null} {...list} onPick={pick}
            onCreate={(name) => { change(() => ({ own: { name, target: null } })); go('look'); }}
            onEdit={(own) => { change(() => ({ own: { name: own.name, category: own, target: null } })); go('look'); }}
            onDelete={(own) => { change(() => ({ own: { name: own.name, category: own, target: null } })); go('remove'); }}
          />
        ) : face === 'scope' && flow.ask ? (
          <ScopeFace
            question={flow.ask.question} busy={busy} onAnswer={flow.ask.answer}
            onTagOff={() => void (async () => {
              const { question, answer } = flow.ask!;
              if (question.kind === 'tag' && await run(() => takeTagOff(question, queryClient).catch(notFoundElsewhere), TAG_NOT_SAVED, 'ledger:take-tag-off', true)) answer('SIMILAR');
            })()}
          />
        ) : face === 'look' ? (
          <CategoryLookForm
            mode={flow.own.category ? 'edit' : 'create'} initialName={flow.own.name} category={flow.own.category} suggest taken={categories}
            onBusy={setFormBusy} onSaved={lookSaved}
          />
        ) : face === 'remove' && flow.own.category ? (
          <CategoryDeleteForm
            category={flow.own.category} target={flow.own.target} onBusy={setFormBusy} onDeleted={() => removed(flow.own.category!)}
            onChooseTarget={() => { change(() => ({ search: '' })); go('move'); }}
          />
        ) : face === 'move' ? (
          <CategoryList
            tiles selectedName={flow.own.target?.name ?? null} {...list} excludeCategoryId={flow.own.category?.id}
            onPick={(target) => { change((now) => ({ search: '', own: { ...now.own, target } })); pop(); }}
          />
        ) : face === 'edit' && draft ? (
          <EditFace
            draft={draft} categories={categories} busy={busy || looking} saving={saving === 'edit-transaction:save'} onCategory={() => go('category')} onPerson={openPerson}
            onType={(typed) => change((now) => ({ draft: now.draft && { ...now.draft, typed: { ...now.draft.typed, ...typed } } }))} onSave={() => saveDraft(draft)}
          />
        ) : face === 'transfer' ? <TransferFace tools={tools} accountNames={accountNames} />
          : face === 'why' ? <WhyFace tools={tools} category={category} why={why} />
          : face === 'correction' ? <BankCorrectionFace tools={tools} /> : null}
      </View>
    </FaceSheet>
  );
}

/** What was saved, in the web's words. Undo puts back one payment, so it is offered only when one was changed. */
function savedWords(t: Transaction, category: string, scope: CategoryScope | undefined, others: number): Change {
  if (scope === 'ONLY_THIS') {
    return { text: category === t.categoryName ? `${category} is confirmed for this payment.` : `Saved. Only this payment is now ${category}.`, undo: t.id };
  }
  if (scope === undefined) return { text: `Saved. This payment is now ${category}.` };
  const future = `uture payments ${t.type === 'INCOME' ? 'from' : 'to'} ${rowTitle(t)} will be ${category}.`;
  return { text: others > 0 ? `Saved for ${others + 1} payments. F${future}` : `Saved. F${future}` };
}

const styles = StyleSheet.create({
  face: { flexShrink: 1 },
  said: { marginBottom: spacing.ms },
});
