import { useRef, useState } from 'react';
import { AccessibilityInfo, KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type EventPerson } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { toUserMessage } from '../../lib/apiError';
import { fmtCurrency } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { tripItems, tripSummaryText, type TripScope } from '../../lib/personSummary';
import { upiPayUrl, UPI_PAYMENT_LIMIT_PAISE } from '../../lib/upiPay';
import { radius, spacing, typography, useTheme } from '../../theme';
import { ActionTile, ActionTiles } from '../ActionTile';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { useAskForMoney } from './AskForMoney';
import { CashForm, cashInDoubt, cashSaved, cashUnsure } from './CashForm';
import { SummaryPreview } from './SummaryPreview';

/** "On this trip: …": both sides when both are open, as the trip's People row has them (R3). */
function tripLine(p: EventPerson): string {
  const sides = [
    p.owedToYou > 0 ? `owes you ${fmtCurrency(p.owedToYou)}` : null,
    p.youOwe > 0 ? `you owe ${fmtCurrency(p.youOwe)}` : null,
  ].filter(Boolean);
  return `On this trip: ${sides.length ? sides.join(', ') : 'settled'}`;
}

/**
 * Settling with one person from a trip screen (People Part 16, PR 4): the person screen's own tools, acting
 * on their whole balance as that screen does (Sid 2026-12-14) -- one person, one balance, settled oldest
 * first. Only the summary is the trip's. Opening Ask never marks anything paid. The Ask prompt and the
 * summary preview open inside this sheet's modal, which AppModal closes in the right order.
 */
export function TripSettleSheet({ person, trip, onClose }: { person: EventPerson; trip: TripScope; onClose: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { fullName } = useAuth();
  const key = person.personKey;
  // The person screen's own query: what it shows and what this sheet shows are one read.
  const personQ = useQuery({ queryKey: ['people', 'person', key], queryFn: () => peopleApi.person(key) });
  const { ask, prompt: askPrompt } = useAskForMoney();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const inFlight = useRef(false);
  const opening = useRef(false);

  const p = personQ.data;

  async function settle(write: () => Promise<unknown>, done: string, cash = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setSaved(null);
    setFailed(null);
    try {
      await write();
      setCashOpen(false);
      hapticSuccess();
      // Covers 'people': this person, the trip and the list read again; a cash settle that covers a
      // friend's bill moves spending (D5).
      invalidateFinancialData(queryClient);
      setSaved(done);
      AccessibilityInfo.announceForAccessibility(done);
    } catch (err) {
      hapticError();
      setFailed((cash ? cashUnsure(err) : null) ?? toUserMessage(err, "We couldn't save that. Please try again."));
      // The balance here may be an old one: read it again before anything more is typed against it.
      if (cash && cashInDoubt(err)) {
        invalidateFinancialData(queryClient);
        setCashOpen(false);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function openSummary() {
    if (!p || opening.current) return;
    opening.current = true;
    try {
      let payUrl: string | null = null;
      if (p.owedToUser > 0) {
        const pref = await queryClient.fetchQuery({
          queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
        }).catch(() => null);
        if (pref?.ownUpiId) {
          // As on the person screen: above one UPI payment's limit the link carries no amount.
          const owedPaise = Math.round(p.owedToUser * 100);
          payUrl = upiPayUrl({ upiId: pref.ownUpiId, payeeName: fullName, amountPaise: owedPaise > UPI_PAYMENT_LIMIT_PAISE ? null : owedPaise });
        }
      }
      setPreview(tripSummaryText(p, trip, payUrl));
    } finally {
      opening.current = false;
    }
  }

  const net = Math.round((person.owedToYou - person.youOwe) * 100);
  const whole = p ? Math.round(p.owedToUser * 100) : 0;
  const shown = p ? tripItems(p, trip) : [];

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={busy ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={busy ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        {/* Stepped aside while Ask or the summary is up: a surface marked modal hides its siblings from
            VoiceOver, and those open as its siblings. */}
        {askPrompt || preview ? null : (
          <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
            <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{`Settle with ${person.name}`}</Text>
            <Text style={[typography.bodyM, { color: c.ink }]}>{tripLine(person)}</Text>
            {personQ.isPending ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading…</Text>
            ) : !p ? (
              <>
                <Text style={[typography.bodyS, { color: c.dangerInk }]}>We couldn&apos;t load this.</Text>
                <Button label="Try again" variant="secondary" onPress={() => void personQ.refetch()} />
              </>
            ) : (
              <>
                <Text style={[typography.cardTitle, { color: p.owedToUser > 0 ? c.successInk : p.owedToUser < 0 ? c.dangerInk : c.ink }]}>
                  {p.owedToUser > 0 ? `Owes you ${fmtCurrency(p.owedToUser)} in all`
                    : p.owedToUser < 0 ? `You owe ${fmtCurrency(-p.owedToUser)} in all` : 'All settled'}
                </Text>
                {p.owedToUser !== 0 && cashOpen ? (
                  <CashForm label={p.label} owed={p.owedToUser} busy={busy} onCancel={() => setCashOpen(false)}
                    onSave={(amount) => void settle(() => peopleApi.payCash(key, amount, p.owedToUser), cashSaved(amount, p.owedToUser), true)} />
                ) : null}
                {p.owedToUser !== 0 && !cashOpen ? (
                  <View style={styles.actions}>
                    {p.owedToUser > 0 ? (
                      <Button label={`Ask for ${fmtCurrency(p.owedToUser)}`} onPress={() => ask({ label: p.label, owed: p.owedToUser })} />
                    ) : null}
                    <ActionTiles>
                      {tripSummaryText(p, trip, null) ? (
                        <ActionTile icon="share-outline" label="Share summary" lines={2} onPress={() => void openSummary()} />
                      ) : null}
                      <ActionTile icon="cash-outline" label={p.owedToUser > 0 ? 'Paid in cash' : 'Paid them in cash'} lines={2}
                        disabled={busy} onPress={() => { setSaved(null); setFailed(null); setCashOpen(true); }} />
                      {p.owedToUser > 0 ? (
                        <ActionTile icon="hand-left-outline" label="Let it go" lines={2} disabled={busy}
                          onPress={() => void settle(() => peopleApi.settle(key, 'LET_GO'), 'Let go.')} />
                      ) : null}
                    </ActionTiles>
                    {whole !== net ? (
                      <Text style={[typography.bodyS, { color: c.mutedInk }]}>
                        {`This is everything with ${person.name}, not only this trip: ${fmtCurrency(Math.abs(p.owedToUser))}.`}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </>
            )}
            {saved ? <Text style={[typography.bodyS, { color: c.successInk }]}>{saved}</Text> : null}
            {failed ? <Text style={[typography.bodyS, { color: c.dangerInk }]}>{failed}</Text> : null}
            <Button label="Close" variant="link" onPress={onClose} disabled={busy} />
          </GlassSurface>
        )}
        {askPrompt}
        {preview && p ? (
          <SummaryPreview
            to={p.label}
            text={preview}
            hasNotes={(shown.length ? shown : p.openItems ?? []).some((i) => !!i.note)}
            onClose={() => setPreview(null)}
          />
        ) : null}
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.md, paddingTop: spacing.md,
    gap: spacing.sm,
  },
  actions: { gap: spacing.sm },
});
