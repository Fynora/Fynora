import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import type { FynAnswer, FynCard } from '../../api/endpoints';
import { asOfLine, columnsOf, isKnownShape, lineOf, linesOf, type CardLine, type MonthColumn, type Tone } from '../../lib/fyn';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import { DashboardCard } from '../dashboard/DashboardCard';
import { TextLink } from '../moneyFlow/Section';

/** How many rows show before "Show all". One more than this is shown whole: a button would take its place. */
const FIRST_ROWS = 8;

function useTones(): Record<Tone, string> {
  const c = useTheme();
  return { out: c.dangerInk, in: c.successInk, ink: c.ink };
}

function Row({ line, first, strong = false }: { line: CardLine; first: boolean; strong?: boolean }) {
  const c = useTheme();
  const tones = useTones();
  const largeText = useLargeFontScale();
  const spoken = [line.label, line.words, line.amount ?? 'not known'].filter(Boolean).join(', ');
  return (
    <View testID="fyn-row" accessible accessibilityLabel={spoken}
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
      <View style={[styles.rowTop, largeText && styles.stacked]}>
        <Text style={[strong ? typography.labelM : typography.bodyM, styles.words, largeText && styles.wordsStacked, { color: c.ink }]}>
          {line.label}
          {line.words ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`  ${line.words}`}</Text> : null}
        </Text>
        {line.amount === null ? <Text style={[typography.bodyM, { color: c.mutedInk }]}>Not known</Text>
          : <Text style={[typography.numberS, { color: tones[line.tone] }]}>{line.amount}</Text>}
      </View>
      {line.bar !== null ? (
        <View testID="fyn-bar" style={[styles.bar, { backgroundColor: withAlpha(c.ink, 0.1) }]}>
          <View style={[styles.fill, { width: `${line.bar}%`, backgroundColor: line.over ? c.danger : c.ink }]} />
        </View>
      ) : null}
    </View>
  );
}

function Rows({ lines, total }: { lines: CardLine[]; total: CardLine | null }) {
  const [all, setAll] = useState(false);
  const folded = lines.length > FIRST_ROWS + 1 && !all;
  if (lines.length === 0 && !total) return null;
  function showAll() {
    setAll(true);
    AccessibilityInfo.announceForAccessibility(`${lines.length - FIRST_ROWS} more shown`);
  }
  return (
    <View>
      {(folded ? lines.slice(0, FIRST_ROWS) : lines).map((line, i) => <Row key={`${line.label}|${i}`} line={line} first={i === 0} />)}
      {total ? <Row line={total} first={lines.length === 0} strong /> : null}
      {folded ? <TextLink label={`Show all ${lines.length}`} onPress={showAll} /> : null}
    </View>
  );
}

const spoken = (m: MonthColumn) => `${m.label}: ${m.amount ?? 'not known'}${m.partial && m.amount ? ', part of the month' : ''}`;

function Months({ columns }: { columns: MonthColumn[] }) {
  const c = useTheme();
  return (
    <View style={styles.months}>
      {columns.map((m) => (
        <View key={m.label} testID="fyn-month" accessible accessibilityLabel={spoken(m)} style={styles.month}>
          <Text numberOfLines={1} style={[typography.caption, { color: m.asked ? c.ink : c.mutedInk }]}>{m.amount ?? '–'}</Text>
          <View style={styles.track}>
            <View style={[styles.column, { height: `${m.bar ?? 0}%`, backgroundColor: withAlpha(c.ink, m.asked ? 1 : 0.35) },
              m.partial && [styles.partial, { borderColor: c.ink, backgroundColor: withAlpha(c.ink, 0.1) }]]} />
          </View>
          <Text style={[m.asked ? typography.labelS : typography.bodyS, { color: m.asked ? c.ink : c.mutedInk }]}>{m.short}</Text>
        </View>
      ))}
    </View>
  );
}

function Card({ card, today }: { card: FynCard; today: string }) {
  const c = useTheme();
  // Six amounts side by side fit a small phone at the usual text size only.
  const largeText = useLargeFontScale();
  const columns = largeText ? null : columnsOf(card);
  const months = card.shape === 'MONTHS' && !columns ? linesOf(card, card.months) : [];
  const asOf = asOfLine(card, today);
  return (
    <DashboardCard style={styles.card}>
      <View style={styles.head}>
        <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>{card.title}</Text>
        {asOf ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{asOf}</Text> : null}
      </View>
      {columns ? <Months columns={columns} /> : null}
      {months.length > 0 ? <Rows lines={months} total={null} /> : null}
      <Rows lines={linesOf(card)} total={card.total && lineOf(card, card.total, null)} />
      {card.notes.map((note) => <Text key={note} style={[typography.bodyS, styles.note, { color: c.mutedInk }]}>{note}</Text>)}
    </DashboardCard>
  );
}

/** One answer: its sentence, what is missing behind it, and the figures. The server worked out all of them. */
export function FynAnswerView({ answer, today, onImport }: { answer: FynAnswer; today: string; onImport: () => void }) {
  const c = useTheme();
  return (
    <View>
      <Sentence>{answer.sentence}</Sentence>
      {answer.cards.filter(isKnownShape).map((card, i) => <Card key={i} card={card} today={today} />)}
      {answer.note ? <Text style={[typography.bodyM, styles.missing, { color: c.ink }]}>{answer.note}</Text> : null}
      {answer.offerStatement ? <TextLink label="Add statement" onPress={onImport} /> : null}
    </View>
  );
}

/** What Fyn says, in words a little larger than the figures under them. */
export function Sentence({ children }: { children: string }) {
  const c = useTheme();
  return <Text style={[typography.labelM, styles.sentence, { color: c.ink }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  sentence: { fontSize: 17, lineHeight: 25 },
  card: { marginTop: spacing.ms },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: spacing.md, paddingBottom: spacing.xs },
  row: { paddingVertical: spacing.sm },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.ms },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: 2 },
  words: { flex: 1 },
  wordsStacked: { flex: 0 },
  bar: { height: 6, borderRadius: 3, marginTop: spacing.xs, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  months: { flexDirection: 'row', gap: spacing.xs, paddingVertical: spacing.sm },
  month: { flex: 1, alignItems: 'center', gap: spacing.xs },
  track: { height: 96, width: '100%', maxWidth: 34, justifyContent: 'flex-end' },
  column: { width: '100%', borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  partial: { borderWidth: 1, borderBottomWidth: 0, borderStyle: 'dashed' },
  note: { paddingTop: spacing.sm },
  missing: { marginTop: spacing.ms },
});
