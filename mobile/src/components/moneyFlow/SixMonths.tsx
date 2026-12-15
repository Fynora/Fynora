import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { reportsApi, type ReportTrendPoint } from '../../api/endpoints';
import { monthLabelLong } from '../../lib/format';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { trendBar, trendLabel } from '../../lib/moneyFlow';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { rupees } from './rupees';
import { RowsLoading, SectionFailed } from './Section';

const SPANS = [3, 6, 12] as const;
const PARTS = ['spent', 'over', 'kept'] as const;

const isIncomplete = (p: ReportTrendPoint) => (p.reach ? p.reach !== 'REACHES_END' && p.reach !== 'UNKNOWN' : !p.complete);
/** "2026-11" to "Nov". */
const shortMonth = (month: string) => monthLabelLong(month).slice(0, 3);
/** An older server sends no result, so there is only what was spent to say. */
const inWords = (p: ReportTrendPoint) => trendLabel(p) || `${rupees(p.expense)} spent`;

/** The months up to the newest, on one rupee scale. Choosing one opens it above. */
export function SixMonths({ newest, month, onPick }: { newest: string; month: string; onPick: (month: string) => void }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const [span, setSpan] = useState<(typeof SPANS)[number]>(6);
  const trend = useQuery({ queryKey: ['report', 'trend', newest, span], queryFn: () => reportsApi.trend(newest, span) });
  const points = trend.data;
  const colors = { spent: c.mutedInk, over: c.danger, kept: c.success };

  const bars = points?.map(trendBar) ?? [];
  // A month's own income can be longer than its bar only by money it did not keep or spend, so it sets the scale too.
  const longest = Math.max(1, ...(points ?? []).map((p) => Math.round(p.shown?.income ?? p.income)), ...bars.map((b) => b.spent + b.over + b.kept));

  let body;
  if (!points) {
    // Held back because the phone is offline, it would otherwise load for ever.
    body = trend.isError || trend.fetchStatus === 'paused'
      ? <SectionFailed text="We couldn't load your months." onRetry={() => void trend.refetch()} />
      : <RowsLoading label="Loading your months" count={span} />;
  } else {
    body = (
      <>
        <View testID="months" style={styles.months}>
          {points.map((p, i) => {
            const incomplete = isIncomplete(p);
            const open = p.month === month;
            const drawn = (
              <View style={[styles.bars, largeText && styles.barsUnder]}>
                {PARTS.map((part) => bars[i][part] > 0 ? (
                  <View key={part} testID={`bar-${part}`}
                    style={[styles.bar, { width: `${(bars[i][part] / longest) * 100}%`, backgroundColor: colors[part] }]} />
                ) : null)}
              </View>
            );
            const words = <Text style={[typography.labelS, styles.words, largeText && styles.wordsWide, { color: c.ink }]}>{inWords(p)}</Text>;
            return (
              <Pressable key={p.month} accessibilityRole="button" accessibilityState={{ selected: open }}
                onPress={() => { hapticSelectionIfChanged(month, p.month); onPick(p.month); }}
                accessibilityLabel={`${monthLabelLong(p.month)}${incomplete ? ', not complete' : ''}: income ${rupees(p.shown?.income ?? p.income)}, expenses ${rupees(p.shown?.expense ?? p.expense)}, ${inWords(p)}`}
                style={[styles.month, largeText && styles.monthWrapped, open && { backgroundColor: withAlpha(c.ink, 0.07) }]}>
                <Text style={[open ? typography.labelM : typography.bodyM, styles.name, { color: c.ink }]}>{shortMonth(p.month)}{incomplete ? '*' : ''}</Text>
                {largeText ? <>{words}{drawn}</> : <>{drawn}{words}</>}
              </Pressable>
            );
          })}
        </View>
        <View style={styles.keys}>
          <Key color={colors.spent} label="Spent" />
          {bars.some((b) => b.kept > 0) ? <Key color={colors.kept} label="Kept" /> : null}
          {bars.some((b) => b.over > 0) ? <Key color={colors.over} label="Over income" /> : null}
          {points.some(isIncomplete) ? <Key label="* not complete" /> : null}
          {points.some((p) => p.result?.endsWith('AT_LEAST')) ? <Key label="+ at least" /> : null}
        </View>
      </>
    );
  }
  return (
    <DashboardCard style={styles.card}>
      <DashboardSectionHeader title="Month by month" accessory={
        <View style={[styles.spans, { borderColor: c.border }]}>
          {SPANS.map((n) => (
            <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} months`} accessibilityState={{ selected: n === span }}
              onPress={() => { hapticSelectionIfChanged(span, n); setSpan(n); }} style={styles.span}>
              {/* The pressable is the 44 point target; the pill inside it is the visual. */}
              <View style={[styles.pill, n === span && { backgroundColor: c.primary }]}>
                <Text style={[typography.labelS, { color: n === span ? c.onPrimary : c.mutedInk }]}>{n}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      } />
      {body}
    </DashboardCard>
  );
}

function Key({ color, label }: { color?: string; label: string }) {
  const c = useTheme();
  return (
    <View style={styles.key}>
      {color ? <View style={[styles.dot, { backgroundColor: color }]} /> : null}
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: spacing.md },
  spans: { flexDirection: 'row', borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingHorizontal: 3 },
  span: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  pill: { paddingHorizontal: 12, minHeight: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  months: { marginTop: spacing.sm, marginHorizontal: -spacing.sm },
  month: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: spacing.sm, borderRadius: 10 },
  monthWrapped: { flexWrap: 'wrap', justifyContent: 'space-between', paddingVertical: spacing.sm, rowGap: spacing.xs },
  name: { minWidth: 40 },
  bars: { flex: 1, flexDirection: 'row', gap: 2 },
  barsUnder: { flexBasis: '100%' },
  bar: { height: 14, minWidth: 2, borderRadius: 3, flexShrink: 1 },
  words: { width: '36%', textAlign: 'right' },
  wordsWide: { width: 'auto', flexShrink: 1 },
  keys: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: spacing.xs, marginTop: spacing.sm },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 3 },
});
