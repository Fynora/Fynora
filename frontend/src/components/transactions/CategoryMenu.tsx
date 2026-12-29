import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { transactionsApi, type CategoryOption, type SimilarSummary } from '../../api/endpoints';
import { useDialogA11y } from '../../design-system';
import { rowTitle } from '../../lib/rowTitle';
import type { Transaction } from '../../types';
import { CategoryCreateEditPanel } from '../CategoryCreateEditPanel';
import { CategoryDeleteDialog } from '../CategoryDeleteDialog';
import { CategoryList } from '../CategoryList';
import { useCategoryScopePrompt, useTagDrift, type Drift, type ScopeAnswer } from '../CategoryScopePrompt';
import type { Change } from './ChangeNote';

const EDGE = 8;
const GAP = 6;
const TALLEST = 440;
/** Less room than this below its button, and the box opens above it when there is more there. */
const ENOUGH = 320;

/** Where a box goes beside its button, always inside the window. */
export function placeBox(button: { top: number; bottom: number; left: number }, window: { width: number; height: number }) {
  const width = Math.min(340, window.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(button.left, window.width - width - EDGE));
  const below = window.height - button.bottom - GAP - EDGE;
  const above = button.top - GAP - EDGE;
  if (below >= ENOUGH || below >= above) {
    const top = Math.max(EDGE, Math.min(button.bottom + GAP, window.height - EDGE - 120));
    return { left, width, top, maxHeight: Math.min(TALLEST, window.height - top - EDGE) };
  }
  const bottom = Math.max(EDGE, Math.min(window.height - button.top + GAP, window.height - EDGE - 120));
  return { left, width, bottom, maxHeight: Math.min(TALLEST, window.height - bottom - EDGE) };
}

type Panel = { kind: 'create'; name: string } | { kind: 'edit' | 'delete'; category: CategoryOption };

/**
 * The categories, opened from a payment's own category. Picking one asks which payments it is for, in the same
 * box, whenever there is more than this one; nothing is saved before that is answered, or after the box is closed.
 */
