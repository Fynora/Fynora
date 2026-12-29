import { StyleSheet, Text, View } from 'react-native';
import { FLOW_TONES } from '../../lib/heroTones';
import { stripSpoken } from '../../lib/statementScreen';
import { place, type Row } from '../../lib/statementTimeline';
import { typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';

const LETTERS = [...'JFMAMJJASOND'];
const LEVEL = 12;
/** Points. A one-day statement is under one wide and would not be seen. */
const MIN_WIDTH = 3;
type Span = { left: number; width: number };
type Stretch = Span & { level: number };

/** A minimum width must not push the last days of December past the edge. */
const box = ({ left, width }: Span) => ({ left: `${Math.min(left, 0.99) * 100}%`, width: `${width * 100}%`, minWidth: MIN_WIDTH } as const);

/** The drawing alone: filled is covered, an amber outline is a gap, the thin line is today. */
export function StripPicture({ covered, gaps, levels = 1, today = null, onHero = false }: {
  covered: Stretch[]; gaps: Span[]; levels?: number; today?: number | null; onHero?: boolean;
}) {
  const c = useTheme();
  const ink = onHero ? FLOW_TONES.text : c.ink;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View testID="strip-track" style={[styles.track, { height: levels * LEVEL + 2, backgroundColor: withAlpha(ink, 0.08) }]}>
        {covered.map((s) => (
          <View key={`${s.left} ${s.width}`} testID="strip-covered" style={[styles.stretch, box(s), { top: 1 + s.level * LEVEL, height: LEVEL }]}>
            <View style={[styles.fill, { backgroundColor: withAlpha(ink, 0.8) }]} />
          </View>
        ))}
        {gaps.map((s) => (
          <View key={s.left} testID="strip-gap" style={[styles.stretch, box(s), { top: 1, bottom: 1 }]}>
            <View style={[styles.fill, styles.gap, { borderColor: onHero ? FLOW_TONES.warn : c.warning, backgroundColor: onHero ? undefined : c.warningBg }]} />
          </View>
        ))}
        {today === null ? null : <View testID="strip-today" style={[styles.today, { left: `${today * 100}%`, backgroundColor: c.danger }]} />}
      </View>
      <View style={styles.letters}>
        {LETTERS.map((letter, i) => (
          <Text key={i} maxFontSizeMultiplier={1.4} style={[typography.caption, styles.letter, { color: onHero ? FLOW_TONES.soft : c.mutedInk }]}>{letter}</Text>
        ))}
      </View>
    </View>
  );
}

/** One account's year. A picture: a month is too narrow to press, so the rows under it open things. */
export function YearStrip({ row, year, today }: { row: Row; year: number; today: string }) {
  const covered = row.bars.flatMap((b) => {
    const at = place(b.start, b.end, year);
    return at ? [{ ...at, level: b.level }] : [];
  });
  const gaps = row.gaps.flatMap((g) => place(g.start, g.end, year) ?? []);
  const levels = 1 + Math.max(0, ...covered.map((s) => s.level));
  return (
    <View testID="year-strip" accessible accessibilityRole="image" accessibilityLabel={stripSpoken(row, year)}>
      <StripPicture covered={covered} gaps={gaps} levels={levels} today={place(today, today, year)?.left ?? null} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { borderRadius: 5 },
  stretch: { position: 'absolute' },
  fill: { flex: 1, marginHorizontal: 0.5, borderRadius: 3 },
  gap: { borderWidth: 1.5 },
  today: { position: 'absolute', top: -3, bottom: -3, width: 1.5 },
  letters: { flexDirection: 'row', marginTop: 5 },
  letter: { flex: 1, textAlign: 'center' },
});
