import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { inflowApi, type PeopleSuggestion } from '../../api/endpoints';
import { Skeleton } from '../../design-system';
import { useDelayedLoading } from '../../hooks/useDelayedLoading';
import { signed } from '../../lib/insightsPage';
import { monthLong, rowLabel, type FindingRow, type LookAtRow } from '../../lib/insightsFeed';
import { dayMonth, rupees } from '../../lib/people';
import { trackNavigation } from '../../lib/trackNavigation';
import { GlassPanel } from '../GlassPanel';
import { SectionCard, SectionFailed } from '../../pages/dashboard/SectionCard';
import { toLocalDateString } from '../../utils/date';
import { useAskForMoney } from '../people/AskForMoney';
import { BillPickerModal } from '../people/BillPickerModal';
import { PeopleQuestion } from '../people/PeopleQuestion';
import { SplitBillModal } from '../people/SplitBillModal';
import { RecurringQuestion } from '../RecurringQuestion';
import { useWorthALook, type VisitMemory } from './useWorthALook';
import type { TrackInsights } from './useInsightsEvents';

/** How many rows show before "Show all". Rows kept for later come after and are always shown. */
export const FIRST_ROWS = 5;
/** How many Ask Fyn shows before it sends the person to Insights for the rest. */
const BRIEF_ROWS = 3;

function cardPhrase(row: Extract<LookAtRow, { kind: 'card-statement' }>): string {
  if (!row.cardName) return 'a credit card';
  // The account's own name, often just its bank's ("Sample Bank"): say "card" unless it already does.
  const name = /\bcard\b/i.test(row.cardName) ? row.cardName : `${row.cardName} card`;
  return row.cardLast4 ? `your ${name} ending ${row.cardLast4}` : `your ${name}`;
}

const DONE_WORDS = { 'equal-payments': 'Both are right', 'bank-charge': 'Got it', 'price-change': 'Got it' } as const;

/** "See payments", or the charge or charges a bank took. */
function seeWords(row: FindingRow): string {
  if (row.finding !== 'bank-charge') return 'See payments';
  return row.payments.length === 1 ? 'See charge' : 'See charges';
}

