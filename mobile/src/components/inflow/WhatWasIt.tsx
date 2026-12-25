import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { inflowApi, transactionsApi } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import type { InflowKind } from '../../types';
import { spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';

/** What was saved, in the user's words, and how to take it back. */
export type Answer = { message: string; undo: () => Promise<unknown> };

/**
 * "What was it?" for one payment that is not the refund we guessed. Saves for this payment only, never
 * for every payment from its sender: the user was asked about one. Mirrors
 * frontend/src/components/inflow/WhatWasIt.tsx.
 */
export function WhatWasIt({ transactionId, kinds, onDone, onMoreChoices, onNotSure }: {
  transactionId: string;
  kinds: InflowKind[];
  onDone: (answer: Answer) => void;
  onMoreChoices: () => void;
  /** Where the payment is already marked as no refund, "Not sure" has nothing left to save. */
  onNotSure?: () => void;
}) {
  const c = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false); // a second tap lands before the disabled button is drawn

  async function save(send: () => Promise<unknown>, answer: Answer) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await send();
      hapticSuccess();
      onDone(answer); // stays busy: answered once, and the parent takes this away
    } catch (e) {
      hapticError();
      setError(toUserMessage(e, "We couldn't save this choice. Please try again."));
      busy.current = false;
      setSaving(false);
    }
  }

  const refund = kinds.find((k) => k.builtIn === 'REFUND');
  const income = kinds.find((k) => k.builtIn === 'INCOME');
  const saveKind = (kind: InflowKind, message: string) => save(
    () => inflowApi.setChoice(transactionId, kind.id, 'ROW'),
    { message, undo: () => inflowApi.clearChoice(transactionId, 'ROW') },
  );

  return (
    <View style={styles.wrap}>
      <Text style={[typography.bodyS, { color: c.ink }]}>What was it?</Text>
      <View style={styles.buttons}>
        {refund ? (
          <Button label="Refund for something else" variant="secondary" disabled={saving} onPress={() => void saveKind(refund, 'Saved as a refund.')} />
        ) : null}
        {income ? (
          <Button label="Income" variant="secondary" disabled={saving} onPress={() => void saveKind(income, 'Saved as income.')} />
        ) : null}
        <Button label="More choices" variant="secondary" disabled={saving} onPress={onMoreChoices} />
        <Button label="Not sure" variant="secondary" disabled={saving}
          onPress={onNotSure ?? (() => void save(() => transactionsApi.unlinkRefund(transactionId), {
            message: 'It stays in this list.', undo: () => transactionsApi.unlinkRefund(transactionId, true),
          }))} />
      </View>
      {error ? <Text accessibilityRole="alert" style={[typography.caption, { color: c.dangerInk }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
