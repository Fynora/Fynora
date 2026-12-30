import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { accountsApi, categoriesApi, dashboardApi } from '../api/endpoints';
import { JourneyWidget } from '../components/JourneyWidget';
import { useAuth } from '../context/AuthContext';
import { Skeleton } from '../design-system';
import { addedSoFar } from '../lib/firstStatement';
import { reachLine } from '../lib/moneyFlow';
import { trackNavigation } from '../lib/trackNavigation';
import { withSep } from '../utils/date';
import { FirstStatement } from './dashboard/FirstStatement';
import { goToSection } from './dashboard/goToSection';
import { MoneyFlowHero } from './dashboard/MoneyFlowHero';
import { MonthPicker } from './dashboard/MonthPicker';
import { MonthTransactions } from './dashboard/MonthTransactions';
import { NeedsYou, NeedsYouButton, useNeedsYou } from './dashboard/NeedsYou';
import { NoticeSlot } from './dashboard/NoticeSlot';
import { SixMonths } from './dashboard/SixMonths';
import { TODAY_ID, TodayPart } from './dashboard/TodayPart';
import { useDashboardPlace } from './dashboard/useDashboardPlace';
import { useFirstStatement } from './dashboard/useFirstStatement';
import { useMoneyMonth } from './dashboard/useMoneyMonth';
import { monthLabelLong } from './reportSections/reportFormat';

const NEEDS_YOU_ID = 'needs-you';
const NEWEST = 'Your newest month with payments';

/** "10:42", with the day when it was not today. */
function clock(at: number): string {
  const then = new Date(at);
  const time = then.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return then.toDateString() === new Date().toDateString() ? time : `${withSep(then.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))}, ${time}`;
}

/** One month's money flow, then where the customer stands today. */
export default function Dashboard() {
  const { email } = useAuth();
  const [ready, setReady] = useState(false);
  const { start, remember } = useDashboardPlace(ready);
  const money = useMoneyMonth(start?.month);
  const { month, reportingMonth, flow, status } = money;
  const isReady = month !== null && status !== 'loading' && money.transactions.status !== 'loading';
  if (isReady && !ready) setReady(true);

  const { data: summary } = useQuery({ queryKey: ['dashboard-summary'], queryFn: () => dashboardApi.summary() });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const { data: categories } = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), retry: false });
  const needsYou = useNeedsYou(summary?.actions);

  const [selectedKey, setSelectedKey] = useState<string | null>(start?.part ?? null);
  function chooseMonth(next: string) {
    setSelectedKey(null);
    money.setMonth(next);
  }

  const isNew = !!summary && reportingMonth === null;
  const first = useFirstStatement(isNew, summary?.statementCount ?? 0);
  // A new customer with nothing to stand on sees no empty "today". One whose accounts did not load is told so.
  const showToday = !isNew || (accounts.data ? accounts.data.length > 0 : accounts.isError);
  const isNewest = month === reportingMonth;
  const reach = (flow && reachLine(flow.reach)) || (isNewest && !summary?.reportingMonthIsCurrent ? NEWEST : '');

  return (
    <div className="dash-page">
      <header className="dash-header">
        <div className="min-w-0">
          {month ? (
            <>
              <h1 className="sr-only">Your money in {monthLabelLong(month)}</h1>
              <MonthPicker months={money.months} month={month} onChange={chooseMonth} />
              <p className="mt-0.5 min-h-[1.25rem] text-sm text-muted">{reach}</p>
            </>
          ) : (
            <>
              <h1 className="font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.025em] text-ink">Your money</h1>
              <p className="mt-0.5 min-h-[1.25rem] text-sm text-muted">{first && addedSoFar(first, summary?.statementCount ?? 0)}</p>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {showToday && <button type="button" onClick={() => goToSection(TODAY_ID)} className="dash-button text-ink">Today's position</button>}
          {showToday && summary && (needsYou.rows !== null || needsYou.count > 0) && <NeedsYouButton count={needsYou.count} sectionId={NEEDS_YOU_ID} />}
          {!isNew && (
            <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className="dash-button text-ink">Import statement</Link>
          )}
        </div>
      </header>

      {status === 'stale' && money.savedAt && (
        <div role="status" className="dash-stale">
          <p>We couldn't refresh. Showing figures from {clock(money.savedAt)}.</p>
          <button type="button" onClick={money.retry} className="dash-link">Try again</button>
        </div>
      )}

      {isNew ? <FirstStatement card={first} /> : (
        <MoneyFlowHero month={month} flow={flow} plain={money.plain} status={status} firstLoad={money.firstLoad}
          selectedKey={selectedKey} onSelect={setSelectedKey} onOpenCategory={(part) => remember({ month, part })} onRetry={money.retry}
          toSort={summary?.categoryReviewTransactionCount ?? 0} movers={money.movers} />
      )}

      <NoticeSlot accountEmail={email} limitedHistory={summary?.limitedHistory && !isNew ? summary : null} />

      {month && reportingMonth ? (
        <div className="dash-columns">
          <div>
            <MonthTransactions month={month} rows={money.transactions.rows} status={money.transactions.status}
              retry={money.transactions.retry} categories={categories ?? []} />
          </div>
          <div><SixMonths newest={reportingMonth} month={month} onPick={chooseMonth} /></div>
        </div>
      ) : status === 'loading' && (
        <div className="dash-columns" aria-hidden="true">
          {[0, 1].map((i) => <div key={i}><Skeleton.Block className="h-[25rem] w-full !rounded-[20px]" /></div>)}
        </div>
      )}

      {showToday && (
        <TodayPart summary={summary ?? null} failed={status === 'failed'} hasTransactions={!isNew} needsYou={summary && (
          <NeedsYou id={NEEDS_YOU_ID} rows={needsYou.rows} count={needsYou.count}
            duplicates={summary.detectedDuplicates} duplicateCount={summary.duplicateTransactionCount} />
        )} />
      )}
      <div className="dash-journey"><JourneyWidget /></div>
    </div>
  );
}
