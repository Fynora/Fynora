import { useState, type FormEvent } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { datesOf, monthName, periodName, periodOf, type Period } from '../../lib/ledgerAddress';
import { Popover } from './Popover';

function monthBeside(month: string, by: 1 | -1): string {
  const [y, m] = month.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1 + by, 1));
  return at.toISOString().slice(0, 7);
}

/** Which dates the page shows: all of them, a month, or any two. In a month, arrows go to the one beside it. */
export function PeriodPicker({ period, months, onPeriod }: {
  period: Period;
  /** Every month with payments, newest first. Empty until they are known. */
  months: string[];
  onPeriod: (period: Period) => void;
}) {
  const month = period.kind === 'month' ? period.month : null;
  const [newest, oldest] = [months[0], months[months.length - 1]];
  const arrow = (by: 1 | -1) => {
    if (!month) return null;
    const [name, Icon] = by === 1 ? ['Later month', ChevronRight] as const : ['Earlier month', ChevronLeft] as const;
    const stops = !newest || (by === 1 ? month >= newest : month <= oldest);
    return (
      <button type="button" aria-label={name} disabled={stops} onClick={() => onPeriod({ kind: 'month', month: monthBeside(month, by) })} className="tx-icon">
        <Icon size={18} aria-hidden="true" />
      </button>
    );
  };

  return (
    <div className="flex items-center gap-1">
      {arrow(-1)}
      <Popover
        name="Dates" label={`Dates: ${periodName(period)}`} side="right" className="font-semibold"
        trigger={<><Calendar size={16} aria-hidden="true" />{periodName(period)}<ChevronDown size={16} aria-hidden="true" /></>}
      >
        {(close) => {
          const choose = (next: Period) => { close(); onPeriod(next); };
          const option = (name: string, to: Period, chosen: boolean) => (
            <button key={name} type="button" aria-pressed={chosen} onClick={() => choose(to)} className="tx-option">
              {name}{chosen && <Check size={16} aria-hidden="true" className="ml-auto" />}
            </button>
          );
          return (
            <>
              {option('All dates', { kind: 'all' }, period.kind === 'all')}
              {months.map((m) => option(monthName(m), { kind: 'month', month: m }, m === month))}
              <ChosenDates period={period} onChoose={choose} />
            </>
          );
        }}
      </Popover>
      {arrow(1)}
    </div>
  );
}

function ChosenDates({ period, onChoose }: { period: Period; onChoose: (period: Period) => void }) {
  const shown = datesOf(period);
  const [from, setFrom] = useState(shown.dateFrom ?? '');
  const [to, setTo] = useState(shown.dateTo ?? '');
  const [backwards, setBackwards] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (from && to && to < from) setBackwards(true);
    else onChoose(periodOf(from || undefined, to || undefined));
  }
  const field = (name: string, value: string, set: (value: string) => void) => (
    <label className="min-w-0 flex-1 text-[13px] text-muted">
      {name}
      <input type="date" value={value} max="9999-12-31" onChange={(e) => { set(e.target.value); setBackwards(false); }} className="tx-field mt-1" />
    </label>
  );
  return (
    <form onSubmit={submit} className="mt-1 border-t border-ink/10 px-2.5 pb-2 pt-3">
      <h3 className="mb-2 text-[13px] font-semibold text-ink">Choose dates</h3>
      <div className="flex gap-2">{field('From', from, setFrom)}{field('To', to, setTo)}</div>
      {backwards && <p role="alert" className="mt-2 text-[13px] text-danger">The end date is before the start date.</p>}
      <button type="submit" className="dash-button mt-3 w-full">Show these dates</button>
    </form>
  );
}