export function CategoryMenu({ transaction: t, anchor, confirm, categories, onClose, onSaved }: {
  transaction: Transaction;
  /** The button it opened from. It goes beside it, and focus goes back to it. */
  anchor: HTMLElement;
  /** The category it has is right: straight to which payments that is for. */
  confirm?: boolean;
  categories: CategoryOption[];
  onClose: () => void;
  onSaved: (change: Change) => void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState(confirm ? t.categoryName : '');
  const { ask, question, answer } = useCategoryScopePrompt();
  const title = rowTitle(t);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  function close() {
    open.current = false;
    answer(null);
    onClose();
    anchor.focus({ preventScroll: true });
  }
  const box = useDialogA11y({ onClose: () => (panel ? setPanel(null) : close()), closeDisabled: saving });

  const [place, setPlace] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const put = () => setPlace(placeBox(anchor.getBoundingClientRect(), { width: document.documentElement.clientWidth, height: window.innerHeight }));
    put();
    window.addEventListener('resize', put);
    window.addEventListener('scroll', put, true);
    return () => {
      window.removeEventListener('resize', put);
      window.removeEventListener('scroll', put, true);
    };
  }, [anchor]);

  const latestClose = useRef(close);
  useEffect(() => { latestClose.current = close; });
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const at = e.target as Node;
      // On the button itself its own press would open the box again.
      if (!saving && !box.current?.contains(at) && !anchor.contains(at)) latestClose.current();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [anchor, box, saving]);

  function saved(category: string, applyTo: ScopeAnswer, others: SimilarSummary | null): Change {
    const same = category === t.categoryName;
    if (applyTo === 'ONLY_THIS') return { text: same ? `${category} is confirmed for this payment.` : `Saved. Only this payment is now ${category}.`, undo: t.id };
    if (applyTo === undefined) return { text: `Saved. This payment is now ${category}.` };
    const future = `Future payments ${t.type === 'INCOME' ? 'from' : 'to'} ${title} will be ${category}.`;
    return { text: others?.similar ? `Saved for ${others.similar + 1} payments. ${future}` : `Saved. ${future}` };
  }

  // Kept past the answer, which clears the question, for the words that say how many were changed.
  const asked = useRef<SimilarSummary | null>(null);
  useEffect(() => { if (question) asked.current = 'summary' in question ? question.summary : null; }, [question]);

  async function pick({ name }: Pick<CategoryOption, 'name'>) {
    if (name === t.categoryName && !t.needsCategoryReview) { close(); return; }
    asked.current = null;
    setFailed(null);
    setPicked(name);
    const applyTo = await ask(t.id, { category: name, type: t.type });
    if (applyTo === null || !open.current) return;
    setSaving(true);
    try {
      await transactionsApi.updateCategory(t.id, name, applyTo);
      onSaved(saved(name, applyTo, asked.current));
      if (open.current) close();
    } catch {
      setPicked('');
      setFailed(`Couldn't save. The category is still ${t.categoryName || 'empty'}.`);
    } finally {
      setSaving(false);
    }
  }

  const confirmed = useRef(false);
  useEffect(() => {
    if (!confirm || confirmed.current) return;
    confirmed.current = true;
    void pick({ name: t.categoryName });
  });

  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Category for ${title}`} tabIndex={-1} aria-busy={!!picked && !question} style={place} className="glass-menu tx-menu">
      {failed && <p role="alert" className="px-3 pb-1 pt-3 text-sm text-danger">{failed}</p>}
      {question ? (
        'summary' in question
          ? <WhichPayments category={picked} summary={question.summary} onAnswer={answer} />
          : <StillTheirTag drift={question.drift} onAnswer={answer} />
      ) : picked ? (
        <p className="px-4 py-5 text-sm text-muted">{saving ? 'Saving…' : 'One moment…'}</p>
      ) : panel?.kind === 'delete' ? (
        <CategoryDeleteDialog category={panel.category} onDeleted={() => setPanel(null)} onCancel={() => setPanel(null)} />
      ) : panel ? (
        <CategoryCreateEditPanel
          mode={panel.kind === 'create' ? 'create' : 'edit'}
          {...(panel.kind === 'create' ? { initialName: panel.name } : {
            categoryId: panel.category.id, initialName: panel.category.name, initialIcon: panel.category.icon, initialColor: panel.category.color,
            initialAiCreationReason: panel.category.aiCreationReason,
          })}
          onCancel={() => setPanel(null)}
          onSaved={(category) => {
            setPanel(null);
            if (panel.kind === 'create') void pick(category);
          }}
        />
      ) : (
        <CategoryList
          categories={categories} value={t.categoryName} onSelect={(c) => void pick(c)} onCreate={(name) => setPanel({ kind: 'create', name })}
          onEdit={(category) => setPanel({ kind: 'edit', category })} onDelete={(category) => setPanel({ kind: 'delete', category })}
        />
      )}
    </div>
  );
}

function Asked({ title, children, actions }: { title: string; children: React.ReactNode; actions: React.ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The list it replaces had focus, and is gone.
  useEffect(() => { heading.current?.focus(); }, []);
  return (
    <div className="p-4">
      <h3 ref={heading} tabIndex={-1} className="font-display text-[15px] font-semibold text-ink outline-none">{title}</h3>
      <div className="mt-1.5 space-y-1 text-[13px] text-muted">{children}</div>
      <div className="mt-4 grid gap-2">{actions}</div>
    </div>
  );
}

function WhichPayments({ category, summary, onAnswer }: { category: string; summary: SimilarSummary; onAnswer: (a: ScopeAnswer) => void }) {
  return (
    <Asked
      title={`${category} for which payments?`}
      actions={
        <>
          <button type="button" onClick={() => onAnswer('ONLY_THIS')} className="dash-button min-h-[44px]">Only this one</button>
          <button type="button" onClick={() => onAnswer('SIMILAR')} className="dash-button min-h-[44px]">All {summary.similar + 1}, and future ones</button>
        </>
      }
    >
      <p>{summary.similar === 1 ? '1 other payment' : `${summary.similar} other payments`} with the same person or business can change too.</p>
      {summary.keptByUser > 0 && <p>{summary.keptByUser} you sorted yourself will stay as {summary.keptByUser === 1 ? 'it is' : 'they are'}.</p>}
    </Asked>
  );
}

function StillTheirTag({ drift, onAnswer }: { drift: Drift; onAnswer: (a: ScopeAnswer) => void }) {
  const { title, ifYes, ifNo, busy, failed, notAnyMore } = useTagDrift(drift, onAnswer);
  return (
    <Asked
      title={title}
      actions={
        <>
          <button type="button" disabled={busy} onClick={() => onAnswer('ONLY_THIS')} className="dash-button min-h-[44px]">Yes</button>
          <button type="button" disabled={busy} onClick={() => void notAnyMore()} className="dash-button min-h-[44px]">No</button>
        </>
      }
    >
      <p>{ifYes}</p>
      <p>{ifNo}</p>
      {failed && <p role="alert" className="text-danger">{failed}</p>}
    </Asked>
  );
}
