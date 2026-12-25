import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { BillingStatus, Period } from '../../lib/billingStatus';
import { FLOW_TONES } from '../../lib/heroTones';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing } from '../../theme';
import { HeroText } from '../moneyFlow/HeroText';
import { HeroPanel } from '../moneyFlow/MoneyFlowHero';

/** The dark band at the top of Subscription: one sentence, a line of detail, and what can be done about it. */
export function StatusBand({ status, children }: { status: BillingStatus; children?: ReactNode }) {
  const { situation, say, sub, period, facts } = status;
  // Said aloud as it changes: these two replace each other, or give way to the plan, by themselves.
  const live = situation === 'activating' || situation === 'slow' ? 'polite' as const : undefined;
  return (
    <HeroPanel>
      <HeroText testID={`billing-${situation}`} accessibilityRole="header" accessibilityLiveRegion={live} type="numberM" tone="text">{say}</HeroText>
      <HeroText accessibilityLiveRegion={live} tone="soft" style={styles.sub}>{sub}</HeroText>
      {children ? <View style={styles.buttons}>{children}</View> : null}
      {period ? <PeriodLine period={period} /> : null}
      {facts.length > 0 ? (
        <View style={styles.facts}>
          {facts.map((f) => (
            <View key={f.note} accessible>
              <HeroText type="labelM" tone={f.warn ? 'warn' : 'text'}>{f.value}</HeroText>
              <HeroText type="bodyS" tone="soft">{f.note}</HeroText>
            </View>
          ))}
        </View>
      ) : null}
    </HeroPanel>
  );
}

function PeriodLine({ period: p }: { period: Period }) {
  const large = useLargeFontScale();
  // The label sits over today's place on the line, held inside the band near either end.
  const place = large ? null
    : p.percent < 25 ? { left: `${p.percent}%` as const }
      : p.percent > 75 ? { right: `${100 - p.percent}%` as const }
        : { left: `${p.percent - 25}%` as const, width: '50%' as const, alignItems: 'center' as const };
  return (
    <View
      testID="billing-period" accessible style={styles.period}
      accessibilityLabel={`${p.start}, ${p.startNote}. Today is ${p.today}. ${p.end}, ${p.endNote}.`}
    >
      <View style={place ? styles.todayRoom : undefined}>
        <View style={place ? [styles.today, place] : undefined}>
          <HeroText type="labelS" tone="mid" numberOfLines={large ? undefined : 1}>Today, {p.today}</HeroText>
        </View>
      </View>
      <View style={styles.track}><View style={[styles.done, { width: `${p.percent}%` }]} /></View>
      <View style={[styles.ends, large && styles.endsStacked]}>
        <View style={styles.end}>
          <HeroText type="labelM" tone="text">{p.start}</HeroText>
          <HeroText type="bodyS" tone="soft">{p.startNote}</HeroText>
        </View>
        <View style={styles.end}>
          <HeroText type="labelM" tone="text" style={!large && styles.right}>{p.end}</HeroText>
          <HeroText type="bodyS" tone="soft" style={!large && styles.right}>{p.endNote}</HeroText>
        </View>
      </View>
    </View>
  );
}

/** A button on the band. `quiet` is the outlined one beside a main action. */
export function BandButton({ label, onPress, quiet = false, busy = false, disabled = false }: {
  label: string; onPress: () => void; quiet?: boolean; busy?: boolean; disabled?: boolean;
}) {
  const off = busy || disabled;
  return (
    <Pressable
      onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      style={[styles.button, quiet ? styles.quiet : styles.main, off && styles.off]}
    >
      {busy ? <ActivityIndicator size="small" color={quiet ? FLOW_TONES.text : FLOW_TONES.onText} />
        : <HeroText type="labelM" tone={quiet ? 'text' : 'onText'} style={styles.buttonText}>{label}</HeroText>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sub: { marginTop: spacing.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  button: { minHeight: 44, minWidth: 96, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.ml, paddingVertical: spacing.sm, borderRadius: 999 },
  main: { backgroundColor: FLOW_TONES.text },
  quiet: { borderWidth: 1, borderColor: FLOW_TONES.chosenEdge },
  off: { opacity: 0.55 },
  buttonText: { textAlign: 'center' },
  period: { marginTop: spacing.lg },
  todayRoom: { height: 24 },
  today: { position: 'absolute', top: 0 },
  track: { height: 6, borderRadius: 3, backgroundColor: FLOW_TONES.divider, overflow: 'hidden' },
  done: { height: 6, borderRadius: 3, backgroundColor: FLOW_TONES.text },
  ends: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.ms },
  endsStacked: { flexDirection: 'column', gap: spacing.sm },
  end: { flexShrink: 1 },
  right: { textAlign: 'right' },
  facts: {
    flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.xl, rowGap: spacing.ms, marginTop: spacing.ml,
    paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: FLOW_TONES.divider,
  },
});
