import { useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import type { InsightsAnswer, InsightsMoneyBack, InsightsSmallPayments } from '../../api/endpoints';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { monthFrom, monthName } from '../../lib/insightsPage';
import { radius, spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { OutlineButton } from './OutlineButton';
import { PaymentDots, hasDots } from './PaymentDots';
import { cardLines } from './PaymentLines';
import { AI_ANSWER_LABEL, useAiAnswer } from './useAiAnswer';
import type { TrackInsights } from './useInsightsEvents';

/** The shorter sections of Insights. Each draws the server's sentences, and nothing when there are none. */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DashboardCard>
      <DashboardSectionHeader title={title} />
      {children}
    </DashboardCard>
  );
}

function Words({ muted = false, children }: { muted?: boolean; children: ReactNode }) {
  const c = useTheme();
  return <Text style={[typography.bodyM, styles.words, { color: muted ? c.mutedInk : c.ink }]}>{children}</Text>;
}

export function StoodOut({ facts }: { facts: string[] }) {
  if (facts.length === 0) return null;
  return <Section title="What stood out">{facts.map((fact) => <Words key={fact}>{fact}</Words>)}</Section>;
}

export function SmallPayments({ small }: { small: InsightsSmallPayments | null }) {
  const c = useTheme();
  if (!small) return null;
  return (
    <Section title={small.headline}>
      <Words muted>{`${small.detail}${hasDots(small.rows) ? ' One dot is one payment.' : ''}`}</Words>
      <PaymentDots rows={small.rows} tones={cardLines(c)} />
    </Section>
  );
}

export function MoneyBack({ refunds }: { refunds: InsightsMoneyBack[] }) {
  return refunds.map((r, i) => (
    <Section key={`${r.headline}|${i}`} title={r.headline}>
      <Words>{r.dates}</Words>
      <Words muted>{r.effect}</Words>
    </Section>
  ));
}

/** Ready questions with ready answers. The first is open, so the card is never only buttons. A tapped answer may
 *  come back in AI's words, and only then says so. */
export function AskMonth({ month, questions, aiAnswers, track }: {
  month: string; questions: InsightsAnswer[]; aiAnswers: boolean; track: TrackInsights;
}) {
  const c = useTheme();
  const [picked, setPicked] = useState(0);
  // Fewer questions than before, after the figures were read again.
  const at = Math.min(picked, questions.length - 1);
  const ai = useAiAnswer(month, questions[at], aiAnswers);
  if (questions.length === 0) return null;
  function pick(i: number) {
    track('INSIGHTS_QUESTION_TAPPED');
    hapticSelectionIfChanged(at, i);
    setPicked(i);
    ai.ask(questions[i]);
    AccessibilityInfo.announceForAccessibility(questions[i].answer);
  }
  return (
    <Section title={`Ask about ${monthName(month)}`}>
      <View style={styles.pills}>
        {questions.map((q, i) => (
          <Pressable
            key={q.question} accessibilityRole="button" accessibilityState={{ selected: i === at }} onPress={() => pick(i)}
            style={[styles.pill, { borderColor: i === at ? c.ink : c.border, backgroundColor: i === at ? c.ink : 'transparent' }]}
          >
            <Text style={[typography.labelM, { color: i === at ? c.bg : c.ink }]}>{q.question}</Text>
          </Pressable>
        ))}
      </View>
      <Words>{ai.text ?? questions[at].answer}</Words>
      {ai.text ? <Text style={[typography.bodyS, styles.byAi, { color: c.mutedInk }]}>{AI_ANSWER_LABEL}</Text> : null}
    </Section>
  );
}

/** The first month has nothing to compare with yet. */
export function AddAnotherMonth({ month, today, onImport }: { month: string; today: string; onImport: () => void }) {
  const before = monthName(monthFrom(month, -1), month);
  const after = monthFrom(month, 1);
  // Next month has a statement to add only once it has begun.
  const either = after <= today.slice(0, 7) ? `${before} or ${monthName(after, month)}` : before;
  return (
    <Section title="Add another month to compare">
      <Words muted>{`With ${either} added, this page also shows what changed and why.`}</Words>
      <View style={styles.action}><OutlineButton label="Import a statement" onPress={onImport} /></View>
    </Section>
  );
}

const styles = StyleSheet.create({
  words: { marginTop: spacing.sm },
  byAi: { marginTop: spacing.xs },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.ms, marginBottom: spacing.xs },
  pill: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: 1, borderRadius: radius.xxl },
  action: { marginTop: spacing.ms },
});
