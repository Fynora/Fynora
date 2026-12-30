import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { FynQuestion } from '../../api/endpoints';
import { useFyn } from '../../components/fyn/useFyn';
import { useElementWidth } from '../../hooks/useElementWidth';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { monthOf, spendingIn } from '../../lib/fyn';
import { ledgerLinkForCategoryId } from '../../lib/ledgerUrlFilters';
import { barTotal, headline, headlineParts, notes, parts, type FlowPart } from '../../lib/moneyFlow';
import { trackNavigation } from '../../lib/trackNavigation';
import type { CategoryMover, MoneyFlow } from '../../types';
import { lastDayOf, monthLabelLong } from '../reportSections/reportFormat';
import { CountUp } from './CountUp';
import { FlowBar } from './FlowBar';
import { barParts, describePart, partName, percent, type BarPart } from './flowLayout';
import { rupees } from './rupees';
import type { LoadStatus } from './useMoneyMonth';

const HOW = [
  'Kept is the income we counted, less what you spent.',
  "Card purchases count on the day you buy. Paying the card bill doesn't count again.",
  "Transfers between your own accounts don't count.",
  "Investments aren't spending, so they sit inside what you kept.",
  "We compare totals for the month. We don't trace whether this month's income paid for an investment.",
  "Left over isn't your bank balance. Some may have paid an earlier card bill or moved to another account.",
  'Money from selling an investment, or from a loan, is not income. A loan EMI counts as spending.',
  'A refund lowers the purchase it belongs to. One we cannot match lowers its own category.',
  "Money from people, cash paid in and credits we can't explain wait until you say what they are.",
  'Amounts are shown in whole rupees and always add up.',
];

interface Props {
  /** Null until the first answer, and when it failed. */
  month: string | null;
  flow: MoneyFlow | null;
  /** Income and expenses from a server that does not send a money flow. */
  plain: { income: number; expense: number } | null;
  status: LoadStatus;
  /** True until the first month shown has been seen: the bar fills and the amounts count up once. */
  firstLoad: boolean;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  /** Called as a category's payments open, so the page can remember where it was. */
  onOpenCategory: (id: string) => void;
  onRetry: () => void;
  /** Payments waiting for a category. */
  toSort: number;
  /** What moved since the month before. Empty or missing: no "Why?". */
  movers?: CategoryMover[];
}

/** The month's answer in one sentence, and the bar that shows where the money went. */
export function MoneyFlowHero(props: Props) {
  const { month, flow, plain, status, onRetry } = props;
  const shell = (children: ReactNode, busy = false) => (
    <section aria-label="Money flow" aria-busy={busy || undefined} className="flow-hero">{children}</section>
  );

  if (status === 'loading') {
    return shell(
      <>
        <p role="status" className="sr-only">Loading {month ? monthLabelLong(month) : 'your money flow'}</p>
        <div aria-hidden="true">
          <i className="flow-wait h-9 w-4/5 max-w-xl" />
          <i className="flow-wait mt-3 h-9 w-1/2 max-w-sm" />
          <i className="flow-wait mt-14 h-[60px] w-full" />
        </div>
      </>, true);
  }
  if (month && flow && headlineParts(flow).length > 0) return shell(<Answer {...props} month={month} flow={flow} />);
  const figures = flow ? { income: flow.shown.income, expense: flow.shown.expense } : plain;
  if (figures) return shell(<Figures income={figures.income} expense={figures.expense} />);
  return shell(
    <div role="alert">
      <p className="font-display text-2xl font-semibold tracking-[-0.02em]">We couldn't load your money flow.</p>{' '}
      <p className="mt-2 text-sm text-[#B5B2A9]">Your saved data isn't affected. Check your connection and try again.</p>
      <button type="button" onClick={onRetry} className="flow-button mt-5">Try again</button>
    </div>);
}

function Figures({ income, expense, waiting = false, children }: { income: number; expense: number; waiting?: boolean; children?: ReactNode }) {
  const figure = (label: string, amount: number, after?: ReactNode) => (
    <div>
      <p className="text-sm text-[#B5B2A9]">{label}</p>
      <p className="whitespace-nowrap font-display text-[1.6rem] font-semibold leading-snug tabular-nums">{rupees(amount)}</p>
      {after}
    </div>
  );
  return (
    <div className="flow-figures">
      {figure(waiting ? 'Income so far' : 'Income', income)}
      {figure('Expenses', expense, children)}
    </div>
  );
}

