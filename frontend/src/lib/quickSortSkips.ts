import { transactionsApi } from '../api/endpoints';
import type { QuickSortSource } from '../types';

// Every skip taken in this app session, saved or failed. Kept outside any one screen: a question
// skipped on the Dashboard and then "Open Quick sort" at once must not be asked by the next screen
// before the server has the skip.
let pending: Promise<unknown> = Promise.resolve();

/**
 * Saves a skip in the background: a skip never holds up the next question. One that fails to save
 * only means the question comes back in a later batch.
 */
export function saveQuickSortSkip(questionId: string, source?: QuickSortSource): void {
  const saving = transactionsApi.quickSortSkip(questionId, source).catch(() => undefined);
  pending = Promise.all([pending, saving]);
}

/** Settles once every skip taken so far is saved or has failed. Load a batch after it. */
export function quickSortSkipsSaved(): Promise<unknown> {
  return pending;
}
