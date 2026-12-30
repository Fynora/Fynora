import { useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { accountsApi } from '../../api/endpoints';
import { FaceBody, Line, QuietButton, Said, SheetButton, TextLink } from '../../components/sheet/SheetParts';
import { monthBars } from '../../lib/accountMonths';
import { amountText, isOld, lastFour, limitUsed, sourceLine, unknownHelp } from '../../lib/accountWords';
import { isBalanceUnknown } from '../../lib/amountOwed';
import { formatDate, longMonth } from '../../lib/calendar';
import { transactionCount } from '../../lib/statementRows';
import { datesOf, isLive } from '../../lib/statementTimeline';
import { AMOUNT_MAX_SCALE } from '../../lib/useLargeFontScale';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account, StatementSummary } from '../../types';
import { BalanceChart } from './BalanceChart';

const TYPES: Record<Account['accountType'], string> = { SAVINGS: 'Bank account', CREDIT_CARD: 'Credit card', WALLET: 'Wallet', INVESTMENT: 'Investment' };
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

interface Statements {
  /** Null until they have loaded, and when they could not be. */
  statements: StatementSummary[] | null;
  statementsFailed: boolean;
  onRetryStatements: () => void;
}
interface Props extends Statements {
  account: Account;
  today: string;
  /** False while the sheet slides away, when the account may already be deleted. */
  live: boolean;
  deleting: boolean;
  /** Why it was not deleted. */
  problem: string | null;
  onImport: () => void;
  onTransactions: () => void;
  onStatements: () => void;
  onEnterBalance: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/** One account in full: its balance and where that comes from, its months, and what it leads to. */
export function DetailsFace({ account, today, live, deleting, problem, onImport, onTransactions, onStatements, onEnterBalance, onEdit, onDelete, ...statements }: Props) {
  const c = useTheme();
  const card = account.accountType === 'CREDIT_CARD';
  const unknown = isBalanceUnknown(account);
  const old = isOld(account, today);
  const used = limitUsed(account);
  const source = sourceLine(account);
  // Bank Sync keeps its own accounts up to date and the import refuses them, unless it has stopped working.
  const canImport = account.primarySource !== 'ACCOUNT_AGGREGATOR' || account.aaSyncStale;
  const small = [typography.bodyM, { color: c.mutedInk }];

  return (
    <FaceBody>
      {unknown ? (
        <>
          <View>
            <Text testID="balance" style={[typography.numberM, { color: c.ink }]}>{source}</Text>
            <Text style={small}>{unknownHelp(account)}</Text>
          </View>
          <SheetButton main icon="create-outline" label={card ? 'Enter the amount' : 'Enter the balance'} onPress={onEnterBalance} />
        </>
      ) : (
        <View>
          <Text testID="balance" maxFontSizeMultiplier={AMOUNT_MAX_SCALE} style={[typography.numberL, { color: c.ink }]}>
            {amountText(account)}{card && account.balance >= 0 ? <Text style={small}> owed</Text> : null}
          </Text>
          {source ? <Text testID="balance-source" style={small}>{source}</Text> : null}
        </View>
      )}
      {used !== null ? (
        <View>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.limit, { backgroundColor: withAlpha(c.ink, 0.12) }]}>
            <View testID="limit-used" style={[styles.used, { width: `${Math.min(100, used)}%`, backgroundColor: withAlpha(c.ink, 0.7) }]} />
          </View>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{Math.round(used)}% of the {rupees(account.creditLimit!)} limit</Text>
        </View>
      ) : null}
      {old ? (
        <View style={[styles.note, { backgroundColor: c.warningBg }]}>
          <Text testID="old-balance" style={[typography.bodyM, { color: c.ink }]}>
            <Text style={typography.labelM}>This balance is from {Number(account.balanceAsOf!.slice(8))} {longMonth(account.balanceAsOf!.slice(0, 7), true)}.</Text>
            {' '}It may have changed since.{canImport ? ' Import newer statements to bring it up to date.' : ''}
          </Text>
        </View>
      ) : null}

      <Months key={account.id} account={account} today={today} live={live} onImport={canImport ? onImport : null} {...statements} />

      {canImport ? <SheetButton main={old} icon="cloud-upload-outline" label="Import a statement" onPress={onImport} /> : null}
      {account.transactionsCount > 0 || account.statementsCount > 0 ? (
        <View>
          {account.transactionsCount > 0 ? <QuietButton leads icon="swap-horizontal-outline" label={transactionCount(account.transactionsCount)} onPress={onTransactions} /> : null}
          {account.statementsCount > 0 ? (
            <QuietButton
              leads icon="document-text-outline" onPress={onStatements}
              label={`${account.statementsCount.toLocaleString('en-IN')} statement${account.statementsCount === 1 ? '' : 's'}`}
            />
          ) : null}
        </View>
      ) : null}

