import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { transactionsApi } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card, EmptyState } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { QuickSortPattern } from '../components/QuickSortPattern';
import { SkeletonCard, SkeletonGroup } from '../components/skeletons/Skeletons';
import { WhoStep } from '../components/WhoStep';
import { toUserMessage } from '../lib/apiError';
import { fmtCurrency } from '../lib/format';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { patternLine } from '../lib/payeePattern';
import { quickSortSkipsSaved, saveWhoSkip } from '../lib/quickSortSkips';
import type { MoreStackParamList } from '../navigation/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { padForTabBar } from '../navigation/useTabBarSpace';
import { spacing, useTheme } from '../theme';
import type { CounterpartyWho, QuickSortQuestion, WhoQuestion } from '../types';

/** The pattern line reads a Quick sort question; a who question carries the same payee fields. */
function asPatternQuestion(w: WhoQuestion): QuickSortQuestion {
  return {
    id: w.anchorTransactionId, anchorTransactionId: w.anchorTransactionId, kind: 'SHOP', payee: w.payee,
    payments: w.payments, total: w.total, latestDate: w.latestDate, largeOneOff: false, currentCategory: null,
    answers: [], samples: w.samples, allPayments: w.allPayments, firstDate: w.firstDate,
    typicalLow: w.typicalLow, typicalHigh: w.typicalHigh, recent: w.recent,
  };
}

/** The question's id. A server from before saved skips sends none (the web app can go live before the
 *  server does): its first payment stands in, so each payee is still asked once. */
const idOf = (w: WhoQuestion) => w.id ?? w.anchorTransactionId;

/**
 * "Tell us who" (who-is-this design, section 8.2) -- the web's WhoIsThisModal as a screen: the
 * month's payees nothing says who they are, one at a time, asking only who. An answer saves at once.
 * Not sure skips the payee, and the skip is saved on the server, so going back and opening the screen
 * again, another device or a later visit does not ask again at once; the list says how many it left
 * out, and "Ask the skipped ones again" brings them back. The title and back button come from the
 * stack's native header (AppTabs), and Done at the end goes back too, so the screen is never a dead end.
 *
 * The server sends one page. Every payee dealt with on this visit is remembered here (`seen`), so a
 * page fetched again -- the next one, or the same one refetched while a skip is still saving -- never
 * asks it twice and never moves past one not yet asked.
 */
