import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BIG_TEXT_MAX_SCALE, HeroText } from '../../components/moneyFlow/HeroText';
import { HeroButton, HeroLink, HeroPanel } from '../../components/moneyFlow/MoneyFlowHero';
import { FLOW_TONES } from '../../lib/heroTones';
import { bandLine } from '../../lib/statementScreen';
import { countInYear, type GapBar } from '../../lib/statementTimeline';
import { radius, spacing } from '../../theme';
import { useStacked } from '../../components/sheet/SheetParts';
import type { StatementScreen } from './useStatementScreen';
import { StripPicture } from './YearStrip';

/** Eight months covered and one not, for someone who has no statement yet. */
const EXAMPLE = [0, 1, 2, 3, 4, 6, 7, 8].map((m) => ({ left: m / 12, width: 1 / 12, level: 0 }));
const EXAMPLE_GAP = [{ left: 5 / 12, width: 1 / 12 }];

/** The dark band: how many statements the year has, and what they leave out. */
export function CoverBand({ screen, onOpenGap, onImport }: {
  screen: Pick<StatementScreen, 'groups' | 'rows' | 'year' | 'years' | 'setYear' | 'short' | 'checkingGaps'>;
  onOpenGap: (gap: GapBar) => void; onImport: () => void;
}) {
  // The arrows leave too little room for the longest word at big text.
  const stacked = useStacked();
  const { groups, rows, year, years, setYear, short } = screen;
  if (groups.length === 0) {
    return (
      <HeroPanel>
        <StripPicture covered={EXAMPLE} gaps={EXAMPLE_GAP} onHero />
        <HeroText maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} type="numberM" tone="text" accessibilityRole="header" style={styles.below}>Every statement you import is kept here</HeroText>
        <HeroText style={styles.line}>See which dates you have for each account, open any of them, and save the original file again whenever you need it.</HeroText>
        <HeroButton label="Import a statement" onPress={onImport} />
      </HeroPanel>
    );
  }
  if (short) {
    return (
      <HeroPanel>
        <HeroText maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} type="numberM" tone="text" accessibilityRole="header">{short.title}</HeroText>
        {short.line ? <HeroText style={styles.line}>{short.line}</HeroText> : null}
      </HeroPanel>
    );
  }
  const count = countInYear(groups, rows, year);
  const line = bandLine(rows, year, screen.checkingGaps);
  const arrow = (to: number, icon: 'chevron-back' | 'chevron-forward', off: boolean) => (
    <Pressable
      onPress={() => setYear(to)} disabled={off} accessibilityRole="button" accessibilityLabel={`Year ${to}`} accessibilityState={{ disabled: off }}
      style={({ pressed }) => [styles.arrow, off && styles.off, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={20} color={FLOW_TONES.text} />
    </Pressable>
  );
  return (
    <HeroPanel>
      <View testID="band-head" style={[styles.head, stacked && styles.stacked]}>
        <HeroText maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} type="numberM" tone="text" accessibilityRole="header" accessibilityLiveRegion="polite" style={stacked ? null : styles.grow}>
          {count === 0 ? 'No statements' : `${count} statement${count === 1 ? '' : 's'}`} in {year}
        </HeroText>
        {years.first !== years.last ? (
          <View style={[styles.arrows, stacked && styles.arrowsBelow]}>
            {arrow(year - 1, 'chevron-back', year <= years.first)}
            {arrow(year + 1, 'chevron-forward', year >= years.last)}
          </View>
        ) : null}
      </View>
      {line ? <HeroText style={styles.line}>{line.text}</HeroText> : null}
      {line?.gaps.length === 1 ? <HeroLink label="See what's not covered" onPress={() => onOpenGap(line.gaps[0])} /> : null}
    </HeroPanel>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  grow: { flex: 1 },
  arrows: { flexDirection: 'row', marginVertical: -spacing.sm, marginRight: -spacing.sm },
  arrowsBelow: { marginVertical: 0, marginLeft: -spacing.sm },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg },
  pressed: { backgroundColor: FLOW_TONES.chosen },
  off: { opacity: 0.35 },
  line: { marginTop: spacing.xs },
  below: { marginTop: spacing.ml },
});
