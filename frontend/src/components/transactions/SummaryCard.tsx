import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronLeft, Ellipsis, Info } from 'lucide-react';
import type { CategoryOption, CategoryTotal, TransactionSummary } from '../../api/endpoints';
import { colorHexFor } from '../../lib/categoryIcons';
import { barsDates, monthName, narrows, periodName, up, type LedgerView, type Period } from '../../lib/ledgerAddress';
import { filterNames } from '../../lib/ledgerWords';
import { barsOf, onDark, topCategories, type Bar } from '../../lib/summaryBars';
import { rupees, signedRupees } from '../../pages/dashboard/rupees';
import { formatDate } from '../../utils/date';
import { CategoryTile } from './CategoryTile';

const spoken = (period: string) => (period.length === 7 ? monthName(period) : formatDate(period, { day: 'numeric', month: 'long', year: 'numeric' }));

/** The dark card at the top: what the payments below add up to, when, and in which categories. */
export function SummaryCard({ view, figures, bars: covered, categories, accountName, payeeName, onPeriod, onCategory, onClearFilters, failed, onRetry }: {
  view: LedgerView;
  /** The totals of the payments in the list. Undefined while they load. */
  figures: TransactionSummary | undefined;
  /** The totals the bars are drawn from: the same payments over `barsDates`, so a day keeps its month. */
  bars: TransactionSummary | undefined;
  categories: CategoryOption[];
  accountName?: string;
  payeeName?: string;
  onPeriod: (period: Period) => void;
  /** Undefined takes the category off. */
  onCategory: (id: string | undefined) => void;
  onClearFilters: () => void;
  failed: boolean;
  onRetry: () => void;
}) {
  const [explained, setExplained] = useState(false);
  const explanation = useId();
  const root = useRef<HTMLElement>(null);
  // The bars grow once, when the page opens, and not again for every change of dates.
  const [opened] = useState(view);

  const [out, into] = [view.type !== 'INCOME', view.type !== 'EXPENSE'];
  const { by, ...range } = barsDates(view.period);
  const { bars, more } = useMemo(
    () => (covered ? barsOf(covered, by, range, out ? 'spending' : 'received') : { bars: [], more: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `range` is made from these two strings
    [covered, by, range.dateFrom, range.dateTo, out],
  );
  const category = (id: string | null | undefined) => categories.find((c) => c.id === id);
  const back = up(view.period);
  const filters = filterNames(view, { account: accountName, payee: payeeName, category: category(view.categoryId)?.name });

  // Where focus belongs once the dates have changed: Back after opening a month, and the bar that was
  // opened after going back. It waits for the bars, which load after the dates change.
  const wanted = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!wanted.current) return;
    const at = wanted.current === 'back'
      ? root.current?.querySelector<HTMLElement>('.sum-back')
      : root.current?.querySelector<HTMLElement>(`[data-period="${wanted.current}"]:not(:disabled)`) ?? root.current?.querySelector<HTMLElement>('.sum-bar[tabindex="0"]');
    if (at) {
      wanted.current = null;
      at.focus();
    } else if (covered) wanted.current = null;
  }, [view.period, covered]);

  function open(period: string) {
    if (period.length === 7) {
      wanted.current = 'back';
      onPeriod({ kind: 'month', month: period });
    } else if (view.period.kind === 'day' && view.period.day === period) goBack();
    else {
      wanted.current = period;
      onPeriod({ kind: 'day', day: period });
    }
  }
  function goBack() {
    if (!back) return;
    wanted.current = view.period.kind === 'day' ? view.period.day : view.period.kind === 'month' ? view.period.month : 'none';
    onPeriod(back.to);
  }

  return (
    <section ref={root} aria-label="Totals" aria-busy={!figures && !failed} className={`flow-hero sum ${by === 'month' ? 'is-months' : ''}`}>
      <div className="sum-scope">
        {back && (
          <button type="button" className="sum-back" aria-label={`Back to ${back.label}`} onClick={goBack}>
            <ChevronLeft size={16} aria-hidden="true" />{back.label}
          </button>
        )}
        <p aria-live="polite">{[periodName(view.period), ...filters.map((f) => f.name)].join(', ')}</p>
      </div>
      <div className="sum-help">
        {narrows(view) && <button type="button" onClick={onClearFilters}>Clear filters</button>}
        <button type="button" aria-expanded={explained} aria-controls={explained ? explanation : undefined} onClick={() => setExplained((e) => !e)}>
          <Info size={14} aria-hidden="true" />What is counted?
        </button>
      </div>

      <dl className="sum-figures">
        {out && <Figure name="Spending" className="text-[#f87171]" value={figures && signedRupees(figures.spending)} failed={failed} />}
        {into && <Figure name="Money received" className="text-[#8ED3AE]" value={figures && signedRupees(figures.received)} failed={failed} />}
        <Figure name="Payments" value={figures?.count.toLocaleString('en-IN')} failed={failed} />
      </dl>

      {failed && (
        <p role="alert" className="sum-failed">Couldn&apos;t load the totals. <button type="button" onClick={onRetry} className="flow-link">Try again.</button></p>
      )}
      {!covered && !failed && <span aria-hidden="true" className="flow-wait sum-bars" />}
      {bars.length > 0 && (
        <Bars
          bars={bars} by={by} chosen={view.period.kind === 'day' ? view.period.day : null} out={out} into={into} growing={view === opened} onOpen={open}
          colour={(id) => { const c = category(id); return c && onDark(colorHexFor(c.color)); }}
        />
      )}

      {out && figures && <Where figures={figures} chosen={view.categoryId} category={category} onCategory={onCategory} />}
      {more && <p className="sum-note">Bars show the newest 12 months.</p>}
      {explained && figures && (
        <ul id={explanation} className="sum-counted">
          <Counted figures={figures} out={out} />
          {out && bars.some((b) => b.parts.some((p) => !p.categoryId)) && <li>The grey part of a bar is your other categories.</li>}
          {out && into && bars.some((b) => b.received > 0) && <li>A green dot marks a {by} money came in.</li>}
          {bars.some((b) => b.cut) && <li>A bar with a gap near the top is taller than shown.</li>}
        </ul>
      )}
    </section>
  );
}

