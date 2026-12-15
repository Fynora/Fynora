import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReportData, WhoAmount } from '../../api/endpoints';
import { colorHexFor } from '../../lib/categoryIcons';
import { fmtCurrency } from '../../lib/format';
import { spacing, typography, useTheme } from '../../theme';
import { SectionHeading } from '../Card';
import { DashboardCard } from '../dashboard/DashboardCard';

/** The parts in the order the server sends them, each with its label and theme colour token. */
const PARTS: { type: string; label: string; color: string | null }[] = [
  { type: 'PERSON', label: 'People', color: 'purple' },
  { type: 'BUSINESS', label: 'Shops', color: 'teal' },
  { type: 'FINANCIAL_INSTITUTION', label: 'Banks', color: 'orange' },
  { type: 'GOVERNMENT', label: 'Government', color: 'blue' },
  { type: 'UNKNOWN', label: 'Not sure', color: null },
];

/** At or above this share of the month's money, "Not sure" turns the card into a next step. */
const MOSTLY_UNKNOWN = 0.5;

interface Part { type: string; label: string; color: string | null; amount: number; share: number }

/** The server's parts in display order; a type this build does not know is counted as Not sure. */
function partsOf(whoYouPaid: WhoAmount[]): { parts: Part[]; total: number } {
  const known = new Set(PARTS.map((p) => p.type));
  const amounts = new Map<string, number>();
  for (const w of whoYouPaid) {
    const type = known.has(w.type) ? w.type : 'UNKNOWN';
    amounts.set(type, (amounts.get(type) ?? 0) + w.amount);
  }
  const total = [...amounts.values()].reduce((a, b) => a + b, 0);
  const parts = PARTS
    .filter((p) => (amounts.get(p.type) ?? 0) > 0)
    .map((p) => {
      const amount = amounts.get(p.type) ?? 0;
      return { ...p, amount, share: total > 0 ? amount / total : 0 };
    });
  return { parts, total };
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

/**
 * "Who you paid" (who-is-this design, section 9.1) -- the web's WhoYouPaid card, under the category
 * card: one split bar, a legend, and "Tell us who" for payees not known yet.
 */
export function WhoYouPaid({ report, onTellUsWho }: { report: ReportData; onTellUsWho: () => void }) {
  const c = useTheme();
  const { parts, total } = partsOf(report.whoYouPaid ?? []);
  if (total <= 0) return null;
  const unknownPayees = report.unknownPayees ?? 0;
  const notSure = parts.find((p) => p.type === 'UNKNOWN')?.share ?? 0;
  const mostlyUnknown = notSure >= MOSTLY_UNKNOWN;
  const payees = (n: number) => `${n} ${n === 1 ? 'payee' : 'payees'}`;
  const swatch = (p: Part) => (p.color ? colorHexFor(p.color) : c.border);

  const button = (label: string) => (
    <Pressable onPress={onTellUsWho} accessibilityRole="button" accessibilityLabel={label}
      style={[styles.button, { borderColor: c.border }]}>
      <Text style={[styles.buttonText, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );

  return (
    <DashboardCard>
      <View style={styles.header}>
        <SectionHeading title="Who you paid" />
        <Text style={[typography.caption, { color: c.mutedInk }]}>{fmtCurrency(total)} out</Text>
      </View>
      <View accessible accessibilityRole="image"
        accessibilityLabel={parts.map((p) => `${p.label} ${pct(p.share)}`).join(', ')} style={styles.bar}>
        {parts.map((p) => (
          <View key={p.type} style={{ flex: p.share, backgroundColor: swatch(p) }} />
        ))}
      </View>
      {mostlyUnknown ? (
        <View>
          <Text style={[styles.body, { color: c.ink }]}>Fynora can't tell yet who got most of this month's money.</Text>
          {unknownPayees > 0 ? (
            <>
              <Text style={[typography.caption, { color: c.mutedInk }]}>
                {payees(unknownPayees)} you pay often aren't known yet. You can tell us who they are.
              </Text>
              {button('Tell us who they are')}
            </>
          ) : null}
        </View>
      ) : (
        <>
          {parts.map((p) => {
            const tone = p.type === 'UNKNOWN' ? c.mutedInk : c.ink;
            return (
              <View key={p.type} style={styles.row}>
                <View style={[styles.dot, { backgroundColor: swatch(p) }]} />
                <Text style={[styles.label, { color: tone }]}>{p.label}</Text>
                <Text style={[styles.amount, { color: tone }]}>{fmtCurrency(p.amount)}</Text>
                <Text style={[styles.share, { color: c.mutedInk }]}>{pct(p.share)}</Text>
              </View>
            );
          })}
          {unknownPayees > 0 ? (
            <View style={[styles.footer, { borderTopColor: c.border }]}>
              <Text style={[typography.caption, styles.footerText, { color: c.mutedInk }]}>
                {payees(unknownPayees)} not known yet
              </Text>
              {button('Tell us who')}
            </View>
          ) : null}
        </>
      )}
    </DashboardCard>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  bar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 2, marginTop: spacing.sm, marginBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  dot: { width: 10, height: 10, borderRadius: 3 },
  label: { flex: 1, fontSize: 14 },
  amount: { fontSize: 14, fontVariant: ['tabular-nums'] },
  share: { width: 40, textAlign: 'right', fontSize: 12, fontVariant: ['tabular-nums'] },
  body: { fontSize: 14, marginBottom: 4 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.sm, paddingTop: spacing.sm, gap: spacing.sm },
  footerText: { flexShrink: 1 },
  // At least 44pt tall, the smallest comfortable touch target.
  button: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginTop: spacing.xs },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
