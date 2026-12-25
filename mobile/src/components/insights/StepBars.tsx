import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { InsightsComparison, InsightsStep } from '../../api/endpoints';
import { FLOW_TONES } from '../../lib/heroTones';
import { monthName, signed, stairs, type Stair } from '../../lib/insightsPage';
import { AMOUNT_MAX_SCALE, useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing } from '../../theme';
import { HeroText } from '../moneyFlow/HeroText';
import { HeroLink } from '../moneyFlow/MoneyFlowHero';
import { useDashboardLinks } from '../moneyFlow/useDashboardLinks';
import { HERO_LINES, PaymentLines } from './PaymentLines';
import type { TrackInsights } from './useInsightsEvents';

const GROW_MS = 700;
const EASE = Easing.bezier(0.22, 0.8, 0.2, 1);

const tone = (change: number) => (change > 0 ? 'over' : change < 0 ? 'in' : 'text');

/** Grows from its left end once. With reduced motion on, Reanimated goes straight to the full width. */
function Bar({ change, stair }: { change: number; stair: Stair }) {
  const grown = useSharedValue(0);
  useEffect(() => { grown.value = withTiming(1, { duration: GROW_MS, easing: EASE }); }, [grown]);
  const width = useAnimatedStyle(() => ({ width: `${grown.value * stair.width}%` }));
  return (
    <View style={styles.track}>
      <Animated.View testID="step-bar" style={[styles.bar, { left: `${stair.left}%`, backgroundColor: FLOW_TONES[tone(change)] }, width]} />
    </View>
  );
}

/** A name with its amount at the end of the line; at large text the amount goes under it, never cut. */
function Line({ name, change, note, arrow }: { name: string; change: number; note?: string | null; arrow?: ReactNode }) {
  const largeText = useLargeFontScale();
  return (
    <View style={styles.line}>
      <View style={[styles.words, largeText && styles.stacked]}>
        <HeroText type="labelM" tone="text" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={!largeText && styles.name}>
          {name}
          {note ? <HeroText type="bodyS" tone="soft">{`  ${note}`}</HeroText> : null}
        </HeroText>
        <HeroText type="numberS" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} tone={tone(change)}>{signed(change)}</HeroText>
      </View>
      <View style={styles.arrow}>{arrow}</View>
    </View>
  );
}

function Step({ step, stair, month, track }: { step: InsightsStep; stair: Stair; month: string; track: TrackInsights }) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState(false);
  const go = useDashboardLinks();
  const largeText = useLargeFontScale();
  const { category, categoryId, change, payees, payments, paymentCount } = step;
  const isNew = step.newThisMonth ? `New in ${monthName(month)}` : null;
  return (
    <View style={styles.step}>
      <Pressable
        accessibilityRole="button" accessibilityState={{ expanded: open }}
        accessibilityLabel={[category, isNew, signed(change)].filter(Boolean).join(', ')}
        onPress={() => { if (!open) track('INSIGHTS_CATEGORY_OPENED'); setOpen(!open); }}
        style={styles.press}
      >
        <Line name={category} change={change} note={isNew}
          arrow={<Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={FLOW_TONES.soft} />} />
        <Bar change={change} stair={stair} />
      </Pressable>
      {open ? (
        <View style={styles.why}>
          {step.reason ? <HeroText tone="text">{`${step.reason} ${step.figures}`}</HeroText> : null}
          {payees.map((p, i) => (
            <View key={`${p.name}|${i}`} accessible testID="step-payee" style={[styles.payee, largeText && styles.stacked]}>
              <HeroText style={!largeText && styles.name}>{p.name}</HeroText>
              <HeroText type="labelM" maxFontSizeMultiplier={AMOUNT_MAX_SCALE}>{signed(p.amount)}</HeroText>
            </View>
          ))}
          {payments.length > 0 ? (
            <HeroLink
              label={listed ? 'Hide payments' : 'See payments'} spokenLabel={`${listed ? 'Hide' : 'See'} payments for ${category}`} expanded={listed}
              onPress={() => { if (!listed) track('INSIGHTS_PAYMENTS_OPENED'); setListed(!listed); }}
            />
          ) : <HeroText tone="soft">{`No payments in ${monthName(month)}.`}</HeroText>}
          {listed ? (
            <>
              <PaymentLines payments={payments} tones={HERO_LINES} />
              {paymentCount > payments.length ? (
                <>
                  <HeroText type="bodyS" tone="soft">{`The newest ${payments.length} of ${paymentCount}.`}</HeroText>
                  {categoryId ? (
                    <HeroLink label="See all in Transactions" onPress={() => go.categoryPayments({ id: categoryId, name: category }, month)} />
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** From the usual month to this one, one category at a time. The changes and the last total always add up. */
export function StepBars({ comparison, month, track }: { comparison: InsightsComparison; month: string; track: TrackInsights }) {
  const { steps, everythingElse, difference, averageLabel } = comparison;
  const largeText = useLargeFontScale();
  const bars = stairs([...steps.map((s) => s.change), everythingElse]);
  return (
    <View style={styles.steps}>
      <View style={styles.heads}>
        <HeroText type="bodyS" tone="soft">{averageLabel}</HeroText>
        <HeroText accessibilityRole="header" type="bodyS" tone="soft">What moved it</HeroText>
      </View>
      {steps.map((step, i) => (
        <Step key={step.categoryId ?? step.category} step={step} stair={bars[i]} month={month} track={track} />
      ))}
      {Math.round(everythingElse) !== 0 ? (
        <View accessible accessibilityLabel={`Everything else, ${signed(everythingElse)}`} style={[styles.step, styles.press]}>
          <Line name="Everything else" change={everythingElse} />
          <Bar change={everythingElse} stair={bars[steps.length]} />
        </View>
      ) : null}
      <View accessible accessibilityLabel={`${monthName(month)}, ${signed(difference)}`} style={[styles.step, styles.total]}>
        <View testID="step-total" style={[styles.words, largeText && styles.stacked]}>
          <HeroText type="labelM" tone="text" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={!largeText && styles.name}>{monthName(month)}</HeroText>
          <HeroText type="numberS" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} tone="text">{signed(difference)}</HeroText>
        </View>
        <View style={styles.arrow} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { marginTop: spacing.md },
  heads: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.ms, paddingBottom: 6 },
  step: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: FLOW_TONES.divider },
  press: { paddingTop: 11, paddingBottom: spacing.ms, gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  words: { flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: spacing.ms },
  stacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  name: { flex: 1 },
  arrow: { width: 16 },
  track: { height: 12, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  bar: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3 },
  why: { paddingBottom: spacing.ms, gap: spacing.xs },
  payee: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.ms, paddingVertical: 2 },
  total: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingTop: spacing.ms },
});
