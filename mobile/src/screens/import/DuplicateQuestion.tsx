import type { Ref } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInstance } from 'react-native';
import { useGlassSurfaceStyle } from '../../components/GlassSurface';
import { ROW_FLAG_LABEL } from '../../components/verificationFlags';
import { fmtDate, fmtForeignAmount, fmtStatementBalance } from '../../lib/format';
import type { DuplicateDecision } from '../../lib/importReview';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { radius, spacing, useTheme } from '../../theme';
import type { DuplicateMatch, StagedRow } from '../../types';

/** One of the two payments being compared. */
function Side({ label, description, type, amount, meta, foreign }: {
  label: string;
  description: string;
  type: 'INCOME' | 'EXPENSE' | null;
  amount: number;
  meta: string;
  foreign?: string | null;
}) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const income = type === 'INCOME';
  return (
    <View style={[styles.side, { backgroundColor: c.bg /* glass-exempt: box inside a glass card; opaque bg is its contrast against the card */, borderColor: c.border }]}>
      <Text style={[styles.sideLabel, { color: c.mutedInk }]}>{label}</Text>
      <View style={[styles.sideLine, largeText && styles.stacked]}>
        <Text style={[styles.sideText, largeText && styles.ownHeight, { color: c.ink }]}>{description || 'Transaction'}</Text>
        <View style={largeText ? null : styles.amounts}>
          <Text style={[styles.sideAmount, { color: income ? c.successInk : c.dangerInk }]}>
            {income ? '+' : '-'}{fmtStatementBalance(Math.abs(amount))}
          </Text>
          {foreign ? <Text style={[styles.meta, { color: c.mutedInk }]}>{foreign}</Text> : null}
        </View>
      </View>
      <Text style={[styles.meta, { color: c.mutedInk }]}>{meta}</Text>
    </View>
  );
}

/**
 * A possible duplicate on the Import check step: the payment in the statement and the one already in
 * Fynora, one above the other, and the question about them.
 */
export function DuplicateQuestion({ row, match, accountName, balanceFlagged, descriptionFlagged, onDecide, titleRef }: {
  row: StagedRow;
  match: DuplicateMatch;
  /** The account the existing payment is in, when it is known. */
  accountName: string | null;
  balanceFlagged: boolean;
  descriptionFlagged: boolean;
  onDecide: (decision: DuplicateDecision) => void;
  titleRef?: Ref<TextInstance>;
}) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  const glass = useGlassSurfaceStyle();
  const name = row.description || 'this transaction';
  const existingDate = fmtDate(match.existingDate) ?? match.existingDate;
  const marks: string[] = [];
  if (balanceFlagged) marks.push(ROW_FLAG_LABEL.balance);
  if (descriptionFlagged) marks.push(ROW_FLAG_LABEL.description);

  return (
    <View testID="duplicate-question" style={[styles.card, glass, { borderColor: c.warning }]}>
      <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>Is this the same payment?</Text>
      <Side
        label="In this statement"
        description={row.description}
        type={row.type}
        amount={row.amount}
        meta={fmtDate(row.date) ?? row.date}
        foreign={fmtForeignAmount(row.foreignCurrency, row.foreignAmount)}
      />
      <Side
        label={match.matchCount > 1 ? `Already in Fynora (${match.matchCount} matches)` : 'Already in Fynora'}
        description={match.existingDescription}
        type={match.existingType}
        amount={match.existingAmount}
        meta={accountName ? `${existingDate}, ${accountName}` : existingDate}
      />
      {/* An exact match is plain from the two boxes. Any other kind says why it was matched. */}
      {match.confidence !== 'EXACT' ? <Text style={[styles.reason, { color: c.warningInk }]}>{match.reason}</Text> : null}
      {marks.map((mark) => (
        <Text key={mark} style={[styles.reason, { color: c.warningInk }]}>{mark}</Text>
      ))}
      <View style={[styles.actions, largeText && styles.stacked]}>
        <Answer label="Same, skip it" name={name} onPress={() => onDecide('skip')} />
        <Answer label="Different, import" name={name} onPress={() => onDecide('import')} />
      </View>
    </View>
  );
}

