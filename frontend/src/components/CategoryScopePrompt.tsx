import { useContext, useRef, useState, type ReactNode } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type CategoryScope, type PersonRef, type SimilarSummary } from '../api/endpoints';
import { useDialogA11y } from '../design-system';
import { relationshipCategory, relationshipLabel, type Relationship } from '../lib/relationships';
import { serverMessage } from '../lib/people';

/**
 * The answer to "this category, for which rows?":
 * - a {@link CategoryScope} the user picked, or SIMILAR when there are no other rows to ask about;
 * - `undefined` when the similar-rows lookup failed: send no scope, and the server keeps its
 *   behaviour from before the choice existed (this row only, remembered for future imports);
 * - `null` when the user closed the question: save nothing.
 */
export type ScopeAnswer = CategoryScope | undefined | null;

/** The category being picked and the payment's direction, for the tag question. */
export interface CategoryChange {
  category: string;
  type: 'INCOME' | 'EXPENSE';
}

/** Their person, when a service tag would have filed this payment somewhere else. */
export interface Drift {
  person: PersonRef;
  tag: Relationship;
}

/** What is being asked: which payments, or whether the person is still what their tag says. */
export type ScopeQuestion = { summary: SimilarSummary } | { drift: Drift };

interface Pending {
  summary?: SimilarSummary;
  drift?: Drift;
  resolve: (answer: ScopeAnswer) => void;
}

/**
 * The person's service tag, when it files this payment into a category other than the one picked
 * (relationships spec §5.4/§5.6). Money in is never the tag's, and a tag that files nothing has
 * nothing to drift from. Any lookup that fails means no tag question: the usual one is asked.
 */
async function driftOf(id: string, change: CategoryChange): Promise<Drift | null> {
  if (change.type !== 'EXPENSE') return null;
  try {
    const person = await peopleApi.personOf(id);
    const tag = (await peopleApi.person(person.personKey)).relationship ?? null;
    const filesInto = tag ? relationshipCategory(tag) : null;
    if (!tag || !filesInto) return null;
    if (filesInto.toLowerCase() === change.category.trim().toLowerCase()) return null;
    return { person, tag };
  } catch {
    return null;
  }
}

/**
 * Asks "All N from this payee, or only this one?" before a category change, and only when there is
 * something to ask: no other row from the same payee in the same direction means no question.
 *
 * Given the change, a payment whose person has a service tag that files it elsewhere is asked
 * "Is {name} still your {tag}?" instead (Sid 2026-12-03, "Offer to remove tag"): Yes keeps the tag
 * and changes only this payment, since the tag goes on deciding the rest; No takes the tag off and
 * changes all of them.
 *
 * Usage: `const { ask, prompt } = useCategoryScopePrompt();` render `prompt`, then
 * `const scope = await ask(id, change); if (scope === null) return;` before saving. A caller that draws
 * the question itself (the row's category menu) leaves `prompt` out and uses `question` and `answer`.
 */
