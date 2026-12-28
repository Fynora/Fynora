import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { accountsApi } from '../../api/endpoints';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { Skeleton } from '../../design-system';
import { accountMonths, longMonth, monthsLine, qualifiesForMonths, shortMonth, type MonthChip, type MonthState } from '../../lib/statementMonths';
import type { Account } from '../../types';
import { toLocalDateString } from '../../utils/date';
import { lastFour } from './importText';

const FIRST = 4;
const IN_WORDS: Record<MonthState, string> = { added: 'added', partly: 'partly added', missing: 'not added', next: 'next to add' };
const LOOK: Record<MonthState, string> = { added: '', partly: 'is-partly', missing: 'is-missing', next: 'is-next' };

function Chip({ chip, year }: { chip: MonthChip; year: boolean }) {
  return (
    <li className={`month-chip ${LOOK[chip.state]}`}>
      <span aria-hidden="true" className="inline-flex items-center gap-1">
        {chip.state === 'added' && <Check size={12} strokeWidth={3} className="text-success" />}
        {shortMonth(chip.month)}{year ? ` '${chip.month.slice(2, 4)}` : ''}
      </span>
      <span className="sr-only">{longMonth(chip.month)} {IN_WORDS[chip.state]}</span>
    </li>
  );
}

/** "Your statements": each account filled from statements, and which months it has. */
export function StatementMonths({ accounts, today = toLocalDateString(new Date()) }: { accounts: Account[]; today?: string }) {
  const [all, setAll] = useState(false);
  const mine = accounts.filter(qualifiesForMonths);
  const shown = all ? mine : mine.slice(0, FIRST);
  const answers = useQueries({
    queries: shown.map((a) => ({ queryKey: ['account-coverage', a.id], queryFn: () => accountsApi.coverage(a.id) })),
  });
  if (mine.length === 0) return null;

  return (
    <GlassPanel aria-labelledby="your-statements">
      <h2 id="your-statements" className="font-display text-base font-semibold text-ink">Your statements</h2>
      <ul>
        {shown.map((a, i) => {
          const { data, isLoading } = answers[i];
          const months = data ? accountMonths(data.segments, today) : null;
          const otherYear = months?.chips.some((c) => c.month.slice(0, 4) !== today.slice(0, 4)) ?? false;
          const digits = lastFour(a.accountNumberMasked);
          const line = months ? monthsLine(months, today) : '';
          return (
            <li key={a.id} aria-label={a.name} className="py-4 border-t border-ink/10 first:border-0">
              <div className="flex items-center gap-3">
                <BankLogo bank={a.bank} size={34} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink truncate">{a.name}</p>
                  {digits && <p className="text-[13px] text-muted tabular-nums">••••{digits}</p>}
                </div>
              </div>
              {isLoading && (
                <Skeleton.Region label="Loading months" className="mt-3"><Skeleton.Block className="h-[30px] w-full" /></Skeleton.Region>
              )}
              {months && months.chips.length > 0 && (
                <ul className="month-chips">
                  {months.chips.map((c, n) => <Chip key={c.month} chip={c} year={otherYear && (n === 0 || c.month.endsWith('-01'))} />)}
                </ul>
              )}
              {line && <p className={`mt-2 text-[13px] font-medium ${months!.missing.length > 0 ? 'text-warning' : 'text-ink'}`}>{line}</p>}
            </li>
          );
        })}
      </ul>
      {!all && mine.length > FIRST && (
        <button type="button" className="dash-link min-h-[44px]" onClick={() => setAll(true)}>Show all {mine.length}</button>
      )}
    </GlassPanel>
  );
}