      <Facts key={`facts-${account.id}`} account={account} today={today} onEdit={onEdit} />

      <View style={[styles.last, { borderTopColor: withAlpha(c.ink, 0.1) }]}>
        {/* Above the buttons: under the last one it would be out of sight. */}
        {problem ? <Said tone="danger" text={problem} /> : null}
        <QuietButton icon="create-outline" label="Edit details" onPress={onEdit} />
        {unknown ? null : <QuietButton icon="refresh-outline" label={card ? 'Correct the amount owed' : 'Correct the balance'} onPress={onEnterBalance} />}
        <QuietButton icon="trash-outline" label={deleting ? 'Deleting…' : 'Delete account'} disabled={deleting} onPress={onDelete} color={c.dangerInk} />
      </View>
    </FaceBody>
  );
}

/** The chart, once every statement can be placed in its month; a line instead when one can't be loaded. */
function Months({ account, today, live, onImport, statements, statementsFailed, onRetryStatements }: Statements & {
  account: Account; today: string; live: boolean; onImport: (() => void) | null;
}) {
  const c = useTheme();
  // A statement that printed no dates is placed by its transactions, which only the coverage report knows.
  const undated = (statements ?? []).some((s) => isLive(s) && !datesOf(s, undefined));
  const coverage = useQuery({ queryKey: ['account-coverage', account.id], queryFn: () => accountsApi.coverage(account.id), enabled: undated && live });
  if (account.statementsCount === 0) return null;
  // Held back because the phone is offline, it would otherwise wait for ever.
  const undatedFailed = undated && !coverage.data && (coverage.isError || coverage.fetchStatus === 'paused');
  if (statementsFailed || undatedFailed) {
    return (
      <View>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"We couldn't load your statements, so there's no chart."}</Text>
        <TextLink label="Try again" onPress={() => { if (statementsFailed) onRetryStatements(); else void coverage.refetch(); }} />
      </View>
    );
  }
  if (!statements || (undated && !coverage.data)) return null;
  return <BalanceChart bars={monthBars(statements, account.accountType, today, coverage.data)} card={account.accountType === 'CREDIT_CARD'} onImport={onImport} />;
}

/** What is known about the account itself. What isn't known is left out, but for a card's limit. */
function Facts({ account, today, onEdit }: { account: Account; today: string; onEdit: () => void }) {
  const c = useTheme();
  const card = account.accountType === 'CREDIT_CARD';
  const [copied, setCopied] = useState('');
  async function copy(text: string) {
    let said = 'Copied';
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      said = "Couldn't copy";
    }
    setCopied(said);
    AccessibilityInfo.announceForAccessibility(said);
  }
  const fact = (label: string, value: string | null | undefined) => (value ? <Line label={label} value={value} /> : null);
  return (
    <View testID="facts">
      {fact('Account holder', account.accountHolderName)}
      {fact('Number ends in', lastFour(account))}
      {fact('Type', TYPES[account.accountType])}
      {card && account.creditLimit ? fact('Credit limit', rupees(account.creditLimit)) : null}
      {card && !account.creditLimit ? (
        <View style={styles.withLink}>
          <Text style={[typography.bodyM, { color: c.mutedInk }]}>Credit limit</Text>
          <TextLink label="Add it" spoken="Add the credit limit" onPress={onEdit} />
        </View>
      ) : null}
      {card && account.dueDate ? fact(account.dueDate < today ? 'Payment was due' : 'Pay by', formatDate(account.dueDate)) : null}
      {account.ifscCode ? (
        <View style={styles.withLink}>
          <View style={styles.grow}>{fact('IFSC', account.ifscCode)}</View>
          <TextLink label={copied || 'Copy'} spoken="Copy IFSC" onPress={() => void copy(account.ifscCode!)} />
        </View>
      ) : null}
      {fact('Branch', account.branchName)}
    </View>
  );
}

const styles = StyleSheet.create({
  limit: { height: 8, borderRadius: 4, overflow: 'hidden', marginBottom: 6 },
  used: { height: '100%', borderRadius: 4 },
  note: { borderRadius: radius.lg, paddingHorizontal: spacing.ms, paddingVertical: spacing.ms },
  withLink: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.md },
  grow: { flexGrow: 1 },
  last: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs },
});