function Figure({ name, value, failed, className = '' }: { name: string; value: string | undefined; failed: boolean; className?: string }) {
  let shown: ReactNode = value;
  if (failed) shown = '—';
  else if (value === undefined) shown = <span aria-hidden="true" className="flow-wait my-1.5 h-5 w-20" />;
  return <div><dt>{name}</dt><dd className={className}>{shown}</dd></div>;
}

function Counted({ figures, out }: { figures: TransactionSummary; out: boolean }) {
  const { count, waiting } = figures.notCounted;
  return (
    <>
      {count > 0 && (
        <li>
          {count.toLocaleString('en-IN')} {count === 1 ? 'payment is' : 'payments are'} listed but not counted: transfers between your own accounts,
          investments, duplicates, replaced payments, money lent or paid back, or dates in the future.
        </li>
      )}
      <li>A refund comes off the purchase it was for, in the purchase&apos;s month. It is not money received.</li>
      {out && <li>A shared bill counts only your share.</li>}
      {waiting > 0 && <li>{rupees(waiting)} received is not counted yet.</li>}
      {out && figures.friendBills > 0 && <li>{rupees(figures.friendBills)} is your part of bills friends paid. No payment in the list shows it.</li>}
    </>
  );
}

function Bars({ bars, by, chosen, out, into, growing, onOpen, colour }: {
  bars: Bar[]; by: 'month' | 'day'; chosen: string | null; out: boolean; into: boolean; growing: boolean;
  onOpen: (period: string) => void; colour: (id: string | null) => string | undefined;
}) {
  const [last, setLast] = useState<string | null>(null);
  const full = bars.filter((b) => !b.empty);
  // One Tab stop: the bar moved to last, else the marked day, else the first with something in it.
  const stop = [last, chosen, full[0]?.period].find((p) => full.some((b) => b.period === p));

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const at = full.findIndex((b) => b.period === (e.target as HTMLElement).dataset.period);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: full.length - 1 }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    const next = full[Math.min(Math.max(to, 0), full.length - 1)];
    e.currentTarget.querySelector<HTMLElement>(`[data-period="${next.period}"]`)?.focus();
  }

  return (
    <div
      role="group" aria-label={by === 'month' ? 'Months. Press one to open it' : 'Days. Press one to see only that day'} onKeyDown={onKey}
      className={`sum-bars ${growing ? 'is-growing' : ''}`}
    >
      {bars.map((b, i) => {
        const label = `${spoken(b.period)}, ${[out && `${signedRupees(b.spending)} spent`, into && `${signedRupees(b.received)} received`].filter(Boolean).join(', ')}`;
        return (
          <button
            key={b.period} type="button" data-period={b.period} disabled={b.empty} tabIndex={b.period === stop ? 0 : -1}
            aria-label={label} title={b.empty ? undefined : label} aria-pressed={by === 'day' ? b.period === chosen : undefined}
            onFocus={() => setLast(b.period)} onClick={() => onOpen(b.period)} className="sum-bar"
          >
            {out && into && b.received > 0 && <em />}
            {b.height > 0 && (
              <b className={b.cut ? 'is-cut' : ''} style={{ height: `calc(${b.height} * (100% - 27px))`, animationDelay: `${i * 12}ms` }}>
                {out ? b.parts.map((p) => <i key={p.categoryId ?? ''} style={{ flexGrow: p.share, backgroundColor: colour(p.categoryId) }} />) : <i className="is-in" />}
              </b>
            )}
            <span className={by === 'day' && bars.length > 12 && i % 5 ? 'is-odd' : ''}>{b.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Where({ figures, chosen, category, onCategory }: {
  figures: TransactionSummary; chosen: string | undefined; category: (id: string | null | undefined) => CategoryOption | undefined; onCategory: (id: string | undefined) => void;
}) {
  const [every, setEvery] = useState(false);
  const { top, rest } = topCategories(figures);
  if (!top.length) return null;
  const sum = (some: CategoryTotal[]) => some.reduce((all, c) => all + c.spending, 0);
  const whole = sum([...top, ...rest]);
  const words = (name: string, amount: number) => {
    const share = (amount / whole) * 100;
    return <span><small>{name}</small><b>{rupees(amount)} <em>{share < 1 ? 'under 1%' : `${Math.round(share)}%`}</em></b></span>;
  };
  return (
    <div role="group" aria-label="Where it went. Press a category to see only that" className="sum-where">
      {(every || rest.length === 1 ? [...top, ...rest] : top).map((c) => {
        const own = category(c.categoryId);
        const inside = <><CategoryTile icon={own?.icon ?? 'tag'} color={own?.color ?? 'gray'} size={28} />{words(own?.name ?? (c.categoryId ? 'Category' : 'No category'), c.spending)}</>;
        return c.categoryId
          ? <button key={c.categoryId} type="button" aria-pressed={chosen === c.categoryId} onClick={() => onCategory(chosen === c.categoryId ? undefined : c.categoryId ?? undefined)}>{inside}</button>
          : <div key="none">{inside}</div>;
      })}
      {rest.length > 1 && (
        <button type="button" aria-expanded={every} onClick={() => setEvery((e) => !e)}>
          <span aria-hidden="true" className="sum-others">{every ? <ChevronLeft size={16} /> : <Ellipsis size={16} />}</span>
          {every ? <span><b>Show fewer</b></span> : words(`${rest.length} others`, sum(rest))}
        </button>
      )}
    </div>
  );
}
