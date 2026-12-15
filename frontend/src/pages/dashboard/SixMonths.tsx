import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { reportsApi, type ReportTrendPoint } from '../../api/endpoints';
import { Skeleton } from '../../design-system';
import { trendBar, trendLabel } from '../../lib/moneyFlow';
import { monthLabelLong } from '../reportSections/reportFormat';
import { rupees } from './rupees';
import { SectionCard, SectionFailed } from './SectionCard';

const SPANS = [3, 6, 12] as const;
const BAR = { spent: 'is-spent', over: 'is-over', kept: 'is-kept' } as const;

const isIncomplete = (p: ReportTrendPoint) => (p.reach ? p.reach !== 'REACHES_END' && p.reach !== 'UNKNOWN' : !p.complete);
/** "2026-11" to "Nov". */
const shortMonth = (month: string) => monthLabelLong(month).slice(0, 3);
/** An older server sends no result, so there is only what was spent to say. */
const inWords = (p: ReportTrendPoint) => trendLabel(p) || `${rupees(p.expense)} spent`;

/** The months up to the newest, on one rupee scale. Choosing one opens it above. */
export function SixMonths({ newest, month, onPick }: { newest: string; month: string; onPick: (month: string) => void }) {
  const [span, setSpan] = useState<(typeof SPANS)[number]>(6);
  const trend = useQuery({ queryKey: ['report', 'trend', newest, span], queryFn: () => reportsApi.trend(newest, span) });
  const points = trend.data;

  const bars = points?.map(trendBar) ?? [];
  // A month's own income can be longer than its bar only by money it did not keep or spend, so it sets the scale too.
  const longest = Math.max(1, ...(points ?? []).map((p) => Math.round(p.shown?.income ?? p.income)), ...bars.map((b) => b.spent + b.over + b.kept));

  const chooser = (
    <div role="group" aria-label="How many months" className="flex gap-0.5 rounded-lg bg-ink/5 p-0.5 text-xs font-medium">
      {SPANS.map((n) => (
        <button key={n} type="button" aria-label={`${n} months`} aria-pressed={n === span} onClick={() => setSpan(n)}
          className={`min-h-[1.75rem] min-w-[2.25rem] rounded-md ${n === span ? 'bg-primary text-on-primary' : 'text-ink hover:bg-ink/5'}`}>{n}</button>
      ))}
    </div>
  );

  let body;
  if (!points) {
    body = trend.isError
      ? <SectionFailed text="We couldn't load your months." onRetry={() => void trend.refetch()} />
      : (
        <Skeleton.Region label="Loading your months">
          <div className="space-y-5 py-4">{Array.from({ length: span }, (_, i) => <Skeleton.Block key={i} className="h-3.5 w-full" />)}</div>
        </Skeleton.Region>
      );
  } else {
    body = (
      <>
        <div role="group" aria-label="Months" className="pt-1.5">
          {points.map((p, i) => {
            const incomplete = isIncomplete(p);
            return (
              <button
                key={p.month} type="button" aria-pressed={p.month === month} onClick={() => onPick(p.month)}
                aria-label={`${monthLabelLong(p.month)}${incomplete ? ', not complete' : ''}: income ${rupees(p.shown?.income ?? p.income)}, expenses ${rupees(p.shown?.expense ?? p.expense)}, ${inWords(p)}`}
                className={`month-row ${p.month === month ? 'bg-ink/[0.07] font-semibold' : 'hover:bg-ink/[0.04]'}`}
              >
                <span className="text-sm text-ink">{shortMonth(p.month)}{incomplete && '*'}</span>
                <span className="flex gap-0.5">
                  {(['spent', 'over', 'kept'] as const).map((part) => bars[i][part] > 0 && (
                    <i key={part} data-bar={part} className={`month-bar ${BAR[part]}`} style={{ width: `${(bars[i][part] / longest) * 100}%` }} />
                  ))}
                </span>
                <span className="text-right text-xs font-medium tabular-nums text-ink">{inWords(p)}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted">
          <Key part="spent">Spent</Key>
          {bars.some((b) => b.kept > 0) && <Key part="kept">Kept</Key>}
          {bars.some((b) => b.over > 0) && <Key part="over">Over income</Key>}
          {points.some(isIncomplete) && <span>* not complete</span>}
          {points.some((p) => p.result?.endsWith('AT_LEAST')) && <span>+ at least</span>}
        </div>
      </>
    );
  }
  return <SectionCard title="Month by month" aside={chooser}>{body}</SectionCard>;
}

function Key({ part, children }: { part: keyof typeof BAR; children: string }) {
  return <span><i aria-hidden="true" className={`month-bar ${BAR[part]} mr-1.5 !h-2.5 w-2.5`} />{children}</span>;
}
