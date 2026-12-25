import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { passApi } from '../api/endpoints';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { PassAnswerSkeleton } from '../components/skeletons/ScreenSkeletons';
import { trackNavigation } from '../lib/trackNavigation';
import type { AppTabParamList } from '../navigation/types';
import { spacing, typography, useTheme } from '../theme';
import { PassAnswerView } from './PassAnswerView';
import { questionText } from './passCopy';

/** On the import screen: the question still waiting, or, before a first statement, where to type a code.
 *  Nothing for everyone else, and nothing if it cannot be loaded: importing never depends on it. */
export function PassForImport() {
  const c = useTheme();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const { data } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  if (!data) return null;
  const got = data.received;
  if (got && !got.used) {
    return (
      <Card style={styles.card}>
        <Text style={[typography.bodyS, { color: c.muted }]}>
          {`Your question ${got.senderFirstName ? `from ${got.senderFirstName} ` : ''}is still sealed`}
        </Text>
        <Text style={[typography.cardTitle, { color: c.ink }]}>{questionText(got.question)}</Text>
        <Text style={[typography.bodyS, { color: c.muted }]}>
          {`Save one statement to see the answer. Your ${got.friendDays} days of Plus start then. If a person needs to check your statement, which can take up to 48 hours, your pass is kept.`}
        </Text>
      </Card>
    );
  }
  if (!data.enabled || got || data.blockedReason !== 'STATEMENT') return null;
  return (
    <Button label="Have a pass from a friend?" variant="link" onPress={() => {
      trackNavigation('referrals', 'contextual');
      navigation.navigate('More', { screen: 'Referrals', initial: false });
    }} />
  );
}

/**
 * After a statement is saved: the answer first, when it came from this statement (`saved`, the ids just
 * made), with the usual result a tap away. Everything that is not a ready answer, a failure included,
 * shows the usual result, and a slow one never hides it.
 *
 * Not decided by whether the pass is used: saving is what uses it.
 */
export function AnswerFirst({ saved, children }: { saved: string[]; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const passes = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const came = !!passes.data?.received;
  const answer = useQuery({ queryKey: ['pass-answer', ...saved], queryFn: () => passApi.answer(), enabled: came, gcTime: 0 });
  const [details, setDetails] = useState(false);
  const ready = answer.data?.state === 'READY' && answer.data.answer !== null
    && answer.data.statementImportIds.some((id) => saved.includes(id));

  useEffect(() => {
    // The pass is used now, and Plus has started.
    if (!ready) return;
    void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
    void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
    void queryClient.invalidateQueries({ queryKey: ['my-subscription'] });
  }, [ready, queryClient]);

  if (details) return <>{children}</>;
  const showDetails = <Button label="See import details" variant="secondary" onPress={() => setDetails(true)} />;
  if (passes.isPending || (came && answer.isPending)) {
    return (
      <GlassScreen style={[styles.waiting, { paddingTop: insets.top + spacing.md }]}>
        <PassAnswerSkeleton />
        {showDetails}
      </GlassScreen>
    );
  }
  return ready ? <PassAnswerView data={answer.data!} details={showDetails} /> : <>{children}</>;
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs, marginBottom: spacing.md },
  waiting: { flex: 1, padding: spacing.md, gap: spacing.md },
});
