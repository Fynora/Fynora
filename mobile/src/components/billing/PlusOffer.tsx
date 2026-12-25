import { Platform, StyleSheet, Text, View } from 'react-native';
import { LIST_PRICES, money, planNameOf, PLUS_ADDS } from '../../lib/billingStatus';
import { isPlanVisible } from '../../lib/planDisplay';
import { usePlusOffer } from '../../lib/planOffer';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';
import { Card } from '../Card';

export type PlanForSale = 'PLUS' | 'PREMIUM';
const FOR_SALE: PlanForSale[] = ['PLUS', 'PREMIUM'];

/** What Plus adds to Free, and the button that buys it. Shown only to someone on Free. */
export function PlusOffer({ buying, disabled, onBuy }: {
  /** The plan whose purchase is under way. */
  buying: PlanForSale | null;
  disabled: boolean;
  onBuy: (plan: PlanForSale) => void;
}) {
  const c = useTheme();
  const large = useLargeFontScale();
  const cell = [typography.bodyS, styles.cell];
  return (
    <View>
      <Text accessibilityRole="header" style={[typography.cardTitle, styles.heading, { color: c.ink }]}>What Plus adds</Text>
      <Card style={styles.card}>
        {large ? null : (
          // Each row says "Free" and "Plus" itself to a screen reader.
          <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.label} />
            <Text style={[typography.labelM, styles.cell, { color: c.ink }]}>Free</Text>
            <Text style={[typography.labelM, styles.cell, { color: c.ink }]}>Plus</Text>
          </View>
        )}
        {PLUS_ADDS.map((row) => (
          <View
            key={row.label} accessible accessibilityLabel={`${row.label}. Free: ${row.free}. Plus: ${row.plus}.`}
            style={[styles.row, styles.divided, { borderTopColor: c.border }, large && styles.stacked]}
          >
            <Text style={[typography.bodyS, styles.label, { color: c.muted }]}>{row.label}</Text>
            <Text style={[cell, large && styles.wide, { color: c.ink }]}>{large ? `Free: ${row.free}` : row.free}</Text>
            <Text style={[typography.labelS, styles.cell, large && styles.wide, { color: c.ink }]}>{large ? `Plus: ${row.plus}` : row.plus}</Text>
          </View>
        ))}
        {FOR_SALE.filter(isPlanVisible).map((plan) => (
          <Buy key={plan} plan={plan} busy={buying === plan} disabled={disabled} onBuy={onBuy} />
        ))}
      </Card>
      <Text style={[typography.bodyS, styles.both, { color: c.muted }]}>
        Imports, categories, budgets, goals and standard reports are on both plans.
      </Text>
    </View>
  );
}

function Buy({ plan, busy, disabled, onBuy }: { plan: PlanForSale; busy: boolean; disabled: boolean; onBuy: (plan: PlanForSale) => void }) {
  const c = useTheme();
  // Play's own first-month price, only when Play would charge it to this customer (usePlusOffer). The
  // button buys that same option, so the price shown is the one paid.
  const plusOffer = usePlusOffer();
  const offer = plan === 'PLUS' ? plusOffer : null;
  const amount = offer?.offerPrice ?? money(LIST_PRICES[plan].MONTHLY);
  const id = plan.toLowerCase();
  return (
    <View style={[styles.buy, styles.divided, { borderTopColor: c.border }]}>
      {plan === 'PLUS' ? null : <Text style={[typography.labelM, { color: c.ink }]}>{planNameOf(plan)}</Text>}
      {offer?.label ? (
        <Text testID={`plan-offer-${id}`} style={[typography.labelS, styles.badge, { color: c.warningInk, backgroundColor: c.warningBg }]}>
          {offer.lastDay ? `${offer.label} · ends ${offer.lastDay}` : offer.label}
        </Text>
      ) : null}
      <Text testID={`plan-price-${id}`} style={[typography.bodyM, { color: c.muted }]}>
        <Text style={[typography.numberL, { color: c.ink }]}>{amount}</Text>
        {offer ? ' for your first month' : ' a month'}
      </Text>
      <Text style={[typography.bodyS, { color: c.muted }]}>
        {offer ? `Then ${offer.regularPrice} a month, until you cancel.` : 'Renews every month until you cancel.'}
        {Platform.OS === 'ios' ? ' You pay through the App Store.' : ' You pay through Google Play.'}
      </Text>
      <View style={styles.button}>
        <Button label={`Get ${planNameOf(plan)} for ${amount}`} loading={busy} disabled={disabled} onPress={() => onBuy(plan)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: spacing.sm },
  card: { padding: 0 },
  row: { flexDirection: 'row', gap: spacing.ms, paddingHorizontal: spacing.md, paddingVertical: spacing.ms },
  stacked: { flexDirection: 'column', gap: spacing.xs },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  label: { flex: 1.2 },
  cell: { flex: 1 },
  wide: { flex: 0 },
  buy: { padding: spacing.md, gap: spacing.xs },
  badge: { alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: 4, overflow: 'hidden' },
  button: { marginTop: spacing.sm },
  both: { marginTop: spacing.sm },
});
