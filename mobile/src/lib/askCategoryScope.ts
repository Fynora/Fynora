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

/** Their person, when a service tag would have filed this payment somewhere else. */
interface Drift {
  person: PersonRef;
  tag: Relationship;
  filesInto: string;
}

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
    return { person, tag, filesInto };
  } catch {
    return null;
  }
}

/**
 * "Is {name} still your {tag}?" (Sid 2026-12-03, "Offer to remove tag"): Yes keeps the tag and
 * changes only this payment, since the tag goes on deciding the rest; No takes the tag off and
 * changes all of them. A tag that cannot be taken off asks again, saying so: nothing is saved
 * until the user answers or cancels.
 */
function askDrift(drift: Drift, change: CategoryChange, failed = false): Promise<ScopeAnswer> {
  const { person, tag, filesInto } = drift;
  const label = relationshipLabel(tag);
  const message = (failed ? "We couldn't save that. Please try again.\n\n" : '')
    + `Yes: only this payment changes. Payments to ${person.label} keep filing as ${filesInto}.\n\n`
    + `No: the ${label} tag comes off, and all of ${person.label}'s payments take this category.`;
  return new Promise<ScopeAnswer>((resolve) => {
    AppAlert.alert(`Is ${person.label} still your ${label}?`, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Yes', onPress: () => resolve('ONLY_THIS') },
      {
        text: 'No',
        onPress: () => {
          peopleApi.setRelationship(person.personKey, null).then(
            () => {
              // Refreshed now, not only after the change saves: the tag is off even if that fails.
              invalidateFinancialData(change.queryClient);
              resolve('SIMILAR');
            },
            () => resolve(askDrift(drift, change, true)),
          );
        },
      },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}

/**
 * Asks "All N from this payee, or only this one?" before a category change, and only when there is
 * something to ask: no other row from the same payee in the same direction means no question.
 * Given the change, a payment whose person has a service tag that files it elsewhere is asked
 * whether the tag still holds instead. Mirrors the web app's useCategoryScopePrompt, shown as an
 * AppAlert.
 */
export async function askCategoryScope(id: string, change?: CategoryChange): Promise<ScopeAnswer> {
  const drift = change ? await driftOf(id, change) : null;
  if (drift && change) return askDrift(drift, change);
  let summary;
  try {
    summary = await transactionsApi.similar(id);
  } catch {
    return undefined;
  }
  if (summary.similar === 0) return 'SIMILAR';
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
