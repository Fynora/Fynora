import type { QueryClient } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type CategoryScope, type PersonRef } from '../api/endpoints';
import { AppAlert } from './appAlert';
import { invalidateFinancialData } from './invalidateFinancialData';
import { relationshipCategory, relationshipLabel, type Relationship } from './relationships';

/**
 * The answer to "this category, for which rows?":
 * - a {@link CategoryScope} the user picked, or SIMILAR when there are no other rows to ask about;
 * - `undefined` when the similar-rows lookup failed: send no scope, and the server keeps its
 *   behaviour from before the choice existed (this row only, remembered for future imports);
 * - `null` when the user cancelled: save nothing.
 */
export type ScopeAnswer = CategoryScope | undefined | null;

/** The category being picked and the payment's direction, for the tag question; the query client
 *  refreshes what the app knows once a tag comes off. */
export interface CategoryChange {
  category: string;
  type: 'INCOME' | 'EXPENSE';
  queryClient: QueryClient;
}

/** What is to be asked before a category change: whether the others change too, or whether the person still is what
 *  the user tagged them as, when that tag would have filed this payment somewhere else. */
export type ScopeQuestion =
  | { kind: 'others'; similar: number; keptByUser: number }
  | { kind: 'tag'; person: PersonRef; tag: Relationship; filesInto: string };
type Drift = Extract<ScopeQuestion, { kind: 'tag' }>;

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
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
    return { kind: 'tag', person, tag, filesInto };
  } catch {
    return null;
  }
}

export const TAG_NOT_SAVED = "We couldn't save that. Please try again.";

/** The tag question in words, with what each answer does. */
export function tagWords({ person, tag, filesInto }: Drift) {
  const label = relationshipLabel(tag);
  return {
    heading: `Is ${person.label} still your ${label}?`,
    yes: `Yes: only this payment changes. Payments to ${person.label} keep filing as ${filesInto}.`,
    no: `No: the ${label} tag comes off, and all of ${person.label}'s payments take this category.`,
  };
}

export async function takeTagOff({ person }: Drift, queryClient: QueryClient): Promise<void> {
  await peopleApi.setRelationship(person.personKey, null);
  // Refreshed now, not only after the change saves: the tag is off even if that fails.
  invalidateFinancialData(queryClient);
}

/**
 * "Is {name} still your {tag}?" (Sid 2026-12-03, "Offer to remove tag"): Yes keeps the tag and
 * changes only this payment, since the tag goes on deciding the rest; No takes the tag off and
 * changes all of them. A tag that cannot be taken off asks again, saying so: nothing is saved
 * until the user answers or cancels.
 */
function askDrift(drift: Drift, change: CategoryChange, failed = false): Promise<ScopeAnswer> {
  const { heading, yes, no } = tagWords(drift);
  const message = `${failed ? `${TAG_NOT_SAVED}\n\n` : ''}${yes}\n\n${no}`;
  return new Promise<ScopeAnswer>((resolve) => {
    AppAlert.alert(heading, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Yes', onPress: () => resolve('ONLY_THIS') },
      {
        text: 'No',
        onPress: () => {
          takeTagOff(drift, change.queryClient).then(() => resolve('SIMILAR'), () => resolve(askDrift(drift, change, true)));
        },
      },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}

/** What there is to ask before this change, or the scope to save with when there is nothing to ask. */
export async function scopeQuestion(id: string, change?: CategoryChange): Promise<ScopeQuestion | { scope: CategoryScope | undefined }> {
  const drift = change ? await driftOf(id, change) : null;
  if (drift) return drift;
  try {
    const { similar, keptByUser } = await transactionsApi.similar(id);
    return similar === 0 ? { scope: 'SIMILAR' } : { kind: 'others', similar, keptByUser };
  } catch {
    return { scope: undefined };
  }
}

/**
 * Asks "All N from this payee, or only this one?" before a category change, and only when there is
 * something to ask: no other row from the same payee in the same direction means no question.
 * Given the change, a payment whose person has a service tag that files it elsewhere is asked
 * whether the tag still holds instead. Mirrors the web app's useCategoryScopePrompt, shown as an
 * AppAlert.
 */
export async function askCategoryScope(id: string, change?: CategoryChange): Promise<ScopeAnswer> {
  const summary = await scopeQuestion(id, change);
  if ('scope' in summary) return summary.scope;
  if (summary.kind === 'tag') return askDrift(summary, change!);
  const kept = summary.keptByUser > 0
    ? ` ${plural(summary.keptByUser, 'transaction', 'transactions')} you categorised yourself will keep ${summary.keptByUser === 1 ? 'its' : 'their'} category.`
    : '';
  const message = `${plural(summary.similar, 'other transaction', 'other transactions')} from the same payee can take this category. `
    + `Choosing all also uses it for their future transactions.${kept}`;
  return new Promise<ScopeAnswer>((resolve) => {
    AppAlert.alert('Change the others from this person or business too?', message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Only this one', onPress: () => resolve('ONLY_THIS') },
      { text: `All ${summary.similar + 1}`, onPress: () => resolve('SIMILAR') },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}
