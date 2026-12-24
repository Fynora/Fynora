import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { fmtDate, fmtForeignAmount, fmtStatementBalance } from '../../lib/format';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import type { DuplicateDecision } from '../../lib/importReview';
import { isUnconfirmedGuess } from '../../lib/importReview';
import { radius, spacing, useTheme } from '../../theme';
import { useGlassSurfaceStyle } from '../../components/GlassSurface';
import { ROW_FLAG_LABEL } from '../../components/verificationFlags';
import type { StagedRow } from '../../types';

/**
 * Track C/C3. `isUnconfirmedGuess` above already flags the sources with no real evidence behind
 * them ("Needs a look"); this is the other half -- naming the source for the sources that DO have
 * evidence, so a confident suggestion doesn't read as indistinguishable from a lucky keyword match.
 *
 * Deliberately not exported from lib/importReview.ts alongside isUnconfirmedGuess: that module is
 * kept diffable against frontend/src/lib/importReview.ts (its own doc comment), and this is a
 * mobile-only display string with no web counterpart to mirror, not a piece of review state.
 *
 * `'rule'` (the static keyword table -- CategorizationService's KEYWORD_MATCH) deliberately gets no
 * badge: it is the common, unremarkable path most rows take, and badging every row here would be
 * the noise "Needs a look" exists specifically to stand out from. `'default'`/`'structural_p2p'`
 * are handled by isUnconfirmedGuess above and never reach this function from a row worth labelling.
 */
function confidentSourceLabel(categorySource: StagedRow['categorySource']): string | null {
  switch (categorySource) {
    case 'learned': return 'Learned from you';
    case 'user_rule': return 'Your rule';
    case 'global_rule': return 'Community rule';
    // CategorizationService: FILE_PROVIDED is null-confidence by design (Transaction.decisionConfidence's
    // own comment) because it isn't a guess at all -- the statement itself named the category.
    case 'file': return 'From your statement';
    default: return null;
  }
}

/**
 * One staged transaction, awaiting review.
 *
 * The web app reviews these in a wide table with a column per field. That doesn't survive at phone
 * width -- it would either scroll horizontally (so you can't see the amount and the category at
 * once, which is the comparison being made) or shrink the text past readable. A card per row keeps
 * the decision self-contained: what it is, how much, whether it's included, what it'll be filed as.
 *
 * Memoised because a statement can stage hundreds of rows and toggling one must not re-render the
 * rest.
 */
interface Props {
  row: StagedRow;
  included: boolean;
  category: string;
  onToggleIncluded: () => void;
  onPressCategory: () => void;
  /** The verification panel says this row's balance did not follow from the row before it. */
  balanceFlagged?: boolean;
  /** The verification panel says this row's description may have picked up text from elsewhere on
   *  the page. The description is then shown in full: reading it is the whole point of the mark. */
  descriptionFlagged?: boolean;
  /** This row's balance disagreed only because same-day rows are listed out of the bank's order
   *  (spec 2026-11-09). Marked so the panel can point at it, but neutral: the row is right. */
  sameDayOrderFlagged?: boolean;
  /** What was answered for a possible duplicate, for its badge. The question itself is
   *  DuplicateQuestion; rows never questioned are `'import'` from the start. */
  decision: DuplicateDecision;
}

