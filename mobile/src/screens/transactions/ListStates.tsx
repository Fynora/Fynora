import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GlassSurface } from '../../components/GlassSurface';
import { SheetButton, TextLink } from '../../components/sheet/SheetParts';
import { SkeletonGroup, SkeletonTransactionRow } from '../../components/skeletons/Skeletons';
import { formatDate } from '../../lib/calendar';
import { datesOf, filtersOf, narrows, periodName, type LedgerView } from '../../lib/ledgerView';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Account } from '../../types';

/** Where the days' cards will be. */
export function ListLoading() {
  return (
    <GlassSurface variant="row" testID="ledger-state-card" style={styles.card}>
      <SkeletonGroup>{Array.from({ length: 8 }, (_, i) => <SkeletonTransactionRow key={i} />)}</SkeletonGroup>
    </GlassSurface>
  );
}

function State({ title, words, alert, children }: { title: string; words?: string; alert?: boolean; children: ReactNode }) {
  const c = useTheme();
  return (
    <GlassSurface variant="row" testID="ledger-state-card" style={[styles.card, styles.state]}>
      <View accessibilityLiveRegion={alert ? 'assertive' : 'polite'} style={styles.words}>
        <Text accessibilityRole="header" style={[typography.cardTitle, styles.centre, { color: c.ink }]}>{title}</Text>
        {words ? <Text style={[typography.bodyM, styles.centre, { color: c.mutedInk }]}>{words}</Text> : null}
      </View>
      {children}
    </GlassSurface>
  );
}

export function ListFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <State title="We couldn't load your transactions" words="Your saved data isn't affected." alert>
      <SheetButton main icon="refresh" label="Try again" onPress={onRetry} />
    </State>
  );
}

/** Under the rows that did load. */
export function MoreFailed({ onRetry }: { onRetry: () => void }) {
  const c = useTheme();
  return (
    <View style={styles.more}>
      <Text accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.mutedInk }]}>Couldn&apos;t load more payments.</Text>
      <TextLink label="Try again" onPress={onRetry} />
    </View>
  );
}

/** Why there is nothing here, and what to do about it. */
export function Nothing({ view, accounts, everyPayment, onImport, onClearSearch, onShowEverything }: {
  view: LedgerView;
  accounts: Account[];
  /** How many payments there are at all. Undefined: not known. */
  everyPayment: number | undefined;
  onImport: () => void; onClearSearch: () => void; onShowEverything: () => void;
}) {
  const toImport = <SheetButton main icon="cloud-upload-outline" label="Import a statement" onPress={onImport} />;
  if (everyPayment === 0 || Object.keys(filtersOf(view)).length === 0) {
    return <State title="No payments yet" words="Import a bank or card statement and your payments appear here.">{toImport}</State>;
  }
  const dates = periodName(view.period);
  if (view.q) {
    return (
      <State title={`Nothing found for “${view.q}”`} words={`Looked at ${view.period.kind === 'all' ? 'all dates' : dates}. Try a shorter word, the amount, or the bank reference.`}>
        <SheetButton main icon="close" label="Clear search" onPress={onClearSearch} />
      </State>
    );
  }
  const last = accounts.filter((a) => !view.accountId || a.id === view.accountId).flatMap((a) => a.lastStatementPeriodEnd ?? []).sort().pop();
  const from = datesOf(view.period).dateFrom;
  if (last && from && from > last) {
    return <State title={`No statement for ${dates}`} words={`The last one stops at ${formatDate(last)}. Import a newer one to see later payments.`}>{toImport}</State>;
  }
  return (
    <State title={narrows(view) ? 'No payments match these filters' : `No payments in ${dates}`} words={narrows(view) && view.period.kind !== 'all' ? `They may be outside ${dates}.` : undefined}>
      <SheetButton main icon="list" label="Show everything" onPress={onShowEverything} />
    </State>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xxl, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, marginTop: spacing.md },
  state: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  words: { gap: spacing.xs },
  centre: { textAlign: 'center' },
  more: { alignItems: 'center', paddingVertical: spacing.md },
});