// Two answers of equal weight: neither is the one Fynora would rather have.
function Answer({ label, name, onPress }: { label: string; name: string; onPress: () => void }) {
  const c = useTheme();
  const largeText = useLargeFontScale();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${name}`}
      style={[styles.answer, largeText && styles.ownHeight, { borderColor: c.primary }]}
    >
      <Text style={[styles.answerText, { color: c.primary }]}>{label}</Text>
    </Pressable>
  );
}

/** A possible duplicate once answered: one line saying what will happen, and a way back. */
export function AnsweredDuplicate({ row, included, category, similarUnresolved, onUndo, onPressCategory, onApplyToSimilar }: {
  row: StagedRow;
  included: boolean;
  category: string;
  /** Other open questions with this description; zero hides the offer to answer them the same way. */
  similarUnresolved: number;
  onUndo: () => void;
  onPressCategory: () => void;
  onApplyToSimilar: () => void;
}) {
  const c = useTheme();
  const glass = useGlassSurfaceStyle();
  const name = row.description || 'Transaction';
  return (
    <View testID="duplicate-answered" style={[styles.card, styles.answered, glass]}>
      <View style={styles.answeredLine}>
        <Text style={[styles.answeredText, { color: c.mutedInk }]}>{`${name}: ${included ? 'will be imported' : 'skipped'}`}</Text>
        <Pressable onPress={onUndo} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Undo: ${name}`} style={styles.lineAction}>
          <Text style={[styles.answerText, { color: c.primary }]}>Undo</Text>
        </Pressable>
      </View>
      {included ? (
        <Pressable
          onPress={onPressCategory}
          accessibilityRole="button"
          accessibilityLabel={`Category: ${category}. Tap to change.`}
          style={styles.lineAction}
        >
          <Text style={[styles.answerText, { color: c.primary }]}>{`Category: ${category}`}</Text>
        </Pressable>
      ) : null}
      {similarUnresolved > 0 ? (
        <Pressable
          onPress={onApplyToSimilar}
          accessibilityRole="button"
          accessibilityLabel={`Apply this answer to ${similarUnresolved} matching transaction${similarUnresolved === 1 ? '' : 's'}`}
          style={styles.lineAction}
        >
          <Text style={[styles.answerText, { color: c.primary }]}>
            {`Apply to ${similarUnresolved} matching transaction${similarUnresolved === 1 ? '' : 's'}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius.md, padding: 12, marginBottom: spacing.sm, gap: spacing.sm },
  title: { fontSize: 15, fontWeight: '700' },
  side: { borderWidth: 1, borderRadius: radius.md, padding: 10, gap: 4 },
  sideLabel: { fontSize: 12, fontWeight: '600' },
  sideLine: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  sideText: { flex: 1, fontSize: 14, fontWeight: '500' },
  sideAmount: { fontSize: 14, fontWeight: '700' },
  amounts: { alignItems: 'flex-end' },
  meta: { fontSize: 12 },
  reason: { fontSize: 12, fontWeight: '500' },
  actions: { flexDirection: 'row', gap: 8 },
  // 44pt is the Human Interface Guidelines minimum tap target, and these two decide whether a
  // transaction enters someone's ledger -- not a control to make small.
  answer: {
    flex: 1, borderWidth: 1, borderRadius: radius.md, minHeight: 44, paddingHorizontal: spacing.xs,
    alignItems: 'center', justifyContent: 'center',
  },
  answerText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  answered: { paddingVertical: 0, gap: 0 },
  answeredLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  answeredText: { flex: 1, fontSize: 13, lineHeight: 18, paddingVertical: spacing.xs },
  lineAction: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  // Large text: one thing under another, so nothing breaks mid-word.
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  ownHeight: { flex: 0 },
});
