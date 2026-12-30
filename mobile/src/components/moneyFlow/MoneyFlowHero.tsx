import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { FynQuestion } from '../../api/endpoints';
import { monthOf, spendingIn } from '../../lib/fyn';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import { fmtCurrency, monthLabelLong } from '../../lib/format';
import { flowSurface, FLOW_TONES } from '../../lib/heroTones';
import { barTotal, headlineParts, notes, type FlowPart } from '../../lib/moneyFlow';
import { useReduceTransparency } from '../../lib/useReduceTransparency';
import type { LoadStatus } from '../../lib/useMoneyMonth';
import { radius, shadows, spacing, useTheme } from '../../theme';
import type { CategoryMover, MoneyFlow } from '../../types';
import { GlassSurface } from '../GlassSurface';
import { FlowBar } from './FlowBar';
import { describePart, flowParts, partName, percent } from './flowLayout';
import { HeroText } from './HeroText';
import { Sentence } from './Sentence';
import { useDashboardLinks } from './useDashboardLinks';

const HOW = [
  'Kept is the income we counted, less what you spent.',
  "Card purchases count on the day you buy. Paying the card bill doesn't count again.",
  "Transfers between your own accounts don't count.",
  "Investments aren't spending, so they sit inside what you kept.",
  "We compare totals for the month. We don't trace whether this month's income paid for an investment.",
  "Left over isn't your bank balance. Some may have paid an earlier card bill or moved to another account.",
  'Money from selling an investment, or from a loan, is not income. A loan EMI counts as spending.',
  'A refund lowers the purchase it belongs to. One we cannot match lowers its own category.',
  "Money from people, cash paid in and credits we can't explain wait until you say what they are.",
  'Amounts are shown in whole rupees and always add up.',
];

interface Props {
  /** Null until the first answer, and when it failed. */
  month: string | null;
  flow: MoneyFlow | null;
  /** Income and expenses from a server that does not send a money flow. */
  plain: { income: number; expense: number } | null;
  /** What changed most since the month before. Empty or missing: no "Why?". */
  movers?: CategoryMover[];
  status: LoadStatus;
  /** The month is not on the phone and there is no connection to fetch it with. */
  offline?: boolean;
  /** True until the first month shown has been seen: the bar fills and the amounts count up once. */
  firstLoad: boolean;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onRetry: () => void;
  /** Payments waiting for a category. */
  toSort: number;
  /** Opens Ask Fyn with this question. Left out while its ready answers are off. */
  onAskFyn?: (question: FynQuestion) => void;
}

/** The dark glass the money flow is read on, in both themes. */
export function HeroPanel({ children }: { children: ReactNode }) {
  const c = useTheme();
  const solid = useReduceTransparency() !== false;
  const { surface, solidSurface } = flowSurface(c);
  return (
    <GlassSurface testID="flow-hero" style={[styles.panel, { backgroundColor: solid ? solidSurface : surface }, solid && { borderColor: solidSurface }]}>
      {children}
    </GlassSurface>
  );
}

/** A button filled with the hero's own light colour. */
export function HeroButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={styles.button}>
      <HeroText type="labelM" tone="onText">{label}</HeroText>
    </Pressable>
  );
}

export function HeroLink({ label, onPress, expanded, spokenLabel }: {
  label: string; onPress: () => void; expanded?: boolean; spokenLabel?: string;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={spokenLabel} accessibilityState={expanded === undefined ? undefined : { expanded }} style={styles.link}>
      <HeroText type="labelM" tone="text" style={styles.underlined}>{label}</HeroText>
    </Pressable>
  );
}