function Answer({ month, flow, firstLoad, selectedKey, onSelect, onOpenCategory, toSort, movers }: Props & { month: string; flow: MoneyFlow }) {
  const list = !useMediaQuery('(min-width: 760px)');
  const [measure, space] = useElementWidth();
  // The bar is laid out once before its width is known. Only a change of month may be seen to move it.
  const [first] = useState(month);
  const [reshaping, setReshaping] = useState(false);
  if (!reshaping && month !== first) setReshaping(true);
  const [pointed, setPointed] = useState<string | null>(null);
  const [allOpen, setAllOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const ids = useId();
  const root = useRef<HTMLDivElement>(null);

  const drawn = barTotal(flow) === null ? [] : barParts(flow, { ...space, list });
  const active = drawn.find((p) => p.part.key === pointed) ?? drawn.find((p) => p.part.key === selectedKey) ?? null;
  const changes = (movers ?? []).map((m) => ({ name: m.category, by: Math.round(m.currentAmount - m.priorAmount) })).filter((m) => m.by !== 0);
  const categories = flow.categories.filter((c) => c.shown > 0);
  const [from, to] = [`${month}-01`, lastDayOf(month)];

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || selectedKey === null) return;
    // "See payments" goes with the part, so its focus goes back to the part first.
    if ((e.target as HTMLElement).closest('[data-flow-detail]')) {
      root.current?.querySelector<HTMLElement>(`[data-flow-part="${selectedKey}"]`)?.focus();
    }
    setPointed(null);
    onSelect(null);
  }

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="flow-top">
        <div>
          <p data-testid="flow-sentence" aria-hidden="true" className="flow-sentence">
            {headlineParts(flow).map((p, i) =>
              p.amount === undefined ? <span key={i}>{p.text}</span> : <CountUp key={i} value={p.amount} animate={firstLoad} />)}
          </p>
          <p role="status" className="sr-only">{headline(flow)}</p>
        </div>
        <Figures income={flow.shown.income} expense={flow.shown.expense} waiting={flow.shown.uncounted > 0}>
          {changes.length > 0 && (
            <button type="button" aria-label="Why expenses changed" aria-expanded={whyOpen} aria-controls={`${ids}-why`}
              onClick={() => setWhyOpen((o) => !o)} className="flow-link">Why?</button>
          )}
        </Figures>
      </div>
      {changes.length > 0 && (
        <p id={`${ids}-why`} hidden={!whyOpen} className="mt-3 text-sm text-[#D3CEC4]">
          Compared with {monthBefore(month)}: {changes.map((c) => `${c.name} ${rupees(c.by)} ${c.by > 0 ? 'more' : 'less'}`).join(', ')}.
        </p>
      )}

      {drawn.length > 0 && (
        <div ref={measure}>
          <AboveBar flow={flow} drawn={drawn} />
          <FlowBar flow={flow} drawn={drawn} list={list} fill={firstLoad} reshaping={reshaping} activeKey={active?.part.key ?? null}
            selectedKey={selectedKey} onSelect={onSelect} onPoint={setPointed} />
          <div data-testid="flow-detail" data-flow-detail className="flow-detail">
            {active ? <Detail flow={flow} part={active.part} month={month} toSort={toSort} onOpenCategory={onOpenCategory} onOpenAll={() => setAllOpen(true)} />
              : list ? 'Tap a part to see its share.' : 'Point at a part to see its share. Click to keep it.'}
          </div>
        </div>
      )}

      <Notes flow={flow} from={from} to={to} />

      <div className="mt-1.5 flex flex-wrap gap-x-6">
        {categories.length > 0 && (
          <button type="button" aria-expanded={allOpen} aria-controls={`${ids}-all`} onClick={() => setAllOpen((o) => !o)} className="flow-link">
            All categories
          </button>
        )}
        <button type="button" aria-expanded={howOpen} aria-controls={`${ids}-how`} onClick={() => setHowOpen((o) => !o)} className="flow-link">
          How this is worked out
        </button>
        <AskFyn name={monthOf(month)} question={spendingIn(month)} />
      </div>
      <div id={`${ids}-all`}>
        {allOpen && (
          <ul aria-label="All categories" className="mt-2 border-t border-[#45433d] text-sm dark:border-[#414757]">
            {categories.map((c) => {
              const row = (
                <>
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="flex-shrink-0 text-right text-[#B5B2A9] sm:w-28">{percent(c.shown, flow.shown.expense)}</span>
                  <span className="flex-shrink-0 whitespace-nowrap text-right font-semibold tabular-nums sm:w-32">{rupees(c.shown)}</span>
                </>
              );
              const style = 'flex min-h-[2.75rem] items-center gap-3 px-0.5 py-1.5';
              return (
                <li key={c.id ?? 'none'} className="border-b border-white/10">
                  {c.id ? (
                    <Link to={ledgerLinkForCategoryId(c.id, month, to)} className={`${style} rounded hover:bg-white/5`}
                      onClick={() => { trackNavigation('transactions', 'contextual'); onOpenCategory(c.id!); }}>{row}</Link>
                  ) : <div className={style}>{row}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div id={`${ids}-how`}>
        {howOpen && (
          <ul className="mt-2 max-w-[44rem] list-disc space-y-1.5 pl-5 text-sm text-[#D3CEC4]">
            {HOW.map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}

function AskFyn({ name, question }: { name: string; question: FynQuestion }) {
  const fyn = useFyn();
  if (!fyn.on) return null;
  return (
    <button type="button" className="flow-link" onClick={() => { trackNavigation('ask-fyn', 'contextual'); fyn.ask(question); }}>
      Ask Fyn about {name}
    </button>
  );
}

/** What the part being read is worth, and where to go from it. */
function Detail({ flow, part, month, toSort, onOpenCategory, onOpenAll }: {
  flow: MoneyFlow; part: FlowPart; month: string; toSort: number; onOpenCategory: (id: string) => void; onOpenAll: () => void;
}) {
  const { share, after, aside } = describePart(flow, part);
  return (
    <>
      <span>
        <b className="font-semibold text-[#F4F1EC]">{partName(flow, part)} {rupees(part.shown)}</b>
        {[share, after].filter(Boolean).map((t) => `, ${t}`).join('')}.{aside ? ` ${aside}` : ''}
      </span>
      {part.kind === 'category' && part.id && (
        <Link to={ledgerLinkForCategoryId(part.id, month, lastDayOf(month))} className="flow-link"
          onClick={() => { trackNavigation('transactions', 'contextual'); onOpenCategory(part.id!); }}>See payments</Link>
      )}
      {part.kind === 'category' && part.id && <AskFyn name={partName(flow, part)} question={spendingIn(month, partName(flow, part))} />}
      {part.kind === 'category' && !part.id && toSort > 0 && (
        <Link to="/app/transactions?sort=1" onClick={() => trackNavigation('transactions', 'contextual')} className="flow-link">Sort them</Link>
      )}
      {part.kind === 'rest' && <button type="button" onClick={onOpenAll} className="flow-link">See what's in it</button>}
    </>
  );
}

/** The line over the bar: where the income ends, or what was kept. */
export function AboveBar({ flow, drawn }: { flow: MoneyFlow; drawn: BarPart[] }) {
  const total = barTotal(flow)!;
  const at = (amount: number) => ({ '--at': `${(amount / total) * 100}%` }) as CSSProperties;
  const over = parts(flow, 0).find((p) => p.kind === 'over');
  if (over) {
    return (
      <div className="flow-above">
        <p data-testid="income-line" className="flow-to-income" style={at(flow.shown.income)}>Income {rupees(flow.shown.income)}<i /></p>
        <p data-testid="over-line" className="flow-over" style={at(total - over.shown)}>
          {flow.result === 'OVERSPENT_AT_LEAST' && 'At least '}{rupees(over.shown)} over<i />
        </p>
      </div>
    );
  }
  const has = (kind: string) => drawn.some((p) => p.part.kind === kind);
  if (has('invested')) {
    const kept = rupees(flow.shown.kept);
    return (
      <div className="flow-above">
        <p data-testid="kept-line" className="flow-kept" style={at(flow.shown.expense)}>
          {flow.result === 'KEPT_AT_LEAST' ? `At least ${kept} kept` : `Kept ${kept}`}<i />
        </p>
      </div>
    );
  }
  // Too small for a part of its own, so it is said in words.
  const unseen = has('kept') && flow.shown.invested > 0 && flow.shown.invested < flow.shown.kept;
  return <div className="flow-above">{unseen && <p className="flow-kept">Invested {rupees(flow.shown.invested)}</p>}</div>;
}

function Notes({ flow, from, to }: { flow: MoneyFlow; from: string; to: string }) {
  const lines = notes(flow);
  if (lines.length === 0) return null;
  const warns = (kind: string) => kind === 'uncounted' || kind === 'missing';
  return (
    <div className="mt-3.5 space-y-1 border-t border-[#45433d] pt-3 text-sm dark:border-[#414757]">
      {lines.map((n) => (
        <div key={n.kind} className="flex flex-wrap items-baseline gap-x-3.5">
          <p className={warns(n.kind) ? 'font-medium text-[#fbbf24]' : 'text-[#D3CEC4]'}>{n.text}</p>
          {n.action && (
            <Link to={n.kind === 'uncounted' ? `/app/money-review?start=${from}&end=${to}` : '/app/import'} className="flow-link"
              onClick={() => trackNavigation(n.kind === 'uncounted' ? 'money-review' : 'import-statement', 'contextual')}>{n.action}</Link>
          )}
        </div>
      ))}
    </div>
  );
}

/** "2026-11" to "October". */
function monthBefore(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 2, 1).toLocaleDateString('en-IN', { month: 'long' });
}
