import { useMemo, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CategoryOption, TransactionSummary } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { HeroText } from '../../components/moneyFlow/HeroText';
import { HeroPanel } from '../../components/moneyFlow/MoneyFlowHero';
import { useStacked } from '../../components/sheet/SheetParts';
import { colorHexFor } from '../../lib/categoryIcons';
import { FLOW_TONES } from '../../lib/heroTones';
import { periodName, up, type LedgerView, type Period } from '../../lib/ledgerView';
import { rupees, signedRupees } from '../../lib/rupees';
import { AMOUNT_MAX_SCALE, WHOLE_AMOUNT } from '../../lib/useLargeFontScale';
import { onDark, topCategories } from '../../lib/summaryBars';
import { spacing } from '../../theme';
import { chartOf, type Chart } from './chart';
import { SummaryBars } from './SummaryBars';
import type { LedgerTotals } from './useLedgerTotals';

/** The dark card at the top: what the payments below add up to, when, and in which categories. */
export function SummaryCard({ view, totals, categories, onPeriod, onOpenDates, onCategory, onMoreCategories, onExplain }: {
  view: LedgerView;
  totals: Pick<LedgerTotals, 'figures' | 'bars' | 'failed' | 'retry'>;
  categories: CategoryOption[] | undefined;
  onPeriod: (period: Period) => void;
  onOpenDates: () => void;
  /** Undefined takes the category off. */
  onCategory: (id: string | undefined) => void;
  onMoreCategories: () => void;
  onExplain: () => void;
}) {
  const { figures, failed } = totals;
  const chart = useMemo(() => chartOf(view, totals.bars), [view, totals.bars]);
  const [grown, setGrown] = useState(false);
  const stacked = useStacked();
  const day = view.period.kind === 'day' ? view.period.day : null;
  const back = up(view.period);
  const byId = useMemo(() => new Map(categories?.map((c) => [c.id, c])), [categories]);

  const open = (period: string) => {
    if (chart.by === 'month') onPeriod({ kind: 'month', month: period });
    else if (period === day && back) onPeriod(back.to);
    else onPeriod({ kind: 'day', day: period });
  };

  const count = figures && !day ? (
    <HeroText type="bodyS" tone="soft" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={!stacked && styles.count}>
      {figures.count.toLocaleString('en-IN')} {figures.count === 1 ? 'payment' : 'payments'}
    </HeroText>
  ) : null;

  return (
    <HeroPanel>
      <View testID="summary-dates" style={styles.dates}>
        {back ? <HeroIcon icon="chevron-back" label={`Back to ${back.label}`} onPress={() => onPeriod(back.to)} style={styles.back} /> : null}
        <Pressable onPress={onOpenDates} accessibilityRole="button" accessibilityLabel={`${periodName(view.period)}. Choose dates`} style={styles.period}>
          <HeroText type="labelM" tone="text" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={styles.shrink}>{periodName(view.period)}</HeroText>
          <Ionicons name="chevron-down" size={16} color={FLOW_TONES.text} />
        </Pressable>
        {day ? <DayArrows day={day} chart={chart} onPeriod={onPeriod} /> : null}
        {stacked ? null : count}
        <HeroIcon icon="information-circle-outline" label="What is counted?" onPress={onExplain} style={styles.explain} />
      </View>
      {stacked ? count : null}

      {figures ? <Figures figures={figures} chart={chart} /> : null}
      {!figures && !failed ? (
        <View accessible accessibilityLabel="Loading the totals" style={styles.waiting}>
          <View style={[styles.wait, styles.waitFigure]} />
          <View style={[styles.wait, styles.waitBars]} />
        </View>
      ) : null}
      {failed ? (
        <Pressable onPress={totals.retry} accessibilityRole="button" style={styles.failed}>
          <HeroText accessibilityLiveRegion="polite">Couldn&apos;t load the totals. <HeroText type="labelM" tone="text" style={styles.link}>Try again.</HeroText></HeroText>
        </Pressable>
      ) : null}
      {figures && !totals.bars && !failed ? <View style={[styles.wait, styles.waitBars]} /> : null}
      {chart.bars.length ? (
        <SummaryBars
          bars={chart.bars} by={chart.by} out={chart.out} into={chart.into} chosen={day} grow={!grown} onGrown={() => setGrown(true)} onOpen={open}
          colour={(id) => { const own = byId.get(id); return own && onDark(colorHexFor(own.color)); }}
        />
      ) : null}
      {chart.out && figures ? <Where figures={figures} chosen={view.categoryId} byId={byId} onCategory={onCategory} onMore={onMoreCategories} /> : null}
    </HeroPanel>
  );
}

function HeroIcon({ icon, label, onPress, disabled = false, style }: {
  icon: ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; disabled?: boolean; style?: object;
}) {
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} hitSlop={{ top: 2, bottom: 2 }}
      style={({ pressed }) => [styles.icon, style, pressed && styles.pressed, disabled && styles.off]}
    >
      <Ionicons name={icon} size={20} color={FLOW_TONES.text} />
    </Pressable>
  );
}

