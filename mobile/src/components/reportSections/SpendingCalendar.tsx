import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { DailySpend } from '../../api/endpoints';
import { fmtCurrency } from '../../lib/format';
import { shortDate } from '../../lib/reportSections/trend';
import { buildSpendCalendar, type CalendarCell, type SpendLevel } from '../../lib/reportSections/spendCalendar';
import { spacing, typography, useTheme } from '../../theme';
import { DashboardCard } from '../dashboard/DashboardCard';
import { SectionHeading } from '../Card';

/** '#RRGGBB' -> 'rgba(r,g,b,a)'. The theme's colours are hex; the shades are the primary at a strength. */
function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((x) => x + x).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const STRENGTH: Record<SpendLevel, number> = { 0: 0, 1: 0.15, 2: 0.3, 3: 0.65, 4: 1 };
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
/** A day's box is a seventh of the card, so its number stops growing where two digits still fit on a 320 point phone. */
const DAY_NUMBER_MAX_SCALE = 1.4;

/**
 * The month as a calendar, each day shaded by how much was spent that day relative to the month's
 * biggest day, with that day ringed and named. A day with spend opens that day's transactions. The
 * data is the report's own per-day spend (same rows and refund netting as the category list). Drawn
 * only when something was spent. A day with no shade means no spending was recorded that day, and for
 * a month only partly in the data the note says days past the data show nothing.
 */
export function SpendingCalendar({ month, days, complete, onOpenDay }: {
  month: string; days: DailySpend[] | undefined; complete: boolean; onOpenDay: (date: string) => void;
}) {
  const c = useTheme();
  if (!days || days.length === 0) return null;
  const { leadingBlanks, cells, biggest } = buildSpendCalendar(month, days);
  if (!biggest) return null;
  // Whole weeks, Monday first: null is a slot with no day in it, before the 1st or after the last day.
  const slots: (CalendarCell | null)[] = [...Array<null>(leadingBlanks).fill(null), ...cells];
  while (slots.length % 7 !== 0) slots.push(null);
  const weeks = Array.from({ length: slots.length / 7 }, (_, i) => slots.slice(i * 7, i * 7 + 7));
  return (
    <DashboardCard testID="spend-calendar-card">
      <SectionHeading title="Daily spending" />
      <Text testID="calendar-biggest" style={[typography.caption, { color: c.mutedInk }]}>
        Biggest day: {shortDate(biggest.date)}, {fmtCurrency(biggest.amount)}
      </Text>
      <View style={styles.headings} testID="spend-calendar-week" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {WEEK.map((d, i) => <Text key={i} style={[typography.caption, styles.weekDay, { color: c.mutedInk }]}>{d}</Text>)}
      </View>
      <View style={styles.grid} testID="spend-calendar">
        {weeks.map((week, w) => (
          <View key={w} style={styles.week}>
            {week.map((cell, column) => {
              if (!cell) return <View key={column} style={styles.slot} />;
              const strong = cell.level >= 3;
              const ring = cell.date === biggest.date ? { borderWidth: 2, borderColor: c.ink } : null;
              const inner = (
                <View
                  style={[
                    styles.cell,
                    cell.level === 0
                      ? { borderWidth: 1, borderColor: c.border }
                      : { backgroundColor: withAlpha(c.primary, STRENGTH[cell.level]) },
                    ring,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={DAY_NUMBER_MAX_SCALE}
                    style={[typography.caption, { color: cell.level === 0 ? c.mutedInk : strong ? c.onPrimary : c.ink }]}
                  >
                    {cell.day}
                  </Text>
                </View>
              );
              return (
                <View key={column} style={styles.slot}>
                  {cell.amount > 0 ? (
                    <Pressable
                      onPress={() => onOpenDay(cell.date)} accessibilityRole="button"
                      accessibilityLabel={`${shortDate(cell.date)}: ${fmtCurrency(cell.amount)} spent`} accessibilityHint="Opens that day's transactions"
                    >
                      {inner}
                    </Pressable>
                  ) : inner}
                </View>
              );
            })}
          </View>
        ))}
      </View>
      <Text style={[typography.caption, { color: c.mutedInk }]}>
        A stronger shade means more spent that day.
        {complete ? '' : ' Days past your latest data show nothing because they are not in yet.'}
      </Text>
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  headings: { flexDirection: 'row', marginTop: spacing.sm },
  weekDay: { flex: 1, textAlign: 'center' },
  grid: { marginVertical: spacing.xs },
  // Seven equal shares of a row that cannot wrap. Do not go back to one wrapping row of
  // seventh-of-the-width slots: added up, seven such percentages can exceed the row by 0.00003 of a
  // point, which was enough to move Sunday to the next line on 360, 375, 402 and 430 point phones.
  week: { flexDirection: 'row' },
  slot: { flex: 1, padding: 2 },
  cell: { aspectRatio: 1, borderRadius: 6, padding: 4, alignItems: 'flex-start', justifyContent: 'flex-start' },
});
