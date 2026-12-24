import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { BalanceChainDetails, VerificationFinding, VerificationReport } from '../types';
import { Card } from './Card';
import { cardFlowCopy, cardSummaryCopy, descriptionCopy, rowAccountingCopy, type CheckCopy } from './verificationCopy';
import { isSameDayOrderOnly, NO_FLAGGED_ROWS, ROW_FLAG_LABEL, type FlaggedRows } from './verificationFlags';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { spacing, useTheme, type Palette } from '../theme';

/**
 * Phase 5 (Low-Priority Polish). Mobile counterpart to frontend/src/components/VerificationPanel.tsx
 * -- see that file's own doc comment for why this exists: "127 transactions parsed" says the
 * parser produced a result, not that the result is right, and this is where a comparison against
 * the statement's own arithmetic becomes visible rather than silently assumed.
 *
 * A reduced port, not a full one. Web renders per-rule discrepancy/comparison TABLES (row-by-row
 * balance mismatches, printed-vs-parsed totals) inside each expanded finding; this shows the same
 * curated summary SENTENCE each rule already computes, but not the table beneath it. The trust
 * signal this exists for -- "was this checked, and does it look right" -- is carried entirely by
 * the collapsed header line (reliabilityStatus) and each finding's outcome/summary; the tables are
 * genuinely additional depth for someone auditing a discrepancy row-by-row; that level of detail
 * doesn't fit a phone screen well and isn't what a first mobile cut of this needs. Revisit if a
 * real user asks to see the itemized rows.
 *
 * `flagged` is the rows the list below this panel has marked (verificationFlags.ts). A sentence
 * pointing at those marks is shown only for rows the caller says are marked there. No row is ever
 * named by number: the cards carry none, and nobody should count down a phone list.
 */
export function VerificationPanel({
  verification,
  flagged = NO_FLAGGED_ROWS,
}: {
  verification: VerificationReport | null | undefined;
  flagged?: FlaggedRows;
}) {
  const c = useTheme();
  // Open from the start for a damaged file, and only then. Rows may be missing from what the user is about
  // to confirm, so the warning must not wait behind a tap; every other report stays collapsed.
  const largeText = useLargeFontScale();
  const [expanded, setExpanded] = useState(
    () => verification?.findings?.some((f) => f.rule === 'CONTENT_INTEGRITY') ?? false,
  );

  // Null means verification never ran -- an older import, or a path that does not check. Saying
  // nothing is honest; a reassuring tick would claim a check that never happened.
  if (!verification) return null;

  const findings = verification.findings ?? [];
  if (findings.length === 0) return null;

  const notable = findings.filter((f) => f.outcome === 'WARNING' || f.outcome === 'FAILED');
  // Legacy fallback only, same reasoning as web's identical fallback -- used when the server never
  // computed reliabilityStatus (a report from before this field existed).
  const allClear = notable.length === 0 && findings.some((f) => f.outcome === 'VERIFIED');

  // Shown before anything is imported, so no verdict may say "Imported".
  const verdict = verification.reliabilityStatus === 'CLEAN'
    ? { icon: 'checkmark-circle' as const, color: c.successInk, text: 'No problems found' }
    : verification.reliabilityStatus === 'NEEDS_ATTENTION'
      ? { icon: 'alert-circle' as const, color: c.dangerInk, text: 'Needs attention' }
      : verification.reliabilityStatus === 'REVIEW_RECOMMENDED'
        // Deliberately not "review recommended" -- reads as something went wrong. This status
        // fires on OCR alone as often as on an actual finding, and most OCR reads are fine.
        ? { icon: 'alert-circle' as const, color: c.warningInk, text: 'Read, with notes' }
        : allClear
          ? { icon: 'checkmark-circle' as const, color: c.successInk, text: 'Running balances add up' }
          : notable.length > 0
            ? { icon: 'alert-circle' as const, color: c.warningInk, text: `${notable.length} ${notable.length === 1 ? 'finding' : 'findings'}` }
            : { icon: 'help-circle-outline' as const, color: c.muted, text: "Couldn't be checked" };

  return (
    <Card style={styles.card}>
      <Pressable
        onPress={() => setExpanded((open) => !open)}
        accessibilityRole="button"
        accessibilityLabel={`Statement checks, ${verdict.text}`}
        accessibilityState={{ expanded }}
        style={styles.header}
      >
        <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={15} color={c.muted} />
        {/* Side by side, large text left the title a column one or two letters wide. */}
        <View testID="checks-title" style={[styles.titleRow, largeText && styles.titleStacked]}>
          <Text style={[styles.title, !largeText && styles.titleFill, { color: c.ink }]}>Statement checks</Text>
          <View style={styles.verdict}>
            <Ionicons name={verdict.icon} size={14} color={verdict.color} />
            <Text style={[styles.verdictText, { color: verdict.color }]}>{verdict.text}</Text>
          </View>
        </View>
      </Pressable>

      {expanded ? (
        <View style={[styles.body, { borderTopColor: c.border }]}>
          {/* The one fact that explains a REVIEW_RECOMMENDED status when every finding below is
              otherwise clean -- OCR provenance lives on the report itself, not as a finding, so
              without this line an OCR-only "review recommended" verdict has nothing visible to
              point at. */}
          {verification.textSource === 'OCR' || verification.textSource === 'NATIVE_PLUS_OCR' ? (
            <Text style={[styles.ocrNote, { color: c.muted }]}>
              {verification.textSource === 'OCR'
                ? 'We read this statement from images of its pages, not from its text, so some letters or numbers may be wrong.'
                : 'We read part of this statement from images of its pages, not from its text, so some letters or numbers may be wrong.'}
            </Text>
          ) : null}
          {findings.map((finding, i) => (
            <Finding key={`${finding.rule}-${i}`} finding={finding} flagged={flagged} c={c} />
          ))}
        </View>
      ) : null}
    </Card>
  );
}