/** To the days beside this one that have payments, inside its month. */
function DayArrows({ day, chart, onPeriod }: { day: string; chart: Chart; onPeriod: (period: Period) => void }) {
  const days = chart.bars.filter((b) => !b.empty).map((b) => b.period);
  const before = days.filter((d) => d < day).pop();
  const next = days.find((d) => d > day);
  const go = (to: string | undefined) => { if (to) onPeriod({ kind: 'day', day: to }); };
  return (
    <View style={styles.arrows}>
      <HeroIcon icon="chevron-back" label="Day before" onPress={() => go(before)} disabled={!before} />
      <HeroIcon icon="chevron-forward" label="Next day" onPress={() => go(next)} disabled={!next} />
    </View>
  );
}

function Figures({ figures, chart: { out, into } }: { figures: TransactionSummary; chart: Chart }) {
  const stacked = useStacked();
  return (
    <View testID="summary-figures" accessibilityLiveRegion="polite" style={[styles.figures, { flexDirection: stacked ? 'column' : 'row' }]}>
      <HeroText type="numberL" tone={out ? 'over' : 'in'} numberOfLines={1} adjustsFontSizeToFit style={styles.main}>
        {signedRupees(out ? figures.spending : figures.received)} <HeroText tone="soft">{out ? 'spent' : 'received'}</HeroText>
      </HeroText>
      {out && into ? (
        <View accessible accessibilityLabel={`Received ${signedRupees(figures.received)}`}>
          <HeroText type="bodyS" tone="soft" maxFontSizeMultiplier={AMOUNT_MAX_SCALE}>Received</HeroText>
          <HeroText type="numberS" tone="in" {...WHOLE_AMOUNT}>{signedRupees(figures.received)}</HeroText>
        </View>
      ) : null}
    </View>
  );
}

function Where({ figures, chosen, byId, onCategory, onMore }: {
  figures: TransactionSummary; chosen: string | undefined; byId: Map<string, CategoryOption>; onCategory: (id: string | undefined) => void; onMore: () => void;
}) {
  const { top, rest } = topCategories(figures);
  if (!top.length) return null;
  const whole = [...top, ...rest].reduce((all, c) => all + c.spending, 0);
  const shareOf = (amount: number) => {
    if (figures.spending <= 0) return null;
    const share = (amount / whole) * 100;
    return share < 1 ? 'under 1%' : `${Math.round(share)}%`;
  };
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.where} contentContainerStyle={styles.whereRow}>
      {(rest.length === 1 ? [...top, ...rest] : top).map(({ categoryId: id, spending }) => {
        const own = id ? byId.get(id) : undefined;
        const name = own?.name ?? (id ? 'Category' : 'No category');
        const share = shareOf(spending);
        const inside = (
          <>
            <CategoryTile icon={own?.icon ?? 'tag'} color={own?.color ?? 'gray'} size={32} onHero />
            <View>
              <HeroText type="bodyS" tone="soft">{name}</HeroText>
              <HeroText type="labelM" tone="text">{rupees(spending)}{share ? <HeroText type="bodyS" tone="soft"> {share}</HeroText> : null}</HeroText>
            </View>
          </>
        );
        const label = [name, rupees(spending), share].filter(Boolean).join(', ');
        if (!id) return <View key="none" accessible accessibilityLabel={label} style={styles.category}>{inside}</View>;
        const on = chosen === id;
        return (
          <Pressable
            key={id} onPress={() => onCategory(on ? undefined : id)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }}
            style={({ pressed }) => [styles.category, on && styles.chosen, pressed && styles.pressed]}
          >
            {inside}
          </Pressable>
        );
      })}
      {rest.length > 1 ? (
        <Pressable onPress={onMore} accessibilityRole="button" accessibilityLabel={`${rest.length} more categories`} style={({ pressed }) => [styles.category, styles.more, pressed && styles.pressed]}>
          <HeroText type="labelM" tone="text">{rest.length} more</HeroText>
          <Ionicons name="chevron-forward" size={14} color={FLOW_TONES.text} />
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  dates: { flexDirection: 'row', alignItems: 'center', minHeight: 48, marginTop: -spacing.ml },
  back: { marginLeft: -spacing.ms },
  period: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: 6, minHeight: 48, paddingRight: spacing.sm },
  shrink: { flexShrink: 1 },
  count: { marginLeft: spacing.xs, flexShrink: 1 },
  arrows: { flexDirection: 'row' },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  explain: { marginLeft: 'auto', marginRight: -spacing.ms },
  pressed: { opacity: 0.6 },
  off: { opacity: 0.35 },
  figures: { flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.ml, rowGap: spacing.xs },
  main: { maxWidth: '100%', fontSize: 32, lineHeight: 40 },
  failed: { minHeight: 48, justifyContent: 'center' },
  link: { textDecorationLine: 'underline' },
  waiting: { gap: spacing.ms },
  wait: { borderRadius: 6, backgroundColor: FLOW_TONES.wait },
  waitFigure: { width: '55%', height: 40 },
  waitBars: { height: 74 },
  // Out to the card's edges, so the row is seen to go on.
  where: { marginTop: spacing.xs, marginHorizontal: -spacing.ml, marginBottom: -spacing.sm },
  whereRow: { gap: 6, paddingHorizontal: spacing.ms },
  category: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.sm, borderRadius: 12 },
  chosen: { backgroundColor: FLOW_TONES.chosen },
  more: { gap: 4, paddingHorizontal: spacing.ms },
});
