import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassAnswer } from '../api/endpoints';
import { Button } from '../components/Button';
import { GlassScreen } from '../components/GlassScreen';
import { PassAnswerSkeleton } from '../components/skeletons/ScreenSkeletons';
import { LoadFailed } from '../components/LoadFailed';
import { trackNavigation } from '../lib/trackNavigation';
import type { AppTabParamList } from '../navigation/types';
import { PassAnswerView } from '../sealed-pass/PassAnswerView';
import { spacing, typography, useTheme } from '../theme';

const WAITING: Record<Exclude<PassAnswer['state'], 'READY'>, { title: string; text: string; button: string }> = {
  SEALED: { title: 'Your question is still sealed', text: 'Save one statement to see the answer. Your pass is kept until then.', button: 'Add a statement' },
  NO_PASS: {
    title: "You don't have a pass yet", text: 'If a friend sent you one, tap their link again, or enter its code in Refer and earn.', button: 'Go to Refer and earn',
  },
  REMOVED: { title: 'This answer is gone', text: 'It came from a statement you have since deleted.', button: 'See your transactions' },
};

/** The answer to the question a friend sent, any time after the first statement (from Refer and earn). */
export function PassAnswerScreen() {
  const c = useTheme();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  // Never from memory: moving a payment to another category changes the answer.
  const { data, isError, refetch } = useQuery({ queryKey: ['pass-answer'], queryFn: () => passApi.answer(), staleTime: 0 });
  if (data?.state === 'READY' && data.answer) return <PassAnswerView data={data} />;
  if (!data) {
    return (
      <GlassScreen style={[styles.page, isError && styles.centred]}>
        {isError ? (
          <LoadFailed variant="screen" message="We couldn't load your answer. Please try again." onRetry={() => void refetch()} />
        ) : <PassAnswerSkeleton />}
      </GlassScreen>
    );
  }
  const state = data.state === 'READY' ? 'REMOVED' : data.state;
  const waiting = WAITING[state];

  function go() {
    if (state === 'SEALED') {
      trackNavigation('import-statement', 'contextual');
      navigation.navigate('Import');
    } else if (state === 'NO_PASS') {
      trackNavigation('referrals', 'contextual');
      navigation.navigate('More', { screen: 'Referrals', initial: false });
    } else {
      trackNavigation('transactions', 'contextual');
      navigation.navigate('Transactions', { everything: Date.now() });
    }
  }

  return (
    <GlassScreen style={styles.page}>
      <View>
        <Text accessibilityRole="header" style={[typography.screenTitle, { color: c.ink }]}>{waiting.title}</Text>
        <Text style={[typography.bodyM, styles.under, { color: c.muted }]}>{waiting.text}</Text>
      </View>
      <Button label={waiting.button} onPress={go} />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: spacing.md, gap: spacing.lg },
  centred: { alignItems: 'center', justifyContent: 'center' },
  under: { marginTop: spacing.xs },
});
