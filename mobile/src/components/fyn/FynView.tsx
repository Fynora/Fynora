import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fynApi, type FynFeedback, type FynHome, type FynQuestion } from '../../api/endpoints';
import { toLocalDateString } from '../../lib/format';
import { questionsAt } from '../../lib/fyn';
import { trackNavigation } from '../../lib/trackNavigation';
import { useKeyboardVisible } from '../../lib/useKeyboardVisible';
import type { FynPlace } from '../../navigation/types';
import { useTabBarSpace } from '../../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../../theme';
import { GlassSurface } from '../GlassSurface';
import { OutlineButton } from '../insights/OutlineButton';
import { useInsightsEvents } from '../insights/useInsightsEvents';
import type { VisitMemory } from '../insights/useWorthALook';
import { WorthALook } from '../insights/WorthALook';
import { DashboardCard } from '../dashboard/DashboardCard';
import { SectionFailed, TextLink } from '../moneyFlow/Section';
import { SkeletonCard, SkeletonGroup } from '../skeletons/Skeletons';
import { FynAnswerView, Sentence } from './FynAnswerView';
import { FynBox } from './FynBox';
import { FYN_HOME, type FynChat, type FynTurn } from './useFynChat';

/** Where Fyn's own buttons lead. */
function useWaysOut() {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const to = (destination: string, ...where: [string, object?]) => () => { trackNavigation(destination, 'contextual'); navigation.navigate(...where); };
  // initial: false keeps the More menu under the page, or there would be no way back when that tab was never opened.
  const more = (screen: string): [string, object] => ['More', { screen, initial: false }];
  return { onImport: to('import-statement', 'Import'), onSettings: to('settings', ...more('SettingsData')), onPlans: to('subscription', ...more('Subscription')) };
}

function Questions({ questions, busy, onAsk }: { questions: FynQuestion[]; busy: boolean; onAsk: (q: FynQuestion) => void }) {
  const c = useTheme();
  return (
    <View style={styles.pills}>
      {questions.map((q) => (
        <Pressable key={q.text} onPress={() => onAsk(q)} disabled={busy} accessibilityRole="button" accessibilityState={{ disabled: busy }}
          style={busy && styles.dimmed}>
          <GlassSurface variant="row" style={styles.pill}><Text style={[typography.labelM, { color: c.ink }]}>{q.text}</Text></GlassSurface>
        </Pressable>
      ))}
    </View>
  );
}

/** What is worth checking, how far the statements reach, and questions that have an answer. */
function Start({ home, chat, place, onImport }: { home: FynHome; chat: FynChat; place?: FynPlace; onImport: () => void }) {
  const c = useTheme();
  const [visit] = useState<VisitMemory>(() => new Map());
  const track = useInsightsEvents(visit);
  const questions = questionsAt(place, home.questions);
  if (!home.hasRecords) {
    return (
      <DashboardCard>
        <Sentence>Add a statement to ask me about your spending, budgets and balance.</Sentence>
        <View style={styles.next}><OutlineButton label="Add statement" onPress={onImport} /></View>
      </DashboardCard>
    );
  }
  return (
    <View>
      <WorthALook month={null} track={track} visit={visit} onImport={onImport} brief={{ covered: home.covered }} />
      {questions.length > 0 ? (
        <View style={styles.or}>
          <Text accessibilityRole="header" style={[typography.labelM, styles.orTitle, { color: c.ink }]}>Or ask</Text>
          <Questions questions={questions} busy={chat.waiting} onAsk={chat.ask} />
        </View>
      ) : null}
    </View>
  );
}

function Thumb({ turn, chat, value, label, icon }: {
  turn: FynTurn; chat: FynChat; value: FynFeedback; label: string; icon: 'thumbs-up' | 'thumbs-down';
}) {
  const c = useTheme();
  const selected = turn.feedback === value;
  return (
    <Pressable onPress={() => chat.rate(turn, value)} style={styles.thumb} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }}>
      <Ionicons name={selected ? icon : `${icon}-outline`} size={18} color={selected ? c.primary : c.mutedInk} />
    </Pressable>
  );
}

