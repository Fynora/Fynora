import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useQuery } from '@tanstack/react-query';
import { transactionsApi } from '../../api/endpoints';
import { Line, TextLink } from '../../components/sheet/SheetParts';
import { CARD_INSTALMENT_LABEL, CARD_INSTALMENT_NOTE } from '../../lib/cardInstalment';
import { reportTransportFailure } from '../../lib/monitoring';
import { exactPaise } from '../../lib/rupees';
import { spokenStatementTitle } from '../../lib/statementName';
import { spacing, typography, useTheme } from '../../theme';
import type { Transaction, TransactionSource } from '../../types';
import { Part } from './Parts';

/** What the bank gave for a payment, each only when there is one, and the statement it came from. */
export function BankFacts({ payment: t, disabled }: { payment: Transaction; disabled: boolean }) {
  const c = useTheme();
  const text = t.description?.trim();
  return (
    <Part title="From your bank">
      <View style={styles.copied}>
        <Text selectable style={[typography.bodyM, styles.words, { color: c.ink }]}>{text || 'Nothing'}</Text>
        {text ? <Copy text={text} what="what the bank wrote" disabled={disabled} /> : null}
      </View>
      {t.referenceNumber ? (
        <View style={styles.copied}>
          <View style={styles.words}>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>Bank reference</Text>
            <Text selectable style={[typography.numberS, { color: c.ink }]}>{t.referenceNumber}</Text>
          </View>
          <Copy text={t.referenceNumber} what="the bank reference" disabled={disabled} />
        </View>
      ) : null}
      {t.balanceAfter != null ? <Line label="Balance after" value={exactPaise(t.balanceAfter)} /> : null}
      {t.paymentMethod ? <Line label="Paid by" value={t.paymentMethod} /> : null}
      {t.cardInstalment ? (
        <View>
          <Line label="Card" value={CARD_INSTALMENT_LABEL} />
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{CARD_INSTALMENT_NOTE}</Text>
        </View>
      ) : null}
      {t.recurring ? <Line label="Repeats" value="Every month" /> : null}
      <Source id={t.id} disabled={disabled} />
    </Part>
  );
}

function Copy({ text, what, disabled }: { text: string; what: string; disabled: boolean }) {
  const [said, setSaid] = useState('');
  async function copy() {
    let now = 'Copied';
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      now = "Couldn't copy";
    }
    setSaid(now);
    AccessibilityInfo.announceForAccessibility(now);
  }
  return <TextLink label={said || 'Copy'} spoken={`Copy ${what}`} disabled={disabled} onPress={() => void copy()} />;
}

function sourceWords(s: TransactionSource): string {
  if (s.available && s.statementImportId) return [s.displayTitle || s.fileName, s.displayTitle && s.displaySubtitle].filter(Boolean).join(', ');
  if (s.statementDeleted) return 'The statement this came from was deleted.';
  return s.sourceLabel === 'CSV_IMPORT' ? 'Fynora has no record of which statement this came from.' : 'Not from a statement.';
}

function Source({ id, disabled }: { id: string; disabled: boolean }) {
  const c = useTheme();
  const { data, isError, error, refetch } = useQuery({ queryKey: ['transaction-source', id], queryFn: () => transactionsApi.source(id) });
  useEffect(() => { if (isError) reportTransportFailure(error, 'transaction-source:load'); }, [isError, error]);
  const words = [typography.bodyS, { color: c.mutedInk }];
  if (data) return <Text accessibilityLabel={spokenStatementTitle(sourceWords(data))} style={words}>{sourceWords(data)}</Text>;
  if (!isError) return null;
  return (
    <View>
      <Text style={words}>{"Couldn't load which statement this came from."}</Text>
      <TextLink label="Try again" disabled={disabled} onPress={() => void refetch()} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Copy goes under a long text at big text sizes rather than squeezing it.
  copied: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.md },
  words: { flex: 1, minWidth: 180 },
});
