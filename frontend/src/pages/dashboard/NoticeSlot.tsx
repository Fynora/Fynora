import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivationQuestionCard } from '../../components/activation/ActivationQuestionCard';
import { QuickSortCard } from '../../components/QuickSortCard';
import { SubscriptionExitCard } from '../../components/SubscriptionExitCard';
import { GlassPanel } from '../../components/GlassPanel';
import { useLeaving } from '../../hooks/useLeaving';
import { localDateKey } from '../../lib/dashboardQuickSort';
import { clearSeen, noteSeen, orderNotices, readSeen, writeSeen, type NoticeId } from '../../lib/noticeQueue';
import { ChecklistWidget } from '../../onboarding/ChecklistWidget';

export interface LimitedHistory {
  statementCount: number; accountCount: number; historyMonthCount: number; limitedHistoryMonthFloor: number;
}

const ASKED: NoticeId[] = ['exitSurvey', 'gettingStarted', 'quickSort', 'activationQuestion'];
const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The one notice on the dashboard. Every card that could speak here is on the page and says whether it
 * has something to show; only one is visible, and a card keeps its place while another is read.
 */
export function NoticeSlot({ accountEmail, limitedHistory }: { accountEmail: string | null; limitedHistory: LimitedHistory | null }) {
  const [has, setHas] = useState<Partial<Record<NoticeId, boolean>>>({});
  const [chosen, setChosen] = useState<NoticeId | null>(null);
  // What is on screen stays there until it is dealt with or the reader asks for the next one.
  const [kept, setKept] = useState<NoticeId | null>(null);
  // The order is settled when the page opens: being looked at now never moves a notice under the reader.
  const [seenBefore] = useState(() => readSeen(accountEmail));

  const report = useCallback((id: NoticeId, available: boolean) => {
    setHas((now) => (now[id] === available ? now : { ...now, [id]: available }));
  }, []);
  const reports = useMemo(() => ({
    exitSurvey: (available: boolean) => report('exitSurvey', available),
    gettingStarted: (available: boolean) => report('gettingStarted', available),
    quickSort: (available: boolean) => report('quickSort', available),
    activationQuestion: (available: boolean) => report('activationQuestion', available),
  }), [report]);

  // Nothing is shown until every card has answered, so one notice is never swapped for another.
  const settled = ASKED.every((id) => has[id] !== undefined);
  const available: NoticeId[] = [...ASKED.filter((id) => has[id]), ...(limitedHistory ? ['limitedHistory' as const] : [])];
  const order = settled ? orderNotices(available, seenBefore) : [];
  const shown = [chosen, kept].find((id) => id && order.includes(id)) ?? order[0] ?? null;
  if (shown !== kept) setKept(shown);
  if (settled && chosen && shown !== chosen) setChosen(null);

  useEffect(() => {
    if (shown) writeSeen(accountEmail, noteSeen(readSeen(accountEmail), shown, localDateKey(new Date())));
  }, [shown, accountEmail]);
  // A card that had something and no longer does was answered: its count of unanswered days starts again.
  const before = useRef(has);
  useEffect(() => {
    const answered = ASKED.filter((id) => before.current[id] && !has[id]);
    before.current = has;
    if (answered.length) writeSeen(accountEmail, answered.reduce(clearSeen, readSeen(accountEmail)));
  }, [has, accountEmail]);

  // An answered notice empties itself, so the panel closes from the height it last had.
  const [closing] = useLeaving(shown ? ['notice'] : [], (x) => x);
  const panel = useRef<HTMLElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    if (shown) height.current = panel.current?.offsetHeight ?? 0;
    else panel.current?.style.setProperty('--from', `${height.current}px`);
  });

  const slot = (id: NoticeId) => ({ 'data-notice': id, hidden: shown !== id, className: 'notice-body' });
  return (
    <GlassPanel ref={panel} aria-label="Notice" hidden={!closing} inert={!shown} className={`notice-slot ${closing?.leaving ? 'is-closing' : ''}`}>
      <div {...slot('exitSurvey')}><SubscriptionExitCard onScreen={shown === 'exitSurvey'} onAvailable={reports.exitSurvey} /></div>
      <div {...slot('gettingStarted')}><ChecklistWidget startCollapsed onAvailable={reports.gettingStarted} /></div>
      <div {...slot('quickSort')}><QuickSortCard variant="dashboard" accountEmail={accountEmail} onAvailable={reports.quickSort} /></div>
      <div {...slot('activationQuestion')}><ActivationQuestionCard onAvailable={reports.activationQuestion} /></div>
      {limitedHistory && (
        <div {...slot('limitedHistory')}>
          <h2 className="text-sm font-semibold text-ink">Based on a short history</h2>
          <p className="mt-1 max-w-[42rem] text-sm text-muted">
            Based on {some(limitedHistory.statementCount, 'statement')} across {some(limitedHistory.accountCount, 'account')} and{' '}
            {some(limitedHistory.historyMonthCount, 'month')} of activity. Trends and your financial health score may be unreliable until at
            least {limitedHistory.limitedHistoryMonthFloor} months are imported.
          </p>
        </div>
      )}
      {order.length > 1 && shown && (
        <p className="notice-turn">
          <span className="text-xs text-muted">{order.indexOf(shown) + 1} of {order.length}</span>
          <button type="button" className="dash-link" onClick={() => setChosen(order[(order.indexOf(shown) + 1) % order.length])}>Next</button>
        </p>
      )}
    </GlassPanel>
  );
}