export function WhoIsThisScreen({ route, navigation }: {
  route: RouteProp<MoreStackParamList, 'WhoIsThis'>;
  navigation: { goBack: () => void };
}) {
  const c = useTheme();
  // No bottom bar here (openPage.ts), so only the phone's own edge needs room.
  const { bottom } = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { month } = route.params;
  // Which fetch of the list this visit is on: the next page, or the list after "Ask the skipped ones
  // again". Moved on only by the customer's own taps, so a list the server keeps sending cannot loop.
  const [round, setRound] = useState(0);
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [skippedIds, setSkippedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whoQ = useQuery({
    queryKey: ['quick-sort-who', month, round],
    // After every skip taken so far is saved, or the list would ask them again.
    queryFn: async () => {
      await quickSortSkipsSaved();
      return transactionsApi.quickSortWho(month);
    },
    // Never shown from an earlier visit: a payee skipped since would be asked again.
    gcTime: 0,
  });
  const batch = whoQ.data;
  // An answer's invalidateFinancialData refetches the list, which then no longer has the answered
  // payee: the next one is found by what this visit has dealt with, never by a place in the list.
  const current = batch?.questions.find((q) => !seen.has(idOf(q)));

  // "3 of 12": the ones dealt with on this visit, and the list's count of the rest.
  const doneHere = batch ? batch.questions.filter((q) => seen.has(idOf(q))).length : 0;
  const ofAll = seen.size - doneHere + (batch?.total ?? 0);
  // The list counts the skips the server has; one skipped here it does not have yet is still in it.
  const skipped = (batch?.skipped ?? 0) + (batch ? batch.questions.filter((q) => skippedIds.has(idOf(q))).length : 0);

  // Every payee sent is dealt with, yet the list has more: the server still lists ones dealt with here
  // (their skip was not saved), so the rest did not fit the page. Not the end of the month's list.
  const stuck = !!batch && !current && batch.total > batch.questions.length;

  function markDone(id: string) {
    const next = new Set(seen).add(id);
    setSeen(next);
    // The page was the first of several: fetch the next, which leaves out the ones answered or skipped.
    if (batch && !batch.questions.some((q) => !next.has(idOf(q))) && batch.total > batch.questions.length) {
      setRound((r) => r + 1);
    }
  }

  async function pick(who: CounterpartyWho | null) {
    if (!current) return;
    setError(null);
    if (who) {
      setSaving(true);
      try {
        await transactionsApi.setCounterparty(current.anchorTransactionId, who);
        hapticSuccess();
        invalidateFinancialData(queryClient);
      } catch (e) {
        hapticError();
        setError(toUserMessage(e, "We couldn't save that. Please try again."));
        return;
      } finally {
        setSaving(false);
      }
    } else {
      if (current.id) saveWhoSkip(current.id);
      setSkippedIds((s) => new Set(s).add(idOf(current)));
    }
    markDone(idOf(current));
  }

  /** Fetches the list again, saving this visit's skips again first: the ones that failed are saved now,
   *  and the server changes nothing for one it already has. */
  function tryAgain() {
    for (const id of skippedIds) {
      if (id.startsWith('who:')) saveWhoSkip(id);
    }
    setRound((r) => r + 1);
  }

  async function askSkippedAgain() {
    setSaving(true);
    setError(null);
    try {
      await quickSortSkipsSaved();
      await transactionsApi.quickSortWhoAskSkippedAgain();
      // The answered ones are gone from the list on the server; the skipped ones come back.
      setSeen(new Set());
      setSkippedIds(new Set());
      setRound((r) => r + 1);
    } catch (e) {
      setError(toUserMessage(e, "We couldn't bring the skipped payees back. Please try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <GlassScreen style={styles.glassRoot}>
      <ScrollView
        contentContainerStyle={padForTabBar([styles.content, { paddingTop: spacing.md, paddingBottom: spacing.lg }], bottom)}
        scrollIndicatorInsets={{ bottom }}>
        {whoQ.isPending ? <SkeletonGroup><SkeletonCard lines={4} /></SkeletonGroup> : null}
        {(whoQ.isError && !batch) || stuck ? (
          <EmptyState
            message={toUserMessage(whoQ.error, seen.size > 0 ? "We couldn't load the next payees." : "We couldn't load the payees.")}
            actionLabel="Try again" onAction={tryAgain} />
        ) : null}
        {current ? (
          <Card>
            <Text style={[styles.small, { color: c.mutedInk }]}>{seen.size + 1} of {ofAll}</Text>
            <Text style={[styles.payee, { color: c.ink }]}>{current.payee}</Text>
            {patternLine(asPatternQuestion(current))
              ? <QuickSortPattern key={current.anchorTransactionId} question={asPatternQuestion(current)} showWaiting={false} />
              : (
                <Text style={[styles.small, { color: c.mutedInk }]}>
                  {current.payments} {current.payments === 1 ? 'payment' : 'payments'} · {fmtCurrency(current.total)}
                </Text>
              )}
            <WhoStep value={undefined} onPick={(w) => void pick(w)} disabled={saving} />
          </Card>
        ) : batch && !stuck ? (
          <View style={styles.done}>
            <Text style={[styles.body, { color: c.ink }]}>That's everyone for this month.</Text>
            {skipped > 0 ? (
              <>
                <Text style={[styles.body, { color: c.mutedInk }]}>
                  You skipped {skipped} {skipped === 1 ? "payee. It's" : "payees. They're"} still not known.
                </Text>
                <Button label="Ask the skipped ones again" variant="secondary" disabled={saving}
                  onPress={() => void askSkippedAgain()} />
              </>
            ) : null}
            <Button label="Done" variant="secondary" onPress={() => navigation.goBack()} />
          </View>
        ) : null}
        {error ? <Text style={[styles.small, { color: c.dangerInk }]}>{error}</Text> : null}
      </ScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  content: { paddingHorizontal: spacing.md, gap: spacing.sm },
  payee: { fontSize: 17, fontWeight: '600', marginTop: 4 },
  body: { fontSize: 14 },
  done: { gap: spacing.md },
  small: { fontSize: 12 },
});