/** The month's answer in one sentence, and the bar that shows where the money went. */
export function MoneyFlowHero(props: Props) {
  const { month, flow, plain, status, offline = false, onRetry } = props;
  if (status === 'loading') {
    return (
      <HeroPanel>
        <View accessible accessibilityLabel={`Loading ${month ? monthLabelLong(month) : 'your money flow'}`}>
          <View style={[styles.wait, styles.waitLine, { width: '85%' }]} />
          <View style={[styles.wait, styles.waitLine, { width: '55%' }]} />
          <View style={[styles.wait, styles.waitFigures]} />
          <View style={[styles.wait, styles.waitBar]} />
          <View style={[styles.wait, styles.waitList]} />
        </View>
      </HeroPanel>
    );
  }
  if (month && flow && headlineParts(flow).length > 0) return <HeroPanel><Answer {...props} month={month} flow={flow} /></HeroPanel>;
  const figures = flow ? { income: flow.shown.income, expense: flow.shown.expense } : plain;
  if (figures) return <HeroPanel><Figures {...figures} /></HeroPanel>;
  if (offline && month) {
    return (
      <HeroPanel>
        <HeroText accessibilityRole="alert" type="numberM" tone="text">
          {monthLabelLong(month).split(' ')[0]}{" isn't saved on this phone. Connect to see it."}
        </HeroText>
      </HeroPanel>
    );
  }
  return (
    <HeroPanel>
      <HeroText accessibilityRole="alert" type="numberM" tone="text">{"We couldn't load your money flow."}</HeroText>
      <HeroText>Your saved data isn't affected. Check your connection and try again.</HeroText>
      <HeroButton label="Try again" onPress={onRetry} />
    </HeroPanel>
  );
}

/** `children` stand under the expenses. */
function Figures({ income, expense, waiting = false, children }: { income: number; expense: number; waiting?: boolean; children?: ReactNode }) {
  return (
    <View style={styles.figures}>
      {([[waiting ? 'Income so far' : 'Income', income], ['Expenses', expense]] as const).map(([label, amount]) => (
        <View key={label} style={styles.figure}>
          <View accessible>
            <HeroText type="bodyS" tone="soft">{label}</HeroText>
            <HeroText type="numberM" tone="text" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>{fmtCurrency(amount)}</HeroText>
          </View>
          {label === 'Expenses' ? children : null}
        </View>
      ))}
    </View>
  );
}