function Turn({ turn, chat, last, today, onImport, onSettings }: {
  turn: FynTurn; chat: FynChat; last: boolean; today: string; onImport: () => void; onSettings: () => void;
}) {
  const c = useTheme();
  return (
    <>
      {turn.question ? (
        <View style={[styles.question, { backgroundColor: c.primary }]}>
          {turn.attachment ? <Text numberOfLines={1} style={[typography.bodyS, { color: c.onPrimary }]}>{turn.attachment}</Text> : null}
          <Text style={[typography.bodyM, { color: c.onPrimary }]}>{turn.question}</Text>
        </View>
      ) : null}
      {turn.state === 'waiting' ? <Text style={[typography.bodyM, { color: c.mutedInk }]}>{turn.doing}</Text> : null}
      {turn.state === 'failed' ? (
        <View>
          <Text style={[typography.bodyM, { color: c.ink }]}>{turn.error}</Text>
          {turn.again && last ? <TextLink label="Try again" onPress={turn.again} /> : null}
          {turn.aiOff ? <TextLink label="Open Settings" onPress={onSettings} /> : null}
        </View>
      ) : null}
      {turn.state === 'done' ? (
        <View>
          {turn.answer ? <FynAnswerView answer={turn.answer} today={today} onImport={onImport} /> : <Sentence>{turn.reply}</Sentence>}
          {turn.messageId ? (
            <View style={styles.thumbs}>
              <Thumb turn={turn} chat={chat} value="HELPFUL" label="Helpful" icon="thumbs-up" />
              <Thumb turn={turn} chat={chat} value="NOT_HELPFUL" label="Not helpful" icon="thumbs-down" />
            </View>
          ) : null}
          {last && turn.next.length > 0 ? (
            <View style={styles.next}><Questions questions={turn.next} busy={chat.waiting} onAsk={chat.ask} /></View>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function spokenNow(turn: FynTurn | undefined): string {
  if (!turn?.live) return '';
  return turn.state === 'waiting' ? turn.doing : turn.state === 'failed' ? turn.error ?? '' : turn.reply;
}

/** Fyn's opening screen or a chat, with the question box under it. */
export function FynView({ chat, openedFrom }: { chat: FynChat; openedFrom?: FynPlace }) {
  const c = useTheme();
  const homeQ = useQuery({ queryKey: FYN_HOME, queryFn: () => fynApi.home(), refetchOnMount: 'always' });
  const { onImport, onSettings, onPlans } = useWaysOut();
  const tabBar = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardVisible();
  const today = toLocalDateString(new Date());
  const { turns } = chat;
  const last = turns[turns.length - 1];

  const words = spokenNow(last);
  useEffect(() => { if (words) AccessibilityInfo.announceForAccessibility(words); }, [words, last?.key]);

  // A new question goes to the top of what can be seen, and again once its answer has made room for that.
  // "Show all" changes its height too, and must not move the page.
  const list = useRef<ScrollViewInstance>(null);
  const placed = useRef('');
  function place(turn: FynTurn, y: number) {
    const now = `${turn.key}:${turn.state}`;
    if (turn !== last || !turn.live || placed.current === now) return;
    placed.current = now;
    list.current?.scrollTo({ y: Math.max(0, y - spacing.sm), animated: true });
  }

  const home = homeQ.data;
  const loading = <View accessible accessibilityLabel="Loading Fyn"><SkeletonGroup><SkeletonCard /></SkeletonGroup></View>;
  return (
    // "padding" on Android as well: drawing edge to edge there stops the system from making room for the
    // keyboard, and without this it covers the box (measured on an emulator, 2026-09).
    <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView ref={list} testID="fyn-scroll" style={styles.flex} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive">
        {chat.opening === 'loading' ? loading : chat.opening === 'failed' ? (
          <View>
            <Text style={[typography.bodyM, { color: c.ink }]}>We couldn&apos;t open this chat.</Text>
            <TextLink label="New chat" onPress={chat.fresh} />
          </View>
        ) : turns.length > 0 ? turns.map((turn, i) => (
          <View key={turn.key} style={i > 0 && styles.turn} onLayout={(e) => place(turn, e.nativeEvent.layout.y)}>
            <Turn turn={turn} chat={chat} last={i === turns.length - 1} today={today} onImport={onImport} onSettings={onSettings} />
          </View>
        )) : home ? <Start home={home} chat={chat} place={openedFrom} onImport={onImport} />
          : homeQ.isError ? <SectionFailed text="We couldn't load Fyn." onRetry={() => void homeQ.refetch()} /> : loading}
      </ScrollView>
      {/* With the keyboard down the floating tab bar covers the bottom, so the box sits above it; with the
          keyboard up the bar has slid away and the box sits right above the keyboard. */}
      {home?.hasRecords && chat.opening !== 'failed' ? (
        <View testID="fyn-composer" style={[styles.foot, { paddingBottom: keyboardUp ? insets.bottom + spacing.sm : Math.max(tabBar, insets.bottom + spacing.sm) }]}>
          <FynBox typed={home.typed} busy={chat.waiting} onSend={chat.type} onSettings={onSettings} onPlans={onPlans} />
        </View>
      ) : <View style={{ height: tabBar }} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: spacing.ml, paddingTop: spacing.sm, paddingBottom: spacing.lg },
  foot: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  or: { marginTop: spacing.lg },
  orTitle: { marginBottom: spacing.ms },
  pills: { alignItems: 'flex-start', gap: spacing.sm },
  pill: { minHeight: 44, justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 22, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  dimmed: { opacity: 0.5 },
  turn: { marginTop: spacing.lg },
  question: { alignSelf: 'flex-end', maxWidth: '85%', borderRadius: radius.xl, borderBottomRightRadius: 4, paddingHorizontal: spacing.md, paddingVertical: spacing.ms, marginBottom: spacing.ms },
  thumbs: { flexDirection: 'row', marginLeft: -13 },
  thumb: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  next: { marginTop: spacing.sm },
});