export function useCategoryScopePrompt(): {
  ask: (id: string, change?: CategoryChange) => Promise<ScopeAnswer>;
  prompt: ReactNode;
  question: ScopeQuestion | null;
  answer: (value: ScopeAnswer) => void;
} {
  const [pending, setPending] = useState<Pending | null>(null);
  // One question at a time: a second ask() while one is open answers the first as closed.
  const pendingRef = useRef<Pending | null>(null);

  function open(next: Omit<Pending, 'resolve'>): Promise<ScopeAnswer> {
    pendingRef.current?.resolve(null);
    return new Promise<ScopeAnswer>((resolve) => {
      const pending = { ...next, resolve };
      pendingRef.current = pending;
      setPending(pending);
    });
  }

  async function ask(id: string, change?: CategoryChange): Promise<ScopeAnswer> {
    const drift = change ? await driftOf(id, change) : null;
    if (drift) return open({ drift });
    let summary: SimilarSummary;
    try {
      summary = await transactionsApi.similar(id);
    } catch {
      return undefined;
    }
    if (summary.similar === 0) return 'SIMILAR';
    return open({ summary });
  }

  function answer(value: ScopeAnswer) {
    pendingRef.current?.resolve(value);
    pendingRef.current = null;
    setPending(null);
  }

  const prompt = pending?.drift ? <TagDriftDialog drift={pending.drift} onAnswer={answer} />
    : pending?.summary ? <CategoryScopeDialog summary={pending.summary} onAnswer={answer} /> : null;
  const question = pending?.drift ? { drift: pending.drift } : pending?.summary ? { summary: pending.summary } : null;
  return { ask, prompt, question, answer };
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function CategoryScopeDialog({ summary, onAnswer }: {
  summary: SimilarSummary;
  onAnswer: (answer: ScopeAnswer) => void;
}) {
  const panelRef = useDialogA11y({ onClose: () => onAnswer(null) });
  const all = summary.similar + 1;
  return (
    // z-50: it opens on top of the Ledger's edit dialog (z-40) as well as on a page.
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => onAnswer(null)}
      data-testid="category-scope-dialog">
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="category-scope-title" tabIndex={-1}
        className="bg-card rounded-xl2 shadow-card p-6 w-[420px] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
        <h2 id="category-scope-title" className="font-semibold text-ink text-sm mb-2">
          Change the others from this person or business too?
        </h2>
        <p className="text-xs text-muted mb-1">
          {plural(summary.similar, 'other transaction', 'other transactions')} from the same person or business can take this category.
          Choosing all also uses it for their future transactions.
        </p>
        {summary.keptByUser > 0 && (
          <p className="text-xs text-muted mb-1">
            {plural(summary.keptByUser, 'transaction', 'transactions')} you categorised yourself will keep {summary.keptByUser === 1 ? 'its' : 'their'} category.
          </p>
        )}
        <div className="flex justify-end gap-2 pt-4">
          <button type="button" onClick={() => onAnswer('ONLY_THIS')}
            className="border border-border rounded-lg px-4 py-2 text-xs font-medium text-ink hover:bg-black/5">
            Only this one
          </button>
          <button type="button" onClick={() => onAnswer('SIMILAR')}
            className="bg-primary text-on-primary hover:bg-primary-dark px-4 py-2 rounded-lg text-xs font-semibold">
            All {all}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The words and answers of "Is Sample Cook still your Cook?". No takes the tag off first; if that fails the
 *  question stays, saying so. */
export function useTagDrift(drift: Drift, onAnswer: (answer: ScopeAnswer) => void) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Read without requiring a provider: the app always has one; a bare render (tests) has none.
  const queryClient = useContext(QueryClientContext);
  const { label: name, personKey } = drift.person;
  const tag = relationshipLabel(drift.tag);

  async function notAnyMore() {
    setBusy(true);
    setFailed(null);
    try {
      await peopleApi.setRelationship(personKey, null);
      // Their page and the People lists stop showing the tag (cached for 30 s otherwise).
      void queryClient?.invalidateQueries({ queryKey: ['people'] });
      onAnswer('SIMILAR');
    } catch (err) {
      setFailed(serverMessage(err, "We couldn't save that. Please try again."));
      setBusy(false);
    }
  }

  return {
    title: `Is ${name} still your ${tag}?`,
    ifYes: `Yes: only this payment changes. Payments to ${name} keep filing as ${relationshipCategory(drift.tag)}.`,
    ifNo: `No: the ${tag} tag comes off, and all of ${name}'s payments take this category.`,
    busy, failed, notAnyMore,
  };
}

function TagDriftDialog({ drift, onAnswer }: { drift: Drift; onAnswer: (answer: ScopeAnswer) => void }) {
  const panelRef = useDialogA11y({ onClose: () => onAnswer(null) });
  const { title, ifYes, ifNo, busy, failed, notAnyMore } = useTagDrift(drift, onAnswer);
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => onAnswer(null)}
      data-testid="tag-drift-dialog">
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="tag-drift-title" tabIndex={-1}
        className="bg-card rounded-xl2 shadow-card p-6 w-[420px] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
        <h2 id="tag-drift-title" className="font-semibold text-ink text-sm mb-2">{title}</h2>
        <p className="text-xs text-muted mb-1">{ifYes}</p>
        <p className="text-xs text-muted mb-1">{ifNo}</p>
        {failed && <p role="alert" className="text-xs text-danger mt-2">{failed}</p>}
        <div className="flex justify-end gap-2 pt-4">
          <button type="button" disabled={busy} onClick={() => void notAnyMore()}
            className="border border-border rounded-lg px-4 py-2 text-xs font-medium text-ink hover:bg-black/5 disabled:opacity-50">
            No
          </button>
          <button type="button" disabled={busy} onClick={() => onAnswer('ONLY_THIS')}
            className="bg-primary text-on-primary hover:bg-primary-dark px-4 py-2 rounded-lg text-xs font-semibold disabled:opacity-50">
            Yes
          </button>
        </div>
      </div>
    </div>
  );
}
