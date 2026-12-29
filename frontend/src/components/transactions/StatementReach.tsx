import { Calendar } from 'lucide-react';
import { datesOf, monthName, type Period } from '../../lib/ledgerAddress';
import type { Account } from '../../types';
import { formatDate } from '../../utils/date';

function short(date: string): string {
  const thisYear = date.startsWith(`${new Date().getFullYear()}-`);
  return formatDate(date, { day: 'numeric', month: 'short', ...(thisYear ? {} : { year: 'numeric' }) });
}

/** How far the statements go, so a quiet week is not taken for one with nothing spent. In a month they do not
 *  reach the end of, it says that instead. */
export function StatementReach({ period, accounts, accountId }: { period: Period; accounts: Account[]; accountId?: string }) {
  let shown = accounts.filter((a) => a.lastStatementPeriodEnd && (!accountId || a.id === accountId));
  const month = period.kind === 'month' ? period.month : period.kind === 'day' ? period.day.slice(0, 7) : null;
  if (month) {
    const end = datesOf({ kind: 'month', month }).dateTo!;
    shown = shown.filter((a) => a.lastStatementPeriodEnd! < end);
  }
  if (!shown.length) return null;
  const reach = shown.map((a) => `${short(a.lastStatementPeriodEnd!)} for ${a.name || a.bank.shortName}`).join(', ');
  return (
    <p className={`mb-3 flex items-start gap-2 text-[13px] ${month ? 'text-warning' : 'text-muted'}`}>
      <Calendar size={15} aria-hidden="true" className="mt-0.5 flex-shrink-0" />
      <span>{month && `${monthName(month).split(' ')[0]} is not complete. `}Statements go up to {reach}.</span>
    </p>
  );
}
