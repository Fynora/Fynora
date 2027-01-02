import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { peopleApi, transactionsApi, type CategoryOption } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { CountsAsSection } from '../../components/CountsAsSection';
import { CounterpartyChangeRow } from '../../components/CounterpartyChangeRow';
import { HeroText } from '../../components/moneyFlow/HeroText';
import { HeroPanel } from '../../components/moneyFlow/MoneyFlowHero';
import { PayeeJoinPicker } from '../../components/people/PayeeJoinPicker';
import { PeopleTransactionSection } from '../../components/people/PeopleTransactionSection';
import { RefundDetails } from '../../components/RefundDetails';
import { FaceBody, Line, QuietButton, TextLink, useStacked } from '../../components/sheet/SheetParts';
import { formatDate } from '../../lib/calendar';
import { fmtForeignAmount } from '../../lib/format';
import { rowTitle } from '../../lib/ledgerRows';
import { KINDS } from '../../lib/ledgerWords';
import { exactPaise } from '../../lib/rupees';
import { WHOLE_AMOUNT } from '../../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { RefundPurchase, Transaction, TransactionExplanation } from '../../types';
import { BankFacts } from './BankFacts';
import { Evidence, Part } from './Parts';
import { PayeeHistory } from './PayeeHistory';
import { PayeeMark } from './PaymentRow';
import type { PaymentTools } from './paymentTools';

export interface DetailsLinks {
  deleting: boolean;
  onDelete: () => void;
  onSeeAll: () => void;
  /** Undefined while Ask Fyn has no ready answers. */
  onAskFyn?: () => void;
  onSplit: () => void;
  onShareOfABill: () => void;
  /** A server too old to split a bill: pick whose money was a share of it. */
  onLinkShares: () => void;
  onOpenPerson: (personKey: string) => void;
  onOpenEvent: (eventId: string) => void;
  /** Rejects when the purchase could not be read. */
  onOpenPurchase: (purchase: RefundPurchase) => Promise<unknown>;
  /** "Yes" to the category it has. */
  onConfirmCategory: () => void;
}

