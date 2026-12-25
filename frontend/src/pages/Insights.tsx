import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { NavigationType, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import {
  accountsApi, aiInsightsApi, insightsApi, onboardingApi, recurringApi, reportsApi, usageApi, type InsightsPage, type RecurringItem,
} from '../api/endpoints';
import { ConfidenceCard, useConfidence } from '../components/insights/ConfidenceCard';
import { HeadlineCard, HeadlineWaiting } from '../components/insights/HeadlineCard';
import { AddAnotherMonth, AskMonth, MoneyBack, SmallPayments, StoodOut } from '../components/insights/MonthSections';
import { StillToGoOut } from '../components/insights/StillToGoOut';
import { useInsightsEvents } from '../components/insights/useInsightsEvents';
import type { VisitMemory } from '../components/insights/useWorthALook';
import { WorthALook } from '../components/insights/WorthALook';
import { MemoryReinforcementToast } from '../components/MemoryReinforcementToast';
import { UploadNewsCard } from '../components/people/UploadNewsCard';
import { WithPeopleCard } from '../components/people/WithPeopleCard';
import { useMemoryReinforcement } from '../hooks/useMemoryReinforcement';
import { comingUp, lookAtKey, paidRegularly } from '../lib/insightsFeed';
import { coveredLine } from '../lib/insightsPage';
import { toLocalDateString } from '../utils/date';
import { MonthPicker } from './dashboard/MonthPicker';

/** How long a visit lasts before it counts as one: opening the page by mistake is not using it. */
const DWELL_MS = 1500;
const MONTH = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/;
const pageKey = (month: string | null) => ['insights', 'page', month] as const;

/** What a visit leaves behind, once it has lasted: the checklist's step, the view count and "opened". */
function useCountedVisit(opened: () => void) {
  const queryClient = useQueryClient();
  const { data: checklist } = useQuery({ queryKey: ['onboarding', 'insights-visit'], queryFn: () => onboardingApi.getChecklist(), retry: false });
  const toDo = checklist?.items.some((i) => i.key === 'VIEW_INSIGHTS' && !i.completed) ?? false;
  useEffect(() => {
    if (!toDo) return;
    const timer = setTimeout(() => {
      // Dashboard's ChecklistWidget reads the same state through the ['onboarding'] cache.
      onboardingApi.completeChecklistItem('VIEW_INSIGHTS')
        .then(() => queryClient.invalidateQueries({ queryKey: ['onboarding'] }))
        .catch(() => {});
    }, DWELL_MS);
    return () => clearTimeout(timer);
  }, [toDo, queryClient]);
  // Billing's "Smart Insights" tile counts these, so every visit does, not only the first.
  useEffect(() => {
    const timer = setTimeout(() => {
      usageApi.recordView('insights').catch(() => {});
      opened();
    }, DWELL_MS);
    return () => clearTimeout(timer);
  }, [opened]);
}

/** The days the figures cover, which open how sure the categories are; and any days with no statement. */
function Covered({ page }: { page: InsightsPage }) {
  const [open, setOpen] = useState(false);
  const cardId = useId();
  const confidence = useConfidence();
  const { state, month, coveredFrom, coveredThrough, missingStatements } = page;
  const line = coveredFrom && coveredThrough ? coveredLine(coveredFrom, coveredThrough) : null;
  if (!line && !missingStatements) return <div className="h-3" />;
  const words = line && (state === 'FIRST' ? `${line} Accounts you have not added are not included.` : line);
  // The score is the newest month's; beside another month it would describe the wrong payments.
  const card = confidence?.month === month ? confidence : null;
  return (
    <>
      <div className="mb-2 text-sm leading-normal text-muted">
        {words && (card ? (
          <button
            type="button" aria-expanded={open} aria-controls={open ? cardId : undefined} onClick={() => setOpen(!open)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded text-left hover:text-ink"
          >
            {words}
            <ChevronDown size={14} aria-hidden="true" className={`flex-none ${open ? 'rotate-180' : ''}`} />
          </button>
        ) : <p className="py-2.5">{words}</p>)}
        {missingStatements && <p className="pb-2 text-ink">{missingStatements}</p>}
      </div>
      {open && card && <ConfidenceCard id={cardId} {...card} />}
    </>
  );
}

/** Whether the browser itself opened this page from a link or a typed address, not by a reload or Back. */
const openedByLink = () =>
  (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type === 'navigate';

/**
 * Insights (docs/superpowers/specs/2026-12-24-insights-redesign-design.md): one month in a sentence with its
 * reason, what is worth a second look, and what is still to go out. The server words and counts everything;
 * each section loads and fails by itself.
 */
export default function Insights() {
  const queryClient = useQueryClient();
  const track = useInsightsEvents();
  const opened = useRef(() => track('INSIGHTS_OPENED')).current;
  useCountedVisit(opened);
  const visit = useRef<VisitMemory>(new Map()).current;

  // The picked month is in the address, so Back from another page returns to it. None is the newest.
  const [params, setParams] = useSearchParams();
  const asked = params.get('month');
  const month = asked && MONTH.test(asked) ? asked : null;
  function pickMonth(next: string) {
    const newest = queryClient.getQueryData<InsightsPage>(pageKey(null))?.month === next;
    setParams((now) => {
      const p = new URLSearchParams(now);
      if (newest) p.delete('month'); else p.set('month', next);
      return p;
    }, { replace: true });
  }

  const pageQ = useQuery({ queryKey: pageKey(month), queryFn: () => insightsApi.page(month ?? undefined), retry: false });
  const recurringQ = useQuery({ queryKey: ['recurring'], queryFn: () => recurringApi.list() });
  const monthsQ = useQuery({ queryKey: ['report-months'], queryFn: () => reportsApi.availableMonths(), retry: false });
  const accountsQ = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), retry: false });
  const page = pageQ.data;
  const shownMonth = page?.month ?? month;

  const today = toLocalDateString(new Date());
  const recurring = useMemo(() => recurringQ.data ?? [], [recurringQ.data]);
  const upcoming = useMemo(() => comingUp(recurring, today), [recurring, today]);
  const regular = useMemo(() => paidRegularly(recurring), [recurring]);
  const latestStatementEnd = useMemo(() => {
    const ends = (accountsQ.data ?? []).map((a) => a.lastStatementPeriodEnd)
      .filter((d): d is string => typeof d === 'string' && d.length > 0).sort();
    return ends[ends.length - 1] ?? null;
  }, [accountsQ.data]);

  // A link from another page to one section (the dashboard's "See upcoming payments") lands on it. The browser
  // does not scroll for a router link. It waits for the cards above, which would otherwise load and push the
  // section away. Not on Back or a reload, where the browser returns to the earlier height.
  const { hash, key } = useLocation();
  const cameBack = useNavigationType() === NavigationType.Pop && !(key === 'default' && openedByLink());
  const sectionShown = useRef(false);
  const lookAtLoading = useQuery({
    queryKey: lookAtKey(month), queryFn: () => aiInsightsApi.lookAt(month ?? undefined), retry: false, enabled: false,
  }).status === 'pending';
  const cardsLoaded = !pageQ.isLoading && !recurringQ.isLoading && !lookAtLoading;
  useEffect(() => {
    if (!cardsLoaded || sectionShown.current) return;
    sectionShown.current = true;
    if (hash && !cameBack) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [cardsLoaded, hash, cameBack]);

  // Optimistic: a rare failed request puts that row back, and only that one: another may have been dismissed since. Dashboard reads the same ['recurring'] cache.
  function dismissRecurring(merchant: string) {
    const list = queryClient.getQueryData<RecurringItem[]>(['recurring']) ?? [];
    const at = list.findIndex((item) => item.merchant === merchant);
    queryClient.setQueryData<RecurringItem[]>(['recurring'], (items) => (items ?? []).filter((item) => item.merchant !== merchant));
    recurringApi.dismiss(merchant)
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['recurring'] });
        // "Worth a look" may be asking what this payment is.
        void queryClient.invalidateQueries({ queryKey: ['ai-insights'] });
      })
      .catch(() => queryClient.setQueryData<RecurringItem[]>(['recurring'], (items) => {
        if (!items || at < 0 || items.some((item) => item.merchant === merchant)) return items;
        return [...items.slice(0, at), list[at], ...items.slice(at)];
      }));
  }

  // Issue #1451: "confirm" has no stored state (RecurringService.confirm): not being dismissed already keeps a
  // payment listed. This only stops the button from asking for the same answer twice.
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const memoryReinforcement = useMemoryReinforcement();
  function confirmRecurring(merchant: string) {
    recurringApi.confirm(merchant).then(() => {
      setConfirmed((prev) => new Set(prev).add(merchant));
      memoryReinforcement.show('Marked as recurring.');
    }).catch(() => {});
  }

  const onImport = () => track('INSIGHTS_IMPORT_TAPPED');

  return (
    <div className="dash-page">
      <header className="flex flex-wrap items-center justify-between gap-x-5">
        <h1 className="font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.025em] text-ink">Insights</h1>
        {shownMonth && <MonthPicker quiet months={monthsQ.data ?? []} month={shownMonth} onChange={pickMonth} />}
      </header>
      {page ? <Covered page={page} /> : <div className="h-3" />}
      {page
        ? <HeadlineCard page={page} onMonth={pickMonth} onImport={onImport} track={track} />
        : <HeadlineWaiting failed={pageQ.isError && !pageQ.isFetching} onRetry={() => void pageQ.refetch()} />}

      <div className="dash-columns">
        <div>
          {page && <StoodOut facts={page.stoodOut} />}
          <WorthALook key={month ?? 'newest'} month={month} track={track} visit={visit} />
          {page && page.state !== 'FIRST' && <SmallPayments small={page.smallPayments} />}
        </div>
        <div>
          <UploadNewsCard />
          {page && <MoneyBack refunds={page.moneyBack} />}
          {page?.month && <AskMonth key={page.month} month={page.month} questions={page.questions} aiAnswers={page.aiAnswers} track={track} />}
          <StillToGoOut
            status={recurringQ.data ? 'ready' : recurringQ.isError ? 'error' : 'loading'}
            upcoming={upcoming} regular={regular} today={today} latestStatementEnd={latestStatementEnd} confirmed={confirmed}
            onConfirm={confirmRecurring} onDismiss={dismissRecurring} onRetry={() => void recurringQ.refetch()}
            startOpen={hash === '#paid-regularly'}
          />
          <WithPeopleCard />
          {page?.state === 'FIRST' && page.month && <AddAnotherMonth month={page.month} today={today} onImport={onImport} />}
        </div>
      </div>

      <MemoryReinforcementToast message={memoryReinforcement.message} />
    </div>
  );
}