function StagedRowCardInner({
  row,
  included,
  category,
  onToggleIncluded,
  onPressCategory,
  balanceFlagged = false,
  descriptionFlagged = false,
  sameDayOrderFlagged = false,
  decision,
}: Props) {
  const c = useTheme();
  // Large text: one thing under another. Side by side, a name was cut to a few letters.
  const largeText = useLargeFontScale();
  // Glass fill/edge via the hook so the duplicate-warning border can override the edge colour.
  const glass = useGlassSurfaceStyle();
  // Faded means "left out".
  const faded = !included;
  // Mutually exclusive with isUnconfirmedGuess below by construction -- categorySource is one
  // value, so a row is never both an unconfirmed guess and a confidently-sourced one.
  const provenance = confidentSourceLabel(row.categorySource);
  const foreign = fmtForeignAmount(row.foreignCurrency, row.foreignAmount);

  const amount = (
    <View style={[styles.amountColumn, largeText && styles.amountUnder]}>
      <Text style={[styles.amount, { color: row.type === 'INCOME' ? c.successInk : c.dangerInk }]}>
        {row.type === 'INCOME' ? '+' : '-'}
        {fmtStatementBalance(Math.abs(row.amount))}
      </Text>
      {foreign ? <Text style={[styles.foreignAmount, { color: c.mutedInk }]}>{foreign}</Text> : null}
    </View>
  );

  return (
    <View
      // Glass via the hook rather than <GlassSurface>: a likely duplicate keeps its warning-coloured
      // border, which GlassSurface's own edge colour would otherwise paint over.
      style={[
        styles.card,
        glass,
        { borderColor: row.likelyDuplicate ? c.warning : glass.borderColor },
      ]}
    >
      <View style={[styles.topRow, faded && styles.excluded]}>
        <Pressable
          onPress={onToggleIncluded}
          // 24x24 checkbox + hitSlop 10 on every side = 44x44 effective touch target (WCAG
          // 2.5.5 / HIG minimum) without growing the checkbox's own visible size.
          hitSlop={10}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: included }}
          accessibilityLabel={`Include ${row.description || 'this transaction'}`}
          style={[
            styles.checkbox,
            { borderColor: included ? c.primary : c.border, backgroundColor: included ? c.primary : 'transparent' },
          ]}
        >
          {included ? <Text style={[styles.tick, { color: c.onPrimary }]}>✓</Text> : null}
        </Pressable>

        <View style={styles.main}>
          <Text style={[styles.description, { color: c.ink }]} numberOfLines={descriptionFlagged || largeText ? undefined : 2}>
            {row.description || 'Transaction'}
          </Text>
          <Text style={[styles.date, { color: c.mutedInk }]}>{fmtDate(row.date) ?? row.date}</Text>
          {largeText ? amount : null}
        </View>

        {largeText ? null : amount}
      </View>

      <View style={[styles.bottomRow, faded && styles.excluded]}>
        <Pressable
          onPress={onPressCategory}
          accessibilityRole="button"
          accessibilityLabel={`Category: ${category}. Tap to change.`}
          style={[styles.categoryChip, { borderColor: c.border, backgroundColor: c.primaryLight }]}
        >
          <Text style={[styles.categoryText, { color: c.primary }]} numberOfLines={1}>
            {category}
          </Text>
        </Pressable>

        {/* The engine says where each suggestion came from; an unconfirmed guess is one it had no
            real evidence for -- "default" (no idea, filed under Other) or a structural
            person-to-person detection. Worth surfacing, because those are the rows actually worth a
            human look. See importReview.isUnconfirmedGuess. */}
        {isUnconfirmedGuess(row.categorySource) ? (
          <Text style={[styles.badge, { color: c.muted, backgroundColor: c.bg /* glass-exempt: badge/match box inside a glass card; opaque bg is its contrast against the card */ }]}>Needs review</Text>
        ) : null}

        {/* Track C/C3: the confident half of the same provenance -- see confidentSourceLabel's own
            comment for why 'rule' (the common case) stays unbadged. */}
        {provenance ? (
          <Text style={[styles.badge, { color: c.muted, backgroundColor: c.bg /* glass-exempt: badge/match box inside a glass card; opaque bg is its contrast against the card */ }]}>{provenance}</Text>
        ) : null}

        {/* A fact the statement printed (its own "International Transactions" heading), not a
            judgement about the row -- so it reads like the provenance badges, not like a warning. */}
        {row.international ? (
          <Text style={[styles.badge, { color: c.muted, backgroundColor: c.bg /* glass-exempt: badge/match box inside a glass card; opaque bg is its contrast against the card */ }]}>International</Text>
        ) : null}

        {/* The two things the verification panel can say about one row. Same wording as the panel
            quotes, from one constant, so the sentence and the mark cannot drift apart. */}
        {balanceFlagged ? (
          <Text style={[styles.badge, { color: c.warningInk, backgroundColor: c.warningBg }]}>
            {ROW_FLAG_LABEL.balance}
          </Text>
        ) : null}
        {descriptionFlagged ? (
          <Text style={[styles.badge, { color: c.warningInk, backgroundColor: c.warningBg }]}>
            {ROW_FLAG_LABEL.description}
          </Text>
        ) : null}
        {sameDayOrderFlagged ? (
          <Text style={[styles.badge, { color: c.muted, backgroundColor: c.bg /* glass-exempt: badge inside a glass card, same as International */ }]}>
            {ROW_FLAG_LABEL.sameDayOrder}
          </Text>
        ) : null}

        {row.likelyDuplicate ? (
          <Text style={[styles.badge, { color: c.warningInk, backgroundColor: c.warningBg }]}>
            {decision === 'import'
              ? 'Possible duplicate — importing'
              : decision === 'skip'
                ? 'Possible duplicate — skipped'
                : 'Possible duplicate'}
          </Text>
        ) : null}
      </View>

    </View>
  );
}

export const StagedRowCard = memo(StagedRowCardInner);

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: spacing.sm,
  },
  excluded: { opacity: 0.45 },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  tick: { fontSize: 14, fontWeight: '700', lineHeight: 16 },
  main: { flex: 1 },
  description: { fontSize: 14, fontWeight: '500' },
  date: { fontSize: 11, marginTop: 2 },
  amount: { fontSize: 14, fontWeight: '700' },
  amountColumn: { alignItems: 'flex-end' },
  foreignAmount: { fontSize: 11, marginTop: 2 },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    marginLeft: 34,
    flexWrap: 'wrap',
  },
  categoryChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    minHeight: 32,
    justifyContent: 'center',
    maxWidth: '60%',
  },
  categoryText: { fontSize: 12, fontWeight: '600' },
  badge: {
    fontSize: 10,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  // Large text (see largeText above).
  amountUnder: { alignItems: 'flex-start', marginTop: 2 },
});