function Answer({ month, flow, firstLoad, selectedKey, onSelect, toSort, onAskFyn, movers }: Props & { month: string; flow: MoneyFlow }) {
  const go = useDashboardLinks();
  const [allOpen, setAllOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const drawn = barTotal(flow) === null ? [] : flowParts(flow);
  const active = drawn.find((p) => p.key === selectedKey) ?? null;
  const categories = flow.categories.filter((c) => c.shown > 0);
  const changes = (movers ?? []).map((m) => ({ name: m.category, by: Math.round(m.currentAmount - m.priorAmount) })).filter((m) => m.by !== 0);

  // The first tap chooses a part; the second opens its payments, or lets go of one that has none to open.
  function press(part: FlowPart) {
    if (part.key === selectedKey && part.id) return go.categoryPayments({ id: part.id, name: part.name }, month);
    const next = part.key === selectedKey ? null : part.key;
    hapticSelectionIfChanged(selectedKey, next);
    onSelect(next);
  }

  return (
    <>
      <Sentence flow={flow} count={firstLoad} />
      <Figures income={flow.shown.income} expense={flow.shown.expense} waiting={flow.shown.uncounted > 0}>
        {changes.length > 0 ? <HeroLink label="Why?" spokenLabel="Why expenses changed" expanded={whyOpen} onPress={() => setWhyOpen((o) => !o)} /> : null}
      </Figures>
      {whyOpen && changes.length > 0 ? (
        <HeroText>
          {`Compared with ${monthBefore(month)}: ${changes.map((c) => `${c.name} ${fmtCurrency(Math.abs(c.by))} ${c.by > 0 ? 'more' : 'less'}`).join(', ')}.`}
        </HeroText>
      ) : null}
      {drawn.length > 0 ? (
        <>
          <FlowBar flow={flow} drawn={drawn} fill={firstLoad} selectedKey={selectedKey} onPress={press} />
          <View testID="flow-detail" style={styles.detail}>
            {active ? <Detail flow={flow} part={active} month={month} toSort={toSort} onOpenAll={() => setAllOpen(true)} onAskFyn={onAskFyn} />
              : <HeroText>Tap a part to see its share.</HeroText>}
          </View>
        </>
      ) : null}
      <Notes flow={flow} month={month} />
      <View style={styles.links}>
        {categories.length > 0 ? <HeroLink label="All categories" expanded={allOpen} onPress={() => setAllOpen((o) => !o)} /> : null}
        <HeroLink label="How this is worked out" expanded={howOpen} onPress={() => setHowOpen((o) => !o)} />
        {onAskFyn ? <HeroLink label={`Ask Fyn about ${monthOf(month)}`} onPress={() => onAskFyn(spendingIn(month))} /> : null}
      </View>
      {allOpen ? (
        <View testID="all-categories" style={styles.all}>
          {categories.map((c) => {
            const { id } = c;
            return (
              <Pressable key={id ?? 'none'} disabled={!id} onPress={id ? () => go.categoryPayments({ id, name: c.name }, month) : undefined}
                accessible accessibilityRole={id ? 'button' : undefined} style={styles.allRow}
                accessibilityLabel={`${c.name}, ${fmtCurrency(c.shown)}, ${percent(c.shown, flow.shown.expense)} of what you spent`}>
                <View style={styles.allName}>
                  <HeroText type="labelM" tone="text" numberOfLines={2}>{c.name}</HeroText>
                  <HeroText type="bodyS" tone="soft">{percent(c.shown, flow.shown.expense)}</HeroText>
                </View>
                <HeroText type="numberS" tone="text" style={styles.allAmount}>{fmtCurrency(c.shown)}</HeroText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {howOpen ? (
        <View style={styles.how}>
          {HOW.map((line) => <HeroText key={line}>{line}</HeroText>)}
        </View>
      ) : null}
    </>
  );
}

/** "2026-11" to "October". */
function monthBefore(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return monthLabelLong(m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`).split(' ')[0];
}

/** What the chosen part is worth, and where to go from it. */
function Detail({ flow, part, month, toSort, onOpenAll, onAskFyn }: {
  flow: MoneyFlow; part: FlowPart; month: string; toSort: number; onOpenAll: () => void; onAskFyn?: Props['onAskFyn'];
}) {
  const go = useDashboardLinks();
  const { share, after, aside } = describePart(flow, part);
  const { id } = part;
  return (
    <>
      <HeroText accessibilityLiveRegion="polite">
        <HeroText type="labelM" tone="text">{partName(flow, part)} {fmtCurrency(part.shown)}</HeroText>
        {[share, after].filter(Boolean).map((t) => `, ${t}`).join('')}.{aside ? ` ${aside}` : ''}
      </HeroText>
      {part.kind === 'category' && id ? (
        <View style={styles.links}>
          <HeroLink label="See payments" onPress={() => go.categoryPayments({ id, name: part.name }, month)} />
          {onAskFyn ? <HeroLink label={`Ask Fyn about ${part.name}`} onPress={() => onAskFyn(spendingIn(month, part.name))} /> : null}
        </View>
      ) : null}
      {part.kind === 'category' && !id && toSort > 0 ? <HeroLink label="Sort them" onPress={go.categoryReview} /> : null}
      {part.kind === 'rest' ? <HeroLink label="See what's in it" onPress={onOpenAll} /> : null}
    </>
  );
}

function Notes({ flow, month }: { flow: MoneyFlow; month: string }) {
  const go = useDashboardLinks();
  const lines = notes(flow);
  if (lines.length === 0) return null;
  return (
    <View style={styles.notes}>
      {lines.map((n) => (
        <View key={n.kind}>
          <HeroText tone={n.kind === 'uncounted' || n.kind === 'missing' ? 'warn' : 'mid'}>{n.text}</HeroText>
          {n.action ? <HeroLink label={n.action} onPress={n.kind === 'uncounted' ? () => go.moneyReview(month) : go.importStatement} /> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: radius.hero, padding: spacing.ml, boxShadow: shadows.hero },
  figures: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.sm, marginTop: spacing.md },
  figure: { maxWidth: '100%' },
  detail: { minHeight: 68, marginTop: spacing.sm, justifyContent: 'center' },
  notes: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: FLOW_TONES.divider, paddingTop: spacing.ms, marginTop: spacing.xs },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg },
  link: { minHeight: 44, minWidth: 44, alignSelf: 'flex-start', justifyContent: 'center' },
  underlined: { textDecorationLine: 'underline' },
  button: {
    minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', marginTop: spacing.md, paddingHorizontal: spacing.ml,
    borderRadius: 999, backgroundColor: FLOW_TONES.text,
  },
  all: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: FLOW_TONES.divider },
  allRow: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.ms, minHeight: 52, paddingVertical: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: FLOW_TONES.divider,
  },
  allName: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  allAmount: { marginLeft: 'auto' },
  how: { gap: spacing.sm, paddingBottom: spacing.xs },
  wait: { backgroundColor: FLOW_TONES.wait, borderRadius: 6 },
  waitLine: { height: 24, marginBottom: spacing.sm },
  waitFigures: { height: 40, width: '65%', marginTop: spacing.sm },
  waitBar: { height: 46, marginTop: 30 },
  waitList: { height: 130, marginTop: spacing.ms },
});