function Finding({ row, buttons, track }: { row: FindingRow; buttons: (done: string) => ReactNode; track: TrackInsights }) {
  const [shown, setShown] = useState(false);
  const proofId = useId();
  const label = rowLabel(row);
  return (
    <>
      <h3 className="text-base font-semibold leading-snug text-ink">{row.title}</h3>
      <p className="mt-1 text-[15px] leading-normal text-muted">{row.detail}{row.accountName && ` ${row.accountName}.`}</p>
      {shown && (
        <ul id={proofId} className="mt-2.5 rounded-[10px] bg-ink/[0.06] px-3.5 py-1.5">
          {row.payments.map((p, i) => (
            <li key={`${p.id}|${i}`} className="flex items-baseline gap-3 py-1.5 text-sm text-ink">
              <span className="w-12 flex-none">{dayMonth(p.date)}</span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name}</span>
              <span className={`flex-none font-medium tabular-nums ${p.amount < 0 ? 'text-success' : 'text-danger'}`}>
                {p.amount < 0 ? signed(-p.amount) : rupees(p.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {buttons(DONE_WORDS[row.finding])}
        {row.payments.length > 0 && (
          <button
            type="button" className="look-text" aria-expanded={shown} aria-controls={shown ? proofId : undefined}
            aria-label={`${shown ? 'Hide' : seeWords(row)}: ${label}`}
            onClick={() => { if (!shown) track('INSIGHTS_PAYMENTS_OPENED'); setShown(!shown); }}
          >
            {shown ? 'Hide' : seeWords(row)}
          </button>
        )}
      </div>
    </>
  );
}

/**
 * "Worth a look": findings to check and questions to answer, in the server's order. The section is not drawn
 * with nothing to say. A tap that takes a button away moves the keyboard to what replaced it.
 */
export function WorthALook({ month, track, visit, brief }: {
  /** The picked month (YYYY-MM), or null for the newest. */
  month: string | null; track: TrackInsights;
  /** What was marked done on this visit, kept by the page while the month changes. */
  visit?: VisitMemory;
  /** Ask Fyn's opening screen: the first few rows under a heading that counts them all, and a link to Insights
   *  for the rest. `covered` says how far the statements reach. */
  brief?: { covered: string | null; onLeave: () => void };
}) {
  const navigate = useNavigate();
  const { status, rows, error, retry, done, undo, answered, later, reopen } = useWorthALook(month, track, visit);
  const showSkeleton = useDelayedLoading(status === 'loading');
  const [all, setAll] = useState(false);
  const first = brief ? BRIEF_ROWS : FIRST_ROWS;
  /** Rows kept for later here. In Ask Fyn those kept earlier stay in Insights. */
  const [keptHere, setKeptHere] = useState<Set<string>>(new Set());
  function keepForLater(row: LookAtRow) {
    setKeptHere((now) => new Set(now).add(row.key));
    later(row);
  }

  // The built-in Paid back kind, which "Always do this for <person>" remembers the sender with.
  const kindsQ = useQuery({ queryKey: ['inflow-kinds'], queryFn: () => inflowApi.kinds(), retry: false });
  const paidBackKindId = (kindsQ.data ?? []).find((k) => k.builtIn === 'PAID_BACK')?.id ?? null;
  const [picking, setPicking] = useState<PeopleSuggestion | null>(null);
  // People Part 7c: a bill a repeated split could not split, opened to split by hand.
  const [splitting, setSplitting] = useState<PeopleSuggestion | null>(null);
  const { ask, prompt } = useAskForMoney();
  const today = toLocalDateString(new Date());

  const list = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    focusNext.current = null;
    const row = [...(list.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.row === key) as HTMLElement | undefined;
    (row?.querySelector<HTMLElement>('[data-first]') ?? row)?.focus();
  }, [rows, all]);
  const act = useCallback((row: LookAtRow, what: (row: LookAtRow) => void) => {
    focusNext.current = row.key;
    what(row);
  }, []);

  function openDay(day: string) {
    trackNavigation('transactions', 'contextual');
    brief?.onLeave();
    void navigate(`/app/transactions?from=${day}&to=${day}`);
  }

  function buttons(row: LookAtRow, doneWords: string | null) {
    const label = rowLabel(row);
    return (
      <>
        {doneWords && (
          <button type="button" className="dash-button text-ink" aria-label={`${doneWords}: ${label}`} onClick={() => act(row, done)}>{doneWords}</button>
        )}
        <button type="button" className="look-text" aria-label={`Check later: ${label}`} onClick={() => act(row, keepForLater)}>Check later</button>
      </>
    );
  }

  function body(row: LookAtRow): ReactNode {
    switch (row.kind) {
      case 'finding':
        return <Finding row={row} track={track} buttons={(words) => buttons(row, words)} />;
      case 'card-statement':
        return (
          <>
            <h3 className="text-base font-semibold leading-snug text-ink">{`A card statement is missing for ${monthLong(row.month)}.`}</h3>
            <p className="mt-1 text-[15px] leading-normal text-muted">
              {`You paid ${rupees(row.total)} toward ${cardPhrase(row)}. Upload its statement to see what you spent it on.`}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Link
                to="/app/import" className="dash-button text-ink"
                onClick={() => { track('INSIGHTS_IMPORT_TAPPED'); trackNavigation('import-statement', 'contextual'); brief?.onLeave(); }}
              >
                Upload statement
              </Link>
              {buttons(row, 'Got it')}
            </div>
          </>
        );
      case 'people':
        return (
          <>
            <PeopleQuestion
              item={row.item} today={today} paidBackKindId={paidBackKindId}
              onAck={() => answered(row)} onGotIt={() => act(row, done)} onPickBill={setPicking}
              onAsk={(s) => ask({ label: s.label, owed: s.owed ?? s.amount })}
              // "Paid for something": that day's transactions, to give this one a category. By date alone:
              // the person's name is the server's label, not words the payment's text is known to have.
              onOpenPayment={(s) => { if (s.date) openDay(s.date); }}
              onSplit={setSplitting}
            />
            <div className="pl-11">{buttons(row, null)}</div>
          </>
        );
      case 'new-recurring':
        return (
          <>
            <h3 className="text-base font-semibold leading-snug text-ink">{`New repeating payment: ${row.item.merchant}`}</h3>
            <RecurringQuestion
              merchant={row.item.merchant} state="NEEDS_ANSWER" answer={null} amount={row.item.averageAmount} label={row.item.label}
            />
            <div>{buttons(row, null)}</div>
          </>
        );
      case 'amount-changed':
        return (
          <>
            <h3 className="text-base font-semibold leading-snug text-ink">{`Amount changed: ${row.merchant}`}</h3>
            <RecurringQuestion merchant={row.merchant} state="AMOUNT_CHANGED" answer={row.category || null} amount={row.latestAmount} />
            <div className="mt-1 flex flex-wrap gap-2">{buttons(row, 'Got it')}</div>
          </>
        );
    }
  }

  const left = rows.filter((r) => r.state === 'open').length;
  const saved = rows.filter((r) => r.state === 'saved').length;
  if (!brief && status === 'ready' && rows.length === 0 && !prompt && !picking && !splitting) return null;

  // Only rows still to look at are held back; a done or saved line is short, and hiding it would lose its Undo.
  let open = 0;
  const visible = rows.filter((r) =>
    r.state === 'open' ? ++open <= first || all : r.state === 'done' || !brief || keptHere.has(r.row.key));
  function showAll() {
    focusNext.current = rows.filter((r) => r.state === 'open')[FIRST_ROWS].row.key;
    setAll(true);
  }
  const heading = status !== 'ready' ? '' : [left > 0 ? `${left} left` : saved > 0 ? '' : 'All done', saved > 0 ? `${saved} saved for later` : '']
    .filter(Boolean).join(', ');

  const content = (
    <>
      {status === 'loading' ? (
        <Skeleton.Region label="Loading what is worth a look">
          {showSkeleton && <div className="space-y-2 py-4">{[0, 1, 2].map((i) => <Skeleton.Block key={i} className="h-14 w-full" />)}</div>}
        </Skeleton.Region>
      ) : status === 'error' ? (
        <SectionFailed text="We couldn't load what is worth a look." onRetry={retry} />
      ) : (
        <>
          <div ref={list} className="-mt-px">
            {visible.map(({ row, state }) => (
              <div key={row.key} data-row={row.key} tabIndex={-1} className="look-row">
                {state === 'open' ? body(row) : (
                  <div className="flex items-center gap-3 text-sm">
                    <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${state === 'done' ? 'text-muted' : 'text-ink'}`}>
                      {`${state === 'done' ? 'Done' : 'Saved for later'}: ${rowLabel(row)}`}
                    </span>
                    <button
                      type="button" data-first className="look-text" aria-label={`${state === 'done' ? 'Undo' : 'Open'}: ${rowLabel(row)}`}
                      onClick={() => act(row, state === 'done' ? undo : reopen)}
                    >
                      {state === 'done' ? 'Undo' : 'Open'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {brief && left > first && (
            <Link to="/app/insights#look-at" className="look-text inline-flex min-h-[44px] items-center"
              onClick={() => { trackNavigation('insights', 'contextual'); brief.onLeave(); }}>{`See all ${left} in Insights`}</Link>
          )}
          {!brief && left > FIRST_ROWS && !all && (
            <button type="button" className="look-text tap" onClick={showAll}>{`Show all ${left}`}</button>
          )}
        </>
      )}
      {error && <p role="alert" className="pb-2 text-sm text-danger">{error}</p>}
      {prompt}
      {picking && picking.txnId && (
        <BillPickerModal
          mode="bill"
          credit={{ txnId: picking.txnId, label: picking.label, amount: picking.amount, date: picking.date ?? today }}
          options={picking.bills}
          onClose={() => setPicking(null)}
        />
      )}
      {splitting && splitting.txnId && (
        <SplitBillModal
          transaction={{ id: splitting.txnId, amount: splitting.amount, date: splitting.date ?? today,
            description: splitting.label, merchant: splitting.label }}
          onClose={() => setSplitting(null)}
          // "Link it" works from the payment itself: that day's transactions.
          onLinkIt={() => { setSplitting(null); openDay(splitting.date ?? today); }}
        />
      )}
    </>
  );

  if (brief) {
    const nothing = status === 'ready' && visible.length === 0 && !error;
    return (
      <div>
        <h2 className="fyn-heading">
          {status !== 'ready' ? 'Things to check' : left > 0 ? `${left} ${left === 1 ? 'thing' : 'things'} to check` : 'All checked'}
        </h2>
        {brief.covered && <p className="mt-1 text-sm leading-normal text-muted">{brief.covered}</p>}
        {nothing ? content : <GlassPanel className="fyn-checks mt-3 !py-1">{content}</GlassPanel>}
      </div>
    );
  }
  return (
    <SectionCard
      id="look-at" title="Worth a look"
      aside={<span role="status" className="text-sm text-muted">{heading}</span>}
    >
      {content}
    </SectionCard>
  );
}