const OUTCOME_LABEL: Record<VerificationFinding['outcome'], string> = {
  VERIFIED: 'verified',
  WARNING: 'needs review',
  FAILED: 'did not add up',
  NOT_APPLICABLE: 'not applicable',
};

function outcomeColor(outcome: VerificationFinding['outcome'], c: Palette): string {
  if (outcome === 'VERIFIED') return c.success;
  if (outcome === 'WARNING') return c.warning;
  if (outcome === 'FAILED') return c.danger;
  return c.muted;
}

/**
 * Renders one finding by looking its rule up in a registry, rather than branching on the rule
 * name at each site that displays one -- same reasoning as the web version: a new backend
 * validator needs one entry here and nothing else.
 */
function Finding({ finding, flagged, c }: { finding: VerificationFinding; flagged: FlaggedRows; c: Palette }) {
  const renderer = RULE_RENDERERS[finding.rule];
  return (
    <View style={styles.finding}>
      <Text style={[styles.findingLabel, { color: c.ink }]}>
        {renderer?.label ?? finding.rule}
        {/* A balance warning the server found wholly explained by same-day order is not a problem
            to review: every amount and balance is right (spec 2026-11-09). Muted, not amber. */}
        <Text style={{ color: isSameDayOrderOnly(finding) ? c.muted : outcomeColor(finding.outcome, c), fontWeight: '400' }}>
          {' · '}{isSameDayOrderOnly(finding) ? 'same-day order differs' : OUTCOME_LABEL[finding.outcome]}
        </Text>
      </Text>
      {renderer ? (
        renderer.summary(finding, c, flagged)
      ) : (
        // A rule this build has no renderer for -- a newer backend, most likely. Naming it beats
        // hiding it or dumping raw JSON at the user.
        <Text style={[styles.findingBody, { color: c.muted }]}>
          This version of Fynora can't show the result of this check. Update the app to see it.
        </Text>
      )}
    </View>
  );
}

/** One entry per backend rule -- additive, same convention as web's RULE_RENDERERS. Each returns
 *  the curated summary SENTENCE only; see this file's own doc comment for why the itemized
 *  discrepancy/comparison tables web also renders are out of scope for a first mobile cut. */
