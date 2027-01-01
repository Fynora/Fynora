import type { Account } from '../types';
import { formatDate } from './calendar';
import { datesOf, monthName, type Period } from './ledgerView';

/** How far the statements go, so a quiet week is not taken for one with nothing spent. In a month they do not
 *  reach the end of, it says that instead. Null: nothing to say. */
export function statementReach(period: Period, accounts: Account[], accountId?: string, now = new Date()): { text: string; incomplete: boolean } | null {
  const short = (date: string) =>
    formatDate(date, { day: 'numeric', month: 'short', ...(date.startsWith(`${now.getFullYear()}-`) ? {} : { year: 'numeric' }) });
  let shown = accounts.filter((a) => a.lastStatementPeriodEnd && (!accountId || a.id === accountId));
  const month = period.kind === 'month' ? period.month : period.kind === 'day' ? period.day.slice(0, 7) : null;
  if (month) {
    const end = datesOf({ kind: 'month', month }).dateTo!;
    shown = shown.filter((a) => a.lastStatementPeriodEnd! < end);
  }
  if (!shown.length) return null;
  const reach = shown.map((a) => `${short(a.lastStatementPeriodEnd!)} for ${a.name || a.bank.shortName}`).join(', ');
  return { text: `${month ? `${monthName(month).split(' ')[0]} is not complete. ` : ''}Statements go up to ${reach}.`, incomplete: month !== null };
}
