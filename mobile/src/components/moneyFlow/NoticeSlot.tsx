import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text, View, type HostInstance } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { localDateKey } from '../../lib/dashboardQuickSort';
import { clearSeen, noteSeen, orderNotices, readSeen, updateSeen, type NoticeId, type SeenLog } from '../../lib/noticeQueue';
import { useLeaving } from '../../lib/useLeaving';
import { ChecklistWidget } from '../../onboarding/ChecklistWidget';
import { spacing, typography, useTheme } from '../../theme';
import type { QuickSortQuestion } from '../../types';
import { ActivationQuestionCard } from '../activation/ActivationQuestionCard';
import { DashboardCard } from '../dashboard/DashboardCard';
import { QuickSortPanel } from '../QuickSortPanel';
import { SubscriptionExitCard } from '../SubscriptionExitCard';
import { Leaving, TextLink } from './Section';

export interface LimitedHistory {
  statementCount: number; accountCount: number; historyMonthCount: number; limitedHistoryMonthFloor: number;
}

const ASKED: NoticeId[] = ['exitSurvey', 'gettingStarted', 'quickSort', 'activationQuestion'];
const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The one notice on the dashboard. Every card that could speak here is on the page and says whether it
 * has something to show; only one is visible, and a card keeps its place while another is read.
 */
export function NoticeSlot({ accountEmail, limitedHistory, onOpenFull, onSeeAll, onWriting, onSent }: {
  accountEmail: string | null; limitedHistory: LimitedHistory | null;
  /** Quick sort's ways out: the whole of it, and one payee's payments. */
  onOpenFull: () => void; onSeeAll: (question: QuickSortQuestion) => void;
  /** The exit question's form, which cannot scroll the page itself: keep its end above the keyboard, and come back once it is sent. */
  onWriting: (formEnd: HostInstance) => void; onSent: () => void;
}) {
  const c = useTheme();
  const [has, setHas] = useState<Partial<Record<NoticeId, boolean>>>({});
  const [chosen, setChosen] = useState<NoticeId | null>(null);
  // What is on screen stays there until it is dealt with or the reader asks for the next one (on this visit).
  const [kept, setKept] = useState<NoticeId | null>(null);
  // The order is settled when the page opens: being looked at now never moves a notice under the reader.
  const [seenBefore, setSeenBefore] = useState<SeenLog | null>(null);
  // A tab stays on the page while another is open, so coming back is a new visit: Quick sort asks afresh.
  const [visit, setVisit] = useState(0);
  useFocusEffect(useCallback(() => { setVisit((v) => v + 1); }, []));
  useEffect(() => {
    let here = true;
    void readSeen(accountEmail).then((log) => {
      if (!here) return;
      setSeenBefore(log);
      setKept(null);
    });
    return () => { here = false; };
  }, [accountEmail, visit]);

  const report = useCallback((id: NoticeId, available: boolean) => {
    setHas((now) => (now[id] === available ? now : { ...now, [id]: available }));
  }, []);
  const [askedOn, setAskedOn] = useState(0);
  const reports = useMemo(() => ({
    exitSurvey: (available: boolean) => report('exitSurvey', available),
    gettingStarted: (available: boolean) => report('gettingStarted', available),
    quickSort: (available: boolean) => { report('quickSort', available); setAskedOn(visit); },
    activationQuestion: (available: boolean) => report('activationQuestion', available),
  }), [report, visit]);

  // Nothing is shown until every card has answered, so one notice is never swapped for another.
  const settled = seenBefore !== null && ASKED.every((id) => has[id] !== undefined);
  const available: NoticeId[] = [...ASKED.filter((id) => has[id]), ...(limitedHistory ? ['limitedHistory' as const] : [])];
  const order = settled ? orderNotices(available, seenBefore) : [];
  const shown = [chosen, kept].find((id) => id && order.includes(id)) ?? order[0] ?? null;
  if (shown !== kept) setKept(shown);
  if (settled && chosen && shown !== chosen) setChosen(null);

  useEffect(() => {
    if (shown) void updateSeen(accountEmail, (log) => noteSeen(log, shown, localDateKey(new Date())));
  }, [shown, accountEmail, visit]);
  // A card that had something and no longer does was answered: its count of unanswered days starts again.
  const before = useRef(has);
  useEffect(() => {
    const answered = ASKED.filter((id) => before.current[id] && !has[id]);
    before.current = has;
    if (answered.length > 0) void updateSeen(accountEmail, (log) => answered.reduce(clearSeen, log));
  }, [has, accountEmail]);

  const [closing] = useLeaving(shown ? ['notice'] : [], (x) => x);
  // While Quick sort asks again its place is kept, so the page does not jump on every visit.
  const [height, setHeight] = useState(0);
  const askingAgain = shown === 'quickSort' && askedOn !== visit;

  const slot = (id: NoticeId) => ({ testID: `notice-${id}`, style: shown === id ? undefined : styles.hidden });
  return (
    <View testID="dashboard-notice" style={closing ? undefined : styles.hidden}>
      <Leaving leaving={!!closing?.leaving}>
        <View style={styles.slot}>
          <DashboardCard>
            <View style={askingAgain ? { minHeight: height } : undefined} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
              <View {...slot('exitSurvey')}>
                <SubscriptionExitCard plain onScreen={shown === 'exitSurvey'} onAvailable={reports.exitSurvey} onWriting={onWriting} onSent={onSent} />
              </View>
              <View {...slot('gettingStarted')}><ChecklistWidget plain onAvailable={reports.gettingStarted} /></View>
              <View {...slot('quickSort')}>
                {visit > 0 ? (
                  <QuickSortPanel key={visit} variant="dashboard" accountEmail={accountEmail} plain onAvailable={reports.quickSort}
                    onOpenFull={onOpenFull} onSeeAll={onSeeAll} />
                ) : null}
              </View>
              <View {...slot('activationQuestion')}><ActivationQuestionCard plain onAvailable={reports.activationQuestion} /></View>
              {limitedHistory ? (
                <View {...slot('limitedHistory')}>
                  <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Based on a short history</Text>
                  <Text style={[typography.bodyM, styles.text, { color: c.mutedInk }]}>
                    Based on {some(limitedHistory.statementCount, 'statement')} across {some(limitedHistory.accountCount, 'account')} and{' '}
                    {some(limitedHistory.historyMonthCount, 'month')} of activity. Trends and your financial health score may be unreliable until
                    at least {limitedHistory.limitedHistoryMonthFloor} months are imported.
                  </Text>
                </View>
              ) : null}
            </View>
            {order.length > 1 && shown ? (
              <View style={styles.turn}>
                <Text style={[typography.bodyS, { color: c.mutedInk }]}>{order.indexOf(shown) + 1} of {order.length}</Text>
                <TextLink label="Next" onPress={() => {
                  // The field being written in is about to be hidden, not taken away, so it would keep the keyboard up.
                  Keyboard.dismiss();
                  setChosen(order[(order.indexOf(shown) + 1) % order.length]);
                }} />
              </View>
            ) : null}
          </DashboardCard>
        </View>
      </Leaving>
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  slot: { paddingTop: spacing.md },
  text: { marginTop: spacing.xs },
  turn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing.ms },
});
