import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DateField } from '../../components/DateField';
import { FaceBody, Said, SheetButton } from '../../components/sheet/SheetParts';
import { formatDate } from '../../lib/calendar';
import { latestTransactionDay } from '../../lib/format';
import { datesOf, monthName, periodOf, type Period } from '../../lib/ledgerView';
import { spacing, typography, useTheme } from '../../theme';
import { Chip } from './FilterChips';

/** Which dates the screen shows: all of them, a month that has payments, or any two. */
export function DatesFace({ period, months, onPeriod }: {
  period: Period;
  /** Newest first. Empty until they are known. */
  months: string[];
  onPeriod: (period: Period) => void;
}) {
  const c = useTheme();
  const shown = datesOf(period);
  const [from, setFrom] = useState(shown.dateFrom ?? null);
  const [to, setTo] = useState(shown.dateTo ?? null);
  const [backwards, setBackwards] = useState(false);
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];
  const latest = latestTransactionDay();
  const field = (label: string, value: string | null, set: (value: string | null) => void) => (
    <DateField label={label} value={value} maximumDate={latest} onChange={(next) => { set(next); setBackwards(false); }} />
  );
  function show() {
    if (from && to && to < from) setBackwards(true);
    else onPeriod(periodOf(from ?? undefined, to ?? undefined));
  }

  return (
    <FaceBody>
      <View style={styles.months}><Chip label="All dates" on={period.kind === 'all'} onPress={() => onPeriod({ kind: 'all' })} /></View>
      {years.map((year) => (
        <View key={year}>
          <Text accessibilityRole="header" style={[typography.labelM, styles.year, { color: c.mutedInk }]}>{year}</Text>
          <View style={styles.months}>
            {months.filter((m) => m.startsWith(year)).sort().map((month) => (
              <Chip
                key={month} label={formatDate(`${month}-01`, { month: 'short' })} spoken={monthName(month)} on={period.kind === 'month' && period.month === month}
                onPress={() => onPeriod({ kind: 'month', month })}
              />
            ))}
          </View>
        </View>
      ))}
      <View>
        <Text accessibilityRole="header" style={[typography.labelM, styles.year, { color: c.mutedInk }]}>Choose dates</Text>
        {/* One under the other: the iPhone's calendar opens inside its field. */}
        {field('From', from, setFrom)}
        {field('To', to, setTo)}
      </View>
      {backwards ? <Said tone="danger" text="The end date is before the start date." /> : null}
      <SheetButton main icon="calendar-outline" label="Show these dates" onPress={show} />
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  year: { marginBottom: spacing.sm },
  months: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
