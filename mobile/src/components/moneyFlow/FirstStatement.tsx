import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { EXAMPLE_MONTH, type FirstStatementAction, type FirstStatementCard } from '../../lib/firstStatement';
import { fmtCurrency } from '../../lib/format';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { FLOW_TONES } from '../../lib/heroTones';
import { headline } from '../../lib/moneyFlow';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing } from '../../theme';
import { FlowBar } from './FlowBar';
import { describePart, flowParts } from './flowLayout';
import { HeroText } from './HeroText';
import { HeroButton, HeroLink, HeroPanel } from './MoneyFlowHero';
import { useDashboardLinks } from './useDashboardLinks';

/** The hero before the first statement: where the customer's own upload is, or how to begin. Null while that loads. */
export function FirstStatement({ card }: { card: FirstStatementCard | null }) {
  const go = useDashboardLinks();
  // A statement that becomes ready while the page is open is read out.
  const title = card?.title ?? null;
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (title && said.current && said.current !== title) AccessibilityInfo.announceForAccessibilityWithOptions(title, { queue: true });
    if (title) said.current = title;
  }, [title]);

  if (!card) {
    return (
      <HeroPanel>
        <View accessible accessibilityLabel="Loading your first statement">
          <View style={[styles.wait, styles.waitTitle]} />
          <View style={[styles.wait, styles.waitLine]} />
          <View style={[styles.wait, styles.waitButton]} />
        </View>
      </HeroPanel>
    );
  }

  function follow({ does }: FirstStatementAction) {
    if (does === 'import') return go.importStatement();
    if (does === 'review' && card?.id) return go.finishChecking(card.id);
    return go.unfinishedUploads();
  }
  const { button, link } = card;
  return (
    <HeroPanel>
      <HeroText type="numberL" tone="text">{card.title}</HeroText>
      <HeroText style={styles.line}>{card.line}</HeroText>
      {button ? <HeroButton label={button.label} onPress={() => follow(button)} /> : null}
      {link ? <HeroLink label={link.label} onPress={() => follow(link)} /> : null}
      {card.note ? <HeroText type="bodyS" tone="soft" style={styles.note}>{card.note}</HeroText> : null}
      {card.steps ? <Way steps={card.steps} step={card.step} look={card.look} /> : null}
      {card.example ? <Example name={card.example} /> : null}
    </HeroPanel>
  );
}

/** The way from file to dashboard, and where on it the statement is. */
function Way({ steps, step, look }: { steps: string[]; step: number; look: FirstStatementCard['look'] }) {
  const largeText = useLargeFontScale();
  return (
    <View accessible accessibilityLabel={`Step ${step + 1} of ${steps.length}: ${steps[step]}`} style={[styles.way, largeText && styles.wayStacked]}>
      {steps.map((name, i) => (
        <View key={name} style={largeText ? styles.stackedStep : styles.step}>
          <View style={[styles.stepBar, largeText && styles.stackedBar, i < step && styles.done, i === step && look === 'you' && styles.you]}>
            {i === step && look === 'now' ? <View style={styles.half} /> : null}
            {i === step && look === 'moving' ? <Moving /> : null}
          </View>
          <HeroText type={i === step ? 'labelS' : 'bodyS'} tone={i > step ? 'soft' : i < step ? 'mid' : look === 'you' ? 'warn' : 'text'} style={styles.stepName}>{name}</HeroText>
        </View>
      ))}
    </View>
  );
}

/** A light that passes along the step being worked on. It stands still when the phone asks for less motion. */
function Moving() {
  const still = useReducedMotion();
  const passed = useSharedValue(0);
  useEffect(() => {
    if (!still) passed.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.linear }), -1);
  }, [still, passed]);
  const place = useAnimatedStyle(() => ({ left: `${passed.value * 145 - 45}%` }));
  return still ? <View style={styles.half} /> : <Animated.View style={[styles.light, place]} />;
}

/** A made-up month in the real drawing. Its label is on its edge and in every part read out, so nobody takes it for their own. */
function Example({ name }: { name: string }) {
  const [selected, setSelected] = useState<string | null>(null);
  const drawn = flowParts(EXAMPLE_MONTH);
  const active = drawn.find((p) => p.key === selected);
  return (
    <View style={styles.example}>
      <View style={styles.exampleName}><HeroText type="labelS" tone="onText">{name}</HeroText></View>
      <HeroText type="numberM" tone="text" accessibilityLabel={`Example: ${headline(EXAMPLE_MONTH)}`}>{headline(EXAMPLE_MONTH)}</HeroText>
      <FlowBar flow={EXAMPLE_MONTH} drawn={drawn} fill selectedKey={selected} example onPress={(part) => {
        const next = part.key === selected ? null : part.key;
        hapticSelectionIfChanged(selected, next);
        setSelected(next);
      }} />
      <HeroText testID="example-detail" accessibilityLiveRegion="polite" style={styles.exampleDetail}>
        {active ? `${active.name} ${fmtCurrency(active.shown)}, ${describePart(EXAMPLE_MONTH, active).share}.` : 'Tap a part to see its share.'}
      </HeroText>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { marginTop: spacing.sm },
  note: { marginTop: spacing.ms },
  way: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.lg },
  wayStacked: { flexDirection: 'column', gap: spacing.sm },
  step: { flex: 1, minWidth: 0 },
  stackedStep: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms },
  stepName: { flexShrink: 1 },
  stepBar: { height: 10, borderRadius: 4, marginBottom: spacing.sm, overflow: 'hidden', backgroundColor: FLOW_TONES.wait },
  stackedBar: { width: 36, marginBottom: 0 },
  done: { backgroundColor: FLOW_TONES.mid },
  you: { backgroundColor: FLOW_TONES.warn },
  half: { width: '45%', height: '100%', backgroundColor: FLOW_TONES.text },
  light: { position: 'absolute', top: 0, bottom: 0, width: '45%', borderRadius: 4, backgroundColor: FLOW_TONES.text },
  example: { marginTop: 36, paddingTop: spacing.ml, paddingHorizontal: spacing.ms, paddingBottom: spacing.ms, borderWidth: 1, borderStyle: 'dashed', borderColor: '#ffffff66', borderRadius: 12 },
  exampleName: { alignSelf: 'flex-start', maxWidth: '100%', marginTop: -32, marginBottom: spacing.ms, borderRadius: 14, paddingHorizontal: spacing.ms, paddingVertical: spacing.xs, backgroundColor: FLOW_TONES.text },
  exampleDetail: { marginTop: spacing.sm },
  wait: { backgroundColor: FLOW_TONES.wait, borderRadius: 6 },
  waitTitle: { height: 30, width: '85%' },
  waitLine: { height: 20, width: '60%', marginTop: spacing.ms },
  waitButton: { height: 44, width: 150, borderRadius: 999, marginTop: spacing.md },
});
