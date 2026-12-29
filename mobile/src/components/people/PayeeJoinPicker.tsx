import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  payeeJoinsApi, type JoinBalance, type JoinCandidate, type JoinMain, type JoinPreview, type JoinUndoPreview,
} from '../../api/endpoints';
import type { CounterpartyAnswerType } from '../../types';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { toUserMessage } from '../../lib/apiError';
import { fmtCurrency } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { radius, spacing, typography, useTheme } from '../../theme';

/**
 * "Same person as…" / "Same payee as…" (payee joins design, 2026-12-01): a bank prints one payee more
 * than one way, and the customer says they are the same. The list opens in place, and the confirm
 * step is the one sheet on this screen: never a sheet over a sheet, which has frozen iOS before.
 *
 * Shown only while the server says joining is offered; an older server has no such endpoint.
 */
export function PayeeJoinPicker({ txnId, subject, inSheet = false }: {
  txnId: string;
  subject: 'person' | 'payee';
  /** Shown inside a sheet already (the transaction sheet): the confirm step is drawn in place, never
   *  as a second native sheet over it, which freezes touches on iOS. */
  inSheet?: boolean;
}) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const viewQ = useQuery({ queryKey: ['payee-joins', txnId], queryFn: () => payeeJoinsApi.view(txnId), retry: false });
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState<{ candidate: JoinCandidate; preview: JoinPreview } | null>(null);
  const [undoing, setUndoing] = useState<{ id: string; label: string; preview: JoinUndoPreview } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const word = subject === 'person' ? 'person' : 'payee';

  async function run(write: () => Promise<unknown>, done: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      await write();
      hapticSuccess();
      setConfirming(null);
      setUndoing(null);
      setPicking(false);
      setSaved(done);
      AccessibilityInfo.announceForAccessibility(done);
      invalidateFinancialData(queryClient);
    } catch (err) {
      hapticError();
      setFailed(reason(err, "We couldn't save that. Please try again."));
      setConfirming(null);
      setUndoing(null);
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['payee-joins'] });
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function choose(candidate: JoinCandidate) {
    if (inFlight.current) return;
    setFailed(null);
    try {
      setConfirming({ candidate, preview: await payeeJoinsApi.preview(txnId, joinMainOf(candidate)) });
    } catch (err) {
      setFailed(reason(err, "We couldn't check that. Please try again."));
    }
  }

  async function askUndo(id: string, label: string) {
    setFailed(null);
    try {
      setUndoing({ id, label, preview: await payeeJoinsApi.undoPreview(id) });
    } catch (err) {
      setFailed(reason(err, "We couldn't check that. Please try again."));
    }
  }

  const view = viewQ.data;
  if (!view || !view.joinsOffered) return null;

  return (
    <View style={styles.wrap}>
      {view.joined.map((j) => (
        <View key={j.id} style={styles.row}>
          <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>
            {`Also ${j.label}`}
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{` · ${j.payments} ${j.payments === 1 ? 'payment' : 'payments'}`}</Text>
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Not the same ${word}: ${j.label}`}
            disabled={busy}
            onPress={() => void askUndo(j.id, j.label)}
            hitSlop={8}
          >
            <Text style={[typography.labelS, { color: c.primary }]}>{`Not the same ${word}`}</Text>
          </Pressable>
        </View>
      ))}
      {view.canJoin && !picking ? (
        <Button label={`Same ${word} as…`} variant="secondary" disabled={busy}
          onPress={() => { setSaved(null); setFailed(null); setPicking(true); }} />
      ) : null}
      {picking ? <Picker txnId={txnId} disabled={busy} onPick={(p) => void choose(p)} onClose={() => setPicking(false)} /> : null}
      {confirming ? (
        <ConfirmJoin
          inSheet={inSheet}
          word={word}
          candidate={confirming.candidate}
          preview={confirming.preview}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onJoin={(who) => void run(() => payeeJoinsApi.join(txnId, joinMainOf(confirming.candidate), who), 'Joined.')}
        />
      ) : null}
      {undoing ? (
        <ConfirmUndo
          inSheet={inSheet}
          word={word}
          label={undoing.label}
          preview={undoing.preview}
          busy={busy}
          onCancel={() => setUndoing(null)}
          onUndo={() => void run(() => payeeJoinsApi.undo(undoing.id), `Not the same ${word} any more.`)}
        />
      ) : null}
      {saved ? <Text style={[typography.bodyS, { color: c.successInk }]}>{saved}</Text> : null}
      {failed ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{failed}</Text> : null}
    </View>
  );
}

/** What a candidate joins to: one of its payments, or a person typed in by name (no payment). */
function joinMainOf(c: JoinCandidate): JoinMain {
  return c.anchorTxnId ? { mainTxnId: c.anchorTxnId } : { mainKey: c.mainKey ?? '' };
}

/** The server's own sentence when it refuses, else what toUserMessage says for the error. */
function reason(err: unknown, fallback: string): string {
  const message = (err as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
  return typeof message === 'string' && message.trim() ? message : toUserMessage(err, fallback);
}

function Picker({ txnId, disabled, onPick, onClose }: {
  txnId: string; disabled: boolean; onPick: (c: JoinCandidate) => void; onClose: () => void;
}) {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const candidatesQ = useQuery({
    queryKey: ['payee-joins', txnId, 'candidates', debounced],
    queryFn: () => payeeJoinsApi.candidates(txnId, debounced || null),
  });
  const list = candidatesQ.data ?? [];
  return (
    <View style={[styles.picker, { borderColor: c.border, backgroundColor: c.inputBg }]}>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Find a person or business"
          placeholder="Find a person or business"
          placeholderTextColor={c.mutedInk}
          value={q}
          onChangeText={setQ}
          autoCorrect={false}
          autoComplete="off"
          style={[typography.bodyM, styles.grow, styles.input, { color: c.ink, borderColor: c.border }]}
        />
        <Button label="Close" variant="link" onPress={onClose} />
      </View>
      {candidatesQ.isLoading ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading…</Text>
      ) : list.length === 0 ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{debounced ? 'No one by that name.' : 'No one else to join.'}</Text>
      ) : (
        list.map((p, i) => (
          <Pressable
            key={p.anchorTxnId ?? p.mainKey ?? p.label}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onPick(p)}
            style={[styles.row, styles.candidate, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
          >
            <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>{p.label}</Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{p.anchorTxnId ? `${p.payments} ${p.payments === 1 ? 'payment' : 'payments'}` : 'Typed in by you'}</Text>
          </Pressable>
        ))
      )}
    </View>
  );
}

const WHO: { value: CounterpartyAnswerType | null; label: string }[] = [
  { value: 'PERSON', label: 'Person' },
  { value: 'BUSINESS', label: 'Business' },
  { value: 'FINANCIAL_INSTITUTION', label: 'Bank' },
  { value: 'GOVERNMENT', label: 'Government' },
  { value: null, label: 'Not sure' },
];

function owes(b: number): string {
  return b > 0 ? `owes you ${fmtCurrency(b)}` : b < 0 ? `you owe ${fmtCurrency(-b)}` : 'all settled';
}

function Sheet({ title, onClose, busy, inSheet, children }: {
  title: string; onClose: () => void; busy: boolean; inSheet: boolean; children: React.ReactNode;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  if (inSheet) {
    return (
      <View style={[styles.inline, { borderColor: c.border }]}>
        <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{title}</Text>
        {children}
      </View>
    );
  }
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={busy ? () => {} : onClose}>
      <View style={styles.flex}>
        <Pressable
          style={styles.backdrop}
          onPress={busy ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{title}</Text>
          {children}
        </GlassSurface>
      </View>
    </AppModal>
  );
}

function Lines({ lines }: { lines: string[] }) {
  const c = useTheme();
  return (
    <>
      {lines.map((n) => <Text key={n} style={[typography.bodyM, { color: c.ink }]}>{`• ${n}`}</Text>)}
    </>
  );
}

function Balances({ list }: { list: JoinBalance[] }) {
  const c = useTheme();
  return (
    <>
      {list.map((b, i) => (
        <Text key={`${b.label}-${i}`} style={[typography.bodyS, { color: c.mutedInk }]}>{`${b.label}: ${owes(b.owedToUser)}`}</Text>
      ))}
    </>
  );
}

function ConfirmJoin({ inSheet, word, candidate, preview, busy, onCancel, onJoin }: {
  inSheet: boolean; word: string; candidate: JoinCandidate; preview: JoinPreview; busy: boolean;
  onCancel: () => void; onJoin: (who: CounterpartyAnswerType | null) => void;
}) {
  const c = useTheme();
  const [who, setWho] = useState<CounterpartyAnswerType | null>(preview.suggestedType);
  const owing = preview.balancesNow.length > 0 || preview.balanceJoined !== 0;
  return (
    <Sheet title={`Same ${word} as ${candidate.label}?`} onClose={onCancel} busy={busy} inSheet={inSheet}>
      <Text style={[typography.bodyM, { color: c.ink }]}>{`Fynora will read ${preview.payments} payments as one ${word}.`}</Text>
      {owing ? (
        <View>
          <Text style={[typography.bodyM, { color: c.ink }]}>{`Together: ${owes(preview.balanceJoined)}.`}</Text>
          <Balances list={preview.balancesNow} />
        </View>
      ) : null}
      <Lines lines={preview.notes} />
      {preview.askWho ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Who is this?">
          <Text style={[typography.labelM, { color: c.ink }]}>Who is this?</Text>
          <View style={styles.choices}>
            {WHO.map((o) => {
              const on = who === o.value;
              return (
                <Pressable
                  key={o.label}
                  accessibilityRole="radio"
                  accessibilityLabel={o.label}
                  accessibilityState={{ checked: on }}
                  onPress={() => setWho(o.value)}
                  style={[styles.choice, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.primary : 'transparent' }]}
                >
                  <Text style={[typography.labelS, { color: on ? c.onPrimary : c.ink }]}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`You can undo this with "Not the same ${word}".`}</Text>
      <Button label="Join" onPress={() => onJoin(preview.askWho ? who : null)} loading={busy} />
      <Button label="Cancel" variant="link" onPress={onCancel} disabled={busy} />
    </Sheet>
  );
}

function ConfirmUndo({ inSheet, word, label, preview, busy, onCancel, onUndo }: {
  inSheet: boolean; word: string; label: string; preview: JoinUndoPreview; busy: boolean; onCancel: () => void; onUndo: () => void;
}) {
  const c = useTheme();
  return (
    <Sheet title={`${label} is not the same ${word}?`} onClose={onCancel} busy={busy} inSheet={inSheet}>
      <Text style={[typography.bodyM, { color: c.ink }]}>Afterwards:</Text>
      <Balances list={preview.balancesAfter} />
      <Lines lines={preview.notes} />
      <Button label={`Not the same ${word}`} onPress={onUndo} loading={busy} />
      <Button label="Cancel" variant="link" onPress={onCancel} disabled={busy} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1, minWidth: 0 },
  picker: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  candidate: { paddingVertical: spacing.sm, minHeight: 44 },
  // As the summary sheet on the person screen: the backdrop fills the space above the sheet.
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.sm },
  inline: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  choice: { borderWidth: 1, borderRadius: 999, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, minHeight: 36, justifyContent: 'center' },
});