/** One payment: what it was, what can be done with it, what it asks, and what is known about it. */
export function DetailsFace({ tools, accountName, category, share, why, links }: {
  tools: PaymentTools;
  accountName: string | undefined;
  category: CategoryOption | undefined;
  /** The person's own part of a shared bill. */
  share: number | undefined;
  why: UseQueryResult<TransactionExplanation>;
  links: DetailsLinks;
}) {
  const c = useTheme();
  const { payment: t, busy, go, changed } = tools;
  const title = rowTitle(t);
  const received = t.type === 'INCOME';
  const ordinary = t.reconciliationStatus === 'OK';
  // "Counts as" starts again after an answer about a refund, and with its choices open when they were asked for.
  const [counts, setCounts] = useState({ version: 0, picking: false });
  const split = useQuery({ queryKey: ['people', 'split', t.id], queryFn: () => peopleApi.billSplit(t.id), enabled: !received && ordinary, retry: false });

  const match = why.data?.reconciliation;
  const refund = why.data?.refund;
  async function refundChanged(latest?: Transaction) {
    changed(latest);
    await why.refetch();
    setCounts((now) => ({ version: now.version + 1, picking: false }));
  }

  return (
    <FaceBody>
      <View testID="payment-card">
        <HeroPanel>
          <View style={styles.card}>
            <PayeeMark transaction={t} size={52} />
            <View style={styles.names}>
              <HeroText type="cardTitle" tone="text">{title}</HeroText>
              <HeroText type="bodyS" tone="mid">
                {`${formatDate(t.date, { weekday: 'short' })}, ${formatDate(t.date, { day: 'numeric', month: 'long', year: 'numeric' })}${accountName ? `, ${accountName}` : ''}`}
              </HeroText>
            </View>
          </View>
          <HeroText type="numberL" tone={received ? 'in' : 'over'} {...WHOLE_AMOUNT}>{`${received ? '+' : '-'}${exactPaise(Math.abs(t.amount))}`}</HeroText>
          {t.international ? <HeroText type="bodyS" tone="mid">{[fmtForeignAmount(t.foreignCurrency, t.foreignAmount), 'International'].filter(Boolean).join(', ')}</HeroText> : null}
          {share === undefined ? null : <HeroText type="labelM" tone="text">{`Your share ${exactPaise(share)}`}</HeroText>}
        </HeroPanel>
      </View>

      <Actions>
        <Action icon="pencil-outline" label="Edit" disabled={busy} onPress={() => go('edit')} />
        {split.data?.canSplit ? <Action icon="people-outline" label="Split" disabled={busy} onPress={links.onSplit} /> : null}
        {ordinary ? <Action icon="swap-horizontal-outline" label="Transfer" disabled={busy} onPress={() => go('transfer')} /> : null}
        {t.reconciliationStatus === 'TRANSFER' ? (
          <Action
            icon="swap-horizontal-outline" label="Not a transfer" disabled={busy}
            onPress={() => void tools.run(async () => changed(await transactionsApi.unmarkTransfer(t.id)), "Couldn't change this. Try again.", 'ledger:unmark-transfer')}
          />
        ) : null}
        {links.onAskFyn && !received && ordinary && t.categoryId ? <Action icon="chatbubble-outline" label="Ask Fyn" disabled={busy} onPress={links.onAskFyn} /> : null}
      </Actions>

      {refund ? (
        <RefundDetails
          transactionId={t.id} date={t.date} refund={refund} disabled={busy} onOpenPurchase={links.onOpenPurchase} onChanged={refundChanged}
          onMoreChoices={() => setCounts((now) => ({ version: now.version + 1, picking: true }))}
        />
      ) : null}
      {t.pendingBankCorrection ? (
        <Part>
          <Text style={[typography.labelM, { color: c.ink }]}>The bank reported a different value for this payment.</Text>
          <TextLink label="See what changed" disabled={busy} onPress={() => go('correction')} />
        </Part>
      ) : null}
      {t.needsCategoryReview ? (
        <Part>
          {/* Without a category the server still names one, "Uncategorized": a Yes to that would make a category of it. */}
          <Text style={[typography.labelM, { color: c.ink }]}>{t.categoryId ? `Is ${t.categoryName} right for this payment?` : 'Which category is this payment?'}</Text>
          <View style={styles.answers}>
            {t.categoryId ? <Answer label="Yes" disabled={busy} onPress={links.onConfirmCategory} /> : null}
            <Answer label={t.categoryId ? 'Choose another' : 'Choose a category'} disabled={busy} onPress={() => go('category')} />
          </View>
        </Part>
      ) : null}
      {/* A refund that names its purchase says it better. */}
      {match && !refund?.purchase ? (
        <Part title={KINDS.find((k) => k.status === match.status)?.name}>
          <Text style={[typography.bodyM, { color: c.ink }]}>{match.summary}</Text>
          <Evidence lines={match.evidence} />
        </Part>
      ) : null}

      <Part title="Category">
        <View style={styles.category}>
          <CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={40} />
          <Text style={[typography.labelM, styles.name, { color: c.ink }]}>{t.categoryName || 'No category'}</Text>
          <TextLink label="Change" spoken="Change category" disabled={busy} onPress={() => go('category')} />
        </View>
        <TextLink label="Why this category?" disabled={busy} onPress={() => go('why')} />
      </Part>
      {received ? <Part><CountsAsSection key={counts.version} transactionId={t.id} startOpen={counts.picking} /></Part> : null}

      <PayeeHistory payment={t} title={title} disabled={busy} onSeeAll={links.onSeeAll} />
      <Part>
        <CounterpartyChangeRow
          transactionId={t.id} direction={t.type} counterpartyType={t.counterpartyType} relationship={t.relationship} setByCustomer={t.counterpartySetByCustomer ?? false}
        />
        <PayeeJoinPicker txnId={t.id} subject="payee" inSheet />
        <PeopleTransactionSection
          transaction={t} onShareOfABill={links.onShareOfABill} onSplit={links.onLinkShares} onSplitBill={links.onSplit}
          onOpenPerson={links.onOpenPerson} onOpenEvent={links.onOpenEvent} onChanged={changed}
        />
      </Part>

      <BankFacts payment={t} disabled={busy} />
      {t.notes || t.tags?.length ? (
        <Part>
          {t.notes ? <><Text style={[typography.bodyS, { color: c.mutedInk }]}>Notes</Text><Text selectable style={[typography.bodyM, { color: c.ink }]}>{t.notes}</Text></> : null}
          {t.tags?.length ? <Line label="Tags" value={t.tags.join(', ')} /> : null}
        </Part>
      ) : null}
      <QuietButton icon="trash-outline" label={links.deleting ? 'Deleting…' : 'Delete'} color={c.dangerInk} disabled={busy} onPress={links.onDelete} />
    </FaceBody>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  const stacked = useStacked();
  return <View style={stacked ? null : styles.actions}>{children}</View>;
}

/** A round button with its name under it. At big text it is a row, where its name has room. */
function Action({ icon, label, disabled, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; disabled: boolean; onPress: () => void }) {
  const c = useTheme();
  if (useStacked()) return <QuietButton icon={icon} label={label} disabled={disabled} onPress={onPress} />;
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.action, (pressed || disabled) && styles.off]}
    >
      <View style={[styles.round, { backgroundColor: withAlpha(c.ink, 0.07) }]}><Ionicons name={icon} size={20} color={c.ink} /></View>
      <Text style={[typography.bodyS, styles.under, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );
}

function Answer({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.answer, { backgroundColor: withAlpha(c.ink, 0.07) }, (pressed || disabled) && styles.off]}
    >
      <Text style={[typography.labelM, { color: c.ink }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.ms, marginBottom: spacing.sm },
  names: { flex: 1, minWidth: 160 },
  actions: { flexDirection: 'row', justifyContent: 'space-evenly' },
  action: { flex: 1, maxWidth: 110, alignItems: 'center', gap: spacing.xs },
  round: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  under: { textAlign: 'center' },
  off: { opacity: 0.45 },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  answer: { minHeight: 44, justifyContent: 'center', borderRadius: 22, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  category: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms },
  name: { flex: 1 },
});
