import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { insightsApi, peopleApi, type UploadMissingLine } from '../../api/endpoints';
import { DashboardCard } from '../dashboard/DashboardCard';
import { DashboardSectionHeader } from '../dashboard/DashboardSectionHeader';
import { fmtCurrency, fromLocalDateString, withSep } from '../../lib/format';
import { dayMonth } from '../../lib/personSummary';
import { AMOUNT_MAX_SCALE, useLargeFontScale } from '../../lib/useLargeFontScale';
import { radius, spacing, typography, useTheme } from '../../theme';

const TITLE = 'From your latest upload';
const KEY = ['people', 'upload-news'];

function missingWhen(m: UploadMissingLine): string {
  if (m.kind === 'SHARE') return `Usually comes on ${dayMonth(m.due)}`;
  return m.due !== m.billDate ? `Due on ${dayMonth(m.due)}` : `Bill on ${dayMonth(m.billDate)}`;
}

function missingTitle(m: UploadMissingLine): string {
  const what = m.forLabel ?? 'a bill';
  return m.kind === 'SHARE'
    ? `No payment from ${m.label} for their share of ${what} has shown up in your statements yet.`
    : `No payment from ${m.label} for their part of ${what} has shown up in your statements yet.`;
}

/** "Oct": the bill's short month, Sep never Sept. */
function shortMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { month: 'short' }));
}

/**
 * People Part 15 (Sid 2026-12-10): what the latest upload brought about money with people -- shares the
 * every-month rules linked by themselves, how many people payments from it wait for an answer in Worth a look, and
 * shares or split parts that should have come inside its dates and did not. Stays until "Got it" or the
 * next upload. Absent with nothing to say, or on a server without it.
 */
export function UploadNewsCard() {
  const c = useTheme();
  const client = useQueryClient();
  const largeText = useLargeFontScale();
  const newsQ = useQuery({ queryKey: KEY, queryFn: () => peopleApi.uploadNews(), retry: false });
  const [failed, setFailed] = useState(false);
  const news = newsQ.data;
  if (!news) return null;

  async function gotIt() {
    if (!news) return;
    setFailed(false);
    try {
      await insightsApi.acknowledge('UPLOAD_NEWS', news.uploadKey);
      client.setQueryData(KEY, null);
    } catch {
      setFailed(true);
    }
  }

  return (
    <DashboardCard>
      <DashboardSectionHeader
        title={TITLE}
        accessory={(
          <Pressable
            onPress={() => void gotIt()}
            accessibilityRole="button"
            accessibilityLabel={`Got it: ${TITLE}`}
            style={[styles.chip, { borderColor: c.border }]}
          >
            <Text style={[typography.labelS, { color: c.ink }]}>Got it</Text>
          </Pressable>
        )}
      />
      {news.linked.map((l) => (
        <View key={l.billId} style={[styles.row, { borderBottomColor: c.border }]}>
          <Ionicons name="arrow-down" size={16} color={c.primary} />
          <View testID="upload-line" style={[styles.words, largeText && styles.stacked]}>
            <Text style={[typography.bodyM, !largeText && styles.text, { color: c.ink }]}>
              {`Matched ${l.shares} ${l.shares === 1 ? 'share' : 'shares'} of ${l.billLabel} (${shortMonth(l.billDate)}) to payments received`}
            </Text>
            <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: c.successInk }]}>{`+${fmtCurrency(l.amount)}`}</Text>
          </View>
        </View>
      ))}
      {news.missing.map((m, i) => (
        <View key={`${m.kind}|${m.personKey}|${m.billDate}|${i}`} style={[styles.row, { borderBottomColor: c.border }]}>
          <Ionicons name="time-outline" size={16} color={c.warningInk} />
          <View testID="upload-line" style={[styles.words, largeText && styles.stacked]}>
            <View style={!largeText && styles.text}>
              <Text style={[typography.bodyM, { color: c.ink }]}>{missingTitle(m)}</Text>
              <Text style={[typography.caption, { color: c.mutedInk }]}>
                {missingWhen(m)}
              </Text>
            </View>
            <Text maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberS, { color: c.mutedInk }]}>{fmtCurrency(m.amount)}</Text>
          </View>
        </View>
      ))}
      {news.toAnswer > 0 ? (
        <Text style={[typography.bodyM, styles.answer, { color: c.ink }]}>
          {`${news.toAnswer} ${news.toAnswer === 1 ? 'payment' : 'payments'} with people to review in Worth a look.`}
        </Text>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, styles.answer, { color: c.dangerInk }]}>
          We couldn't hide this update. Please try again.
        </Text>
      ) : null}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 44, paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: radius.xl,
    alignItems: 'center', justifyContent: 'center',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // At large text the amount goes under the words: beside it they broke in the middle.
  words: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  text: { flex: 1 },
  answer: { marginTop: spacing.sm },
});
