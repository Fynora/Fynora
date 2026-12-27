import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { BankLogo } from '../../components/BankLogo';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import {
  countInYear, gapLine, place, shortHistory, spanText, yearsWithStatements, type Bar, type GapBar, type Row,
} from '../../lib/statementTimeline';
import type { AccountStatementGroup } from '../../types';
import { toLocalDateString } from '../../utils/date';
import type { Chosen } from './useStatementPage';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (date: string) => MONTHS[Number(date.slice(5, 7)) - 1];
const percent = (n: number) => `${n * 100}%`;
/** The narrowest the months are ever drawn (`.cover-chart` in index.css). */
const TRACK = 660;

/** What fits inside a bar. A bar too narrow for its words has none; its button name and tooltip have them all. */
function barText(bar: Bar, width: number): string {
  const days = (Date.parse(bar.end) - Date.parse(bar.start)) / 86_400_000 + 1;
  const months = days > 35 ? `${monthOf(bar.start)} to ${monthOf(bar.end)}` : monthOf(bar.end);
  const text = bar.ids.length > 1 ? `${months} ×${bar.ids.length}` : months;
  return width * TRACK > text.length * 7.4 + 8 ? text : '';
}

const yearOf = (date: string) => Number(date.slice(0, 4));

/** Which days each account's statements cover, one year at a time, on the dashboard's dark card. */
export function Timeline({ rows, groups, chosen, checking, onChoose, onChooseGap }: {
  rows: Row[]; groups: AccountStatementGroup[]; chosen: Chosen;
  /** The gaps are still being worked out. */
  checking: boolean;
  onChoose: (id: string) => void; onChooseGap: (gap: GapBar) => void;
}) {
  const small = useMediaQuery('(max-width: 767.98px)');
  const [opened, setOpened] = useState(false);
  const chart = useRef<HTMLDivElement>(null);
  const today = toLocalDateString(new Date());

  const years = yearsWithStatements(rows);
  const first = years[0] ?? yearOf(today);
  const last = years[years.length - 1] ?? yearOf(today);
  const [picked, setPicked] = useState<number | null>(null);
  const year = Math.min(last, Math.max(first, picked ?? last));

  // Opening a statement or gap from another year brings that year into view.
  const chosenId = chosen?.kind === 'statement' ? chosen.statement.id : chosen ? `${chosen.gap.accountId} ${chosen.gap.start}` : null;
  const [shown, setShown] = useState<string | null>(null);
  if (chosenId !== shown) {
    setShown(chosenId);
    const dates = chosen?.kind === 'gap' ? chosen.gap : rows.flatMap((r) => r.bars).find((b) => chosenId !== null && b.ids.includes(chosenId));
    if (dates && (yearOf(dates.start) > year || yearOf(dates.end) < year)) setPicked(yearOf(dates.end));
  }

  const isOpen = !small || opened;
  useLayoutEffect(() => {
    const box = chart.current;
    if (!box) return;
    const bar = box.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!bar) { box.scrollLeft = box.scrollWidth; return; }
    const [frame, mark] = [box.getBoundingClientRect(), bar.getBoundingClientRect()];
    if (mark.left < frame.left || mark.right > frame.right) box.scrollLeft += mark.left - frame.left - (frame.width - mark.width) / 2;
  }, [isOpen, year, chosenId]);

  const short = checking ? null : shortHistory(rows);
  if (short) {
    return (
      <section aria-label="Timeline" className="flow-hero cover">
        <h2 className="cover-title">{short.title}</h2>
        <p className="cover-line">{short.line}</p>
      </section>
    );
  }

  const count = countInYear(groups, rows, year);
  const line = checking ? 'Checking for gaps…' : gapLine(rows, year);
  const monthLines = MONTHS.map((name, i) => ({ name, left: percent(place(`${year}-${String(i + 1).padStart(2, '0')}-01`, `${year}-12-31`, year)!.left) }));
  const now = yearOf(today) === year ? percent(place(today, today, year)!.left) : null;
  const drawn = rows.filter((r) => [...r.bars, ...r.gaps].some((b) => place(b.start, b.end, year)));

  function pressBar(bar: Bar) {
    const at = chosenId === null ? -1 : bar.ids.indexOf(chosenId);
    onChoose(bar.ids[(at + 1) % bar.ids.length]);
  }

  return (
    <section aria-label="Timeline" className="flow-hero cover">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="cover-title">{count === 0 ? 'No statements' : `${count} statement${count === 1 ? '' : 's'}`} in {year}</h2>
          <p className="cover-line">{line}{isOpen && drawn.length > 0 && ' Each bar runs from a statement’s first day to its last.'}</p>
        </div>
        {isOpen && first !== last && (
          <div role="group" aria-label="Year" className="flex items-center gap-1 font-semibold">
            <button type="button" aria-label="Year before" disabled={year <= first} onClick={() => setPicked(year - 1)} className="cover-year"><ChevronLeft size={18} aria-hidden="true" /></button>
            <span aria-live="polite" className="min-w-[3rem] text-center tabular-nums">{year}</span>
            <button type="button" aria-label="Year after" disabled={year >= last} onClick={() => setPicked(year + 1)} className="cover-year"><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        )}
      </div>
      {small && (
        <button type="button" aria-expanded={opened} onClick={() => setOpened(!opened)} className="mt-1 flex min-h-[44px] items-center gap-2 font-medium">
          {opened ? 'Hide' : 'Show'} timeline
          <ChevronDown size={18} aria-hidden="true" className={opened ? 'rotate-180' : ''} />
        </button>
      )}
      {isOpen && drawn.length > 0 && (
        <div ref={chart} className="cover-scroll">
          <div className="cover-chart">
            <div className="cover-row is-axis" aria-hidden="true">
              <span className="cover-name" />
              <div className="cover-track">
                {monthLines.map((m) => <span key={m.name} style={{ left: m.left }}>{m.name}</span>)}
              </div>
            </div>
            {drawn.map((row) => (
              <div key={row.group.accountId} className="cover-row" role="group" aria-label={row.group.accountName}>
                <span className="cover-name"><BankLogo bank={row.group.bank} size={26} /><span className="truncate" title={row.group.accountName}>{row.group.accountName}</span></span>
                <div className="cover-track" style={{ height: `calc(var(--bar-step) * ${row.levels} + 8px)` }}>
                  {monthLines.map((m) => <u key={m.name} style={{ left: m.left }} />)}
                  {now && <i title="Today" style={{ left: now }} />}
                  {row.bars.map((bar) => {
                    const at = place(bar.start, bar.end, year);
                    if (!at) return null;
                    const dates = `${bar.approximate ? 'about ' : ''}${spanText(bar.start, bar.end)}`;
                    const text = barText(bar, at.width);
                    const more = bar.ids.length > 1 ? `, ${bar.ids.length} statements` : '';
                    return (
                      // The words in the bar are in its name too, so saying them presses it.
                      <button
                        key={bar.ids[0]} type="button" onClick={() => pressBar(bar)}
                        aria-pressed={chosen?.kind === 'statement' && bar.ids.includes(chosen.statement.id)}
                        aria-label={`${row.group.accountName}, ${text && `${text}, `}${dates}${more}`}
                        title={more ? `${dates}${more}. Press again for the next one.` : dates}
                        className={`cover-bar${yearOf(bar.start) < year ? ' from-before' : ''}${yearOf(bar.end) > year ? ' goes-on' : ''}`}
                        style={{ left: percent(at.left), width: percent(at.width), top: `calc(var(--bar-step) * ${bar.level} + 7px)` }}
                      >
                        {text}
                      </button>
                    );
                  })}
                  {row.gaps.map((gap) => {
                    const at = place(gap.start, gap.end, year);
                    const text = at && at.width * TRACK > 32 ? 'Gap' : '';
                    return at && (
                      <button
                        key={gap.start} type="button" onClick={() => onChooseGap(gap)}
                        aria-pressed={chosen?.kind === 'gap' && chosen.gap.accountId === gap.accountId && chosen.gap.start === gap.start}
                        aria-label={`${row.group.accountName}, ${text && `${text}, `}${spanText(gap.start, gap.end)}, no statement`}
                        title={`${spanText(gap.start, gap.end)}, no statement`}
                        className="cover-bar is-gap" style={{ left: percent(at.left), width: percent(at.width), top: 7 }}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