const RULE_RENDERERS: Record<string, {
  label: string;
  summary: (f: VerificationFinding, c: Palette, flagged: FlaggedRows) => ReactNode;
}> = {
  // Reported only for a file the parser had to throw content away from -- see the backend's
  // ContentIntegrityValidator. Fixed copy rather than the server's sentence, so the wording is ours.
  CONTENT_INTEGRITY: {
    label: 'File check',
    summary: (finding, c) => {
      const pages = (finding.details as { damagedPages?: number[] })?.damagedPages ?? [];
      return (
        <Text style={[styles.findingBody, { color: c.muted }]}>
          Part of this file could not be read, so some transactions may be missing from this import.
          Download the statement again from your bank and import the new copy.
          {pages.length > 0 ? ` Affected: ${pages.length === 1 ? 'page' : 'pages'} ${pages.join(', ')}.` : ''}
        </Text>
      );
    },
  },
  BALANCE_CHAIN: {
    label: 'Running balance',
    summary: (finding, c, flagged) => {
      const d = finding.details as unknown as BalanceChainDetails;
      const discrepancyCount = d?.discrepancies?.length ?? 0;
      if (isSameDayOrderOnly(finding)) {
        // Spec 2026-11-09: the plain facts, nothing that reads as money missing.
        const marked = flagged.sameDayOrder ?? null;
        return (
          <>
            <Text style={[styles.findingBody, { color: c.muted }]}>
              Some transactions from the same day are listed in a different order from your bank's. In
              your bank's order, every running balance adds up.
            </Text>
            {marked !== null ? (
              <Text style={[styles.findingBody, { color: c.muted }]}>
                {`${marked.length === 1 ? 'That row is' : 'Those rows are'} marked "${ROW_FLAG_LABEL.sameDayOrder}" in the list below.`}
              </Text>
            ) : null}
          </>
        );
      }
      return (
        <>
          <Text style={[styles.findingBody, { color: c.muted }]}>
            Checked {d?.rowsChecked ?? 0} transaction(s) against the balance printed after each
            one.{' '}
            {d?.anchoredOnOpeningBalance
              ? 'We used the opening balance to check the first transaction too.'
              : "The statement shows no opening balance, so the first transaction couldn't be checked."}
            {discrepancyCount > 0
              ? ` ${discrepancyCount} ${discrepancyCount === 1 ? 'row' : 'rows'} didn't match.`
              : ''}
          </Text>
          {/* Only when the list has marked every one of them -- see verificationFlags.ts. */}
          {flagged.balance !== null ? (
            <Text style={[styles.findingBody, { color: c.warningInk }]}>
              {`${discrepancyCount === 1 ? 'That row is' : 'Those rows are'} marked "${ROW_FLAG_LABEL.balance}" in the list below.`}
            </Text>
          ) : null}
        </>
      );
    },
  },
  STATEMENT_TOTALS: {
    label: 'Statement totals',
    summary: (finding, c) => {
      const d = finding.details as { reason?: string; explanation?: string };
      return (
        <Text style={[styles.findingBody, { color: c.muted }]}>
          {d?.reason ?? d?.explanation ?? "Compared the statement's opening balance, credits and debits against its own stated closing balance."}
        </Text>
      );
    },
  },
  SUMMARY_TOTALS: {
    label: "The bank's own totals",
    summary: (finding, c) => {
      const d = finding.details as { reason?: string; explanation?: string };
      return (
        <Text style={[styles.findingBody, { color: c.muted }]}>
          {d?.reason ?? d?.explanation ?? "Compared against the totals printed on the statement itself."}
        </Text>
      );
    },
  },
  COLUMN_AMBIGUITY: {
    label: 'Transactions that could be read two ways',
    summary: (finding, c) => {
      const d = finding.details as { reason?: string; explanation?: string; ambiguousRows?: number };
      const count = d?.ambiguousRows ?? 0;
      return (
        <Text style={[styles.findingBody, { color: c.muted }]}>
          {d?.reason ?? d?.explanation
            ?? (count > 0
              ? `In ${count} row(s), the statement didn't clearly show the amount or whether money came in or went out.`
              : 'For every transaction we read, the statement showed the amount and whether money came in or went out.')}
        </Text>
      );
    },
  },
  // The rest word themselves through verificationCopy -- see that file for why they cannot show
  // the server's own sentences. Web adds figures beneath the two card checks; this shows the sentences.
  ROW_ACCOUNTING: {
    label: 'Lines outside the transaction table',
    summary: (finding, c) => copySummary(rowAccountingCopy(finding), finding, c),
  },
  DESCRIPTION_CORRUPTION: {
    label: 'Transaction descriptions',
    summary: (finding, c, flagged) =>
      copySummary(descriptionCopy(finding, flagged.description !== null), finding, c),
  },
  CREDIT_CARD_STATEMENT_TOTALS: {
    label: 'Card statement summary',
    summary: (finding, c) => copySummary(cardSummaryCopy(finding), finding, c),
  },
  CREDIT_CARD_FLOW_RECONCILIATION: {
    label: 'Card purchases and payments',
    summary: (finding, c) => copySummary(cardFlowCopy(finding), finding, c),
  },
};

/** The note is what the finding means for the person importing, so when the check found something
 *  to look at it takes the warning ink rather than the muted ink of the sentence it follows. */
function copySummary(copy: CheckCopy, finding: VerificationFinding, c: Palette): ReactNode {
  const disagrees = finding.outcome === 'WARNING' || finding.outcome === 'FAILED';
  return (
    <>
      <Text style={[styles.findingBody, { color: c.muted }]}>{copy.body}</Text>
      {copy.note ? (
        <Text style={[styles.findingBody, { color: disagrees ? c.warningInk : c.muted }]}>
          {copy.note}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  titleRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  titleStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  title: { fontSize: 14, fontWeight: '600' },
  titleFill: { flex: 1 },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  verdictText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  body: { gap: spacing.sm, marginTop: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  ocrNote: { fontSize: 12, lineHeight: 17 },
  finding: { gap: 2 },
  findingLabel: { fontSize: 13, fontWeight: '600' },
  findingBody: { fontSize: 12, lineHeight: 17 },
});
