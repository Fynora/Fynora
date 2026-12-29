import type { QueryClient } from '@tanstack/react-query';
import { ACCOUNT_CHANGED_SINCE, CONFLICT, NOT_FOUND } from '../api/errorCodes';
import { accountsApi } from '../api/endpoints';
import type { Account } from '../types';

/** What the windows that add, edit and correct an account share: reading what was typed, and what a refused save means. */

/** The last four digits of whatever was typed or pasted, a full number included. */
export const onlyLastFour = (typed: string) => typed.replace(/\D/g, '').slice(-4);
/** As an import stores them; empty clears the number. */
export const maskedNumber = (digits: string) => (digits ? `••••${digits}` : '');
export const tidyIfsc = (typed: string) => typed.trim().toUpperCase();

export const NAME_MISSING = 'Enter a name.';
export const LIMIT_UNREADABLE = 'Enter the limit in rupees, like 150000.';
export const digitsProblem = (digits: string) => (digits && digits.length < 4 ? 'Enter all 4 digits, or leave it empty.' : undefined);
/** The server's own check (AccountService.normalizeIfsc). */
export const ifscProblem = (typed: string) => (
  tidyIfsc(typed) && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(tidyIfsc(typed)) ? 'An IFSC has 4 letters, a zero, then 6 letters or numbers.' : undefined);

type Refusal = { response?: { status?: number; data?: { errorCode?: string; message?: string } } } | null | undefined;
export const refusalCode = (e: unknown) => (e as Refusal)?.response?.data?.errorCode;
/** No answer came back, or only one from a server in between, so the change may have been made all the same. */
export const mayHaveGoneThrough = (e: unknown) => {
  const response = (e as Refusal)?.response;
  return response === undefined || (response.status ?? 0) >= 500;
};
export const refusalText = (e: unknown, otherwise: string) => (e as Refusal)?.response?.data?.message ?? otherwise;

export const NOTHING_SAVED = 'This account changed while the window was open, so nothing was saved.';
const GONE = 'This account is no longer here, so nothing was saved.';

/** The accounts as they are on the server now. Without `staleTime` a copy up to 30 seconds old would do. */
export const readAccountsNow = (queryClient: QueryClient) => (
  queryClient.fetchQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), staleTime: 0 }));

/**
 * After a save that failed: the account as it is now when that is why ("changed since you opened it"),
 * else the words to show. Reading it again also brings the page behind the window up to date.
 */
export async function afterFailedSave(queryClient: QueryClient, id: string, e: unknown, otherwise: string): Promise<{ now: Account } | { problem: string }> {
  const code = refusalCode(e);
  if (code !== ACCOUNT_CHANGED_SINCE && code !== CONFLICT && code !== NOT_FOUND) return { problem: refusalText(e, otherwise) };
  try {
    const now = (await readAccountsNow(queryClient)).find((a) => a.id === id);
    return now ? { now } : { problem: GONE };
  } catch {
    return { problem: code === NOT_FOUND ? GONE : `${NOTHING_SAVED} We couldn't read it again. Please try again.` };
  }
}
