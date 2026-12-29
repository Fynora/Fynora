import { useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { AppModal } from '../AppModal';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { fmtCurrency } from '../../lib/format';
import { hapticError } from '../../lib/haptics';
import { UPI_PAYMENT_LIMIT_PAISE, fullAskPaise, paiseLabel, parseAmount, payeeOf, reminderText, showsGalleryNotice, upiPayUrl, type CardContent } from '../../lib/upiPay';
import { shareCard } from '../../lib/shareCard';
import { PaymentCard, type CardRef } from './PaymentCard';
import { radius, spacing, typography, useTheme } from '../../theme';

/** name@bank: a handle, then the bank's short name. The same rule the server applies. */
export const UPI_ID = /^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$/;

interface Ask {
  label: string;
  owed: number;
}

// One pop-up at a time: a native modal opened over another, with the one under it then closed,
// can freeze iOS. Changing the UPI id closes Ask, opens the prompt, then opens Ask again.
type Step = { kind: 'prompt'; who: Ask; change: boolean } | { kind: 'sheet'; who: Ask; upiId: string };

/**
 * "Ask <person>": a UPI QR card for what they owe, paid to the user's own UPI id (asked for once and
 * saved). The card is drawn on the phone and shared as an image by the user; Fynora sends nothing
 * and asks nothing of the server beyond the saved UPI id. Returns the call and what the host renders.
 */
export function useAskForMoney(): { ask: (who: Ask) => void; prompt: ReactNode } {
  const queryClient = useQueryClient();
  // The payee's name the request carries: the user's own.
  const { fullName } = useAuth();
  const [step, setStep] = useState<Step | null>(null);
  const opening = useRef(false);

  async function ask(who: Ask) {
    if (opening.current) return;
    opening.current = true;
    try {
      // A failed re-read (offline, server down) falls back to the UPI id already in the cache, so
      // someone who saved one is not asked for it again just because they are offline.
      const saved = await queryClient.fetchQuery({
        queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
      }).catch(() => queryClient.getQueryData<{ ownUpiId: string | null }>(['people', 'preferences']) ?? null);
      setStep(saved?.ownUpiId ? { kind: 'sheet', who, upiId: saved.ownUpiId } : { kind: 'prompt', who, change: false });
    } finally {
      opening.current = false;
    }
  }

  let shown: ReactNode = null;
  if (step?.kind === 'prompt') {
    shown = (
      <UpiIdPrompt
        who={step.who}
        change={step.change}
        onClose={() => setStep(null)}
        onSaved={(ownUpiId) => {
          queryClient.setQueryData(['people', 'preferences'], { ownUpiId });
          setStep({ kind: 'sheet', who: step.who, upiId: ownUpiId });
        }}
      />
    );
  } else if (step?.kind === 'sheet') {
    shown = (
      <AskSheet
        key={step.upiId}
        who={step.who}
        upiId={step.upiId}
        fullName={fullName}
        onClose={() => setStep(null)}
        onChangeUpiId={() => setStep({ kind: 'prompt', who: step.who, change: true })}
      />
    );
  }
  return { ask: (who) => void ask(who), prompt: shown };
}

type AmountMode = 'full' | 'other' | 'choose';

/** The Ask sheet: which amount, the card for it (also what a friend standing there scans), and
 *  ways to send it. */
function AskSheet({ who, upiId, fullName, onClose, onChangeUpiId }: {
  who: Ask; upiId: string; fullName: string | null; onClose: () => void; onChangeUpiId: () => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const owedPaise = Math.round(who.owed * 100);
  const [mode, setMode] = useState<AmountMode>('full');
  const [other, setOther] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [created] = useState(() => new Date());
  const cardRef = useRef<CardRef>(null);

  const parsed = mode === 'other' && other.trim() ? parseAmount(other, owedPaise) : null;
  // Above what one UPI payment can be, "full" asks for that much now and the rest later.
  const overLimit = owedPaise > UPI_PAYMENT_LIMIT_PAISE;
  const amountPaise: number | null | undefined = mode === 'full' ? fullAskPaise(owedPaise)
    : mode === 'choose' ? null
    : parsed && 'paise' in parsed ? parsed.paise : undefined;
  const ready = amountPaise !== undefined;
  const url = ready ? upiPayUrl({ upiId, payeeName: fullName, amountPaise }) : null;
  const card: CardContent | null = url
    ? { amountPaise: amountPaise ?? null, payeeName: payeeOf(upiId, fullName), upiId, url, created }
    : null;

  async function shareQr() {
    setSharing(true);
    setMessage(null);
    const result = await shareCard(cardRef);
    setSharing(false);
    if (result === 'failed') {
      hapticError();
      setMessage("We couldn't make the QR image. Please try again.");
    }
  }

  async function copy(text: string) {
    try {
      await Clipboard.setStringAsync(text);
      setMessage('Copied.');
    } catch {
      setMessage("We couldn't copy it. Please try again.");
    }
  }

  const options: [AmountMode, string][] = [['full', overLimit ? `${paiseLabel(UPI_PAYMENT_LIMIT_PAISE)} now` : `Full ${paiseLabel(owedPaise)}`], ['other', 'Other amount'], ['choose', 'Let them choose']];

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, styles.tall, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{`Ask ${who.label}`}</Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`Owes you ${paiseLabel(owedPaise)}`}</Text>
            <View style={styles.options} accessibilityRole="radiogroup">
              {options.map(([value, label]) => {
                const on = mode === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked: on }}
                    onPress={() => { setMode(value); setMessage(null); }}
                    style={[styles.option, { borderColor: on ? c.primary : c.border, backgroundColor: on ? c.inputBg : 'transparent' }]}
                  >
                    <Text style={[typography.labelS, { color: on ? c.ink : c.mutedInk, textAlign: 'center' }]}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {mode === 'other' ? (
              <>
                <TextInput
                  value={other}
                  onChangeText={setOther}
                  placeholder="500"
                  placeholderTextColor={c.mutedInk}
                  keyboardType="decimal-pad"
                  autoFocus
                  accessibilityLabel="Amount in rupees"
                  style={[styles.input, { backgroundColor: c.inputBg, borderColor: parsed && 'error' in parsed ? c.danger : c.border, color: c.ink }]}
                />
                {parsed && 'error' in parsed ? (
                  <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{parsed.error}</Text>
                ) : null}
              </>
            ) : null}
            {card ? <View style={styles.cardWrap}><PaymentCard ref={cardRef} card={card} /></View> : null}
            {overLimit ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>
                Each request here can be for up to ₹1,00,000 (some banks allow less). Ask for the rest once this is paid.
              </Text>
            ) : null}
            {ready && showsGalleryNotice(amountPaise ?? null) ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>
                Saved images can pay only up to ₹2,000 in some apps (Google Pay). For more than that, scan the code with the camera or pay to the UPI ID.
              </Text>
            ) : null}
            <Button label="Share QR" onPress={() => void shareQr()} loading={sharing} disabled={!card} />
            <View style={styles.links}>
              <Button label="Copy UPI ID" variant="link" onPress={() => void copy(upiId)} />
              <Button label="Copy reminder" variant="link" disabled={!ready} onPress={() => void copy(reminderText({ upiId, amountPaise: amountPaise ?? null }))} />
              <Button label="Copy UPI link" variant="link" disabled={!url} onPress={() => { if (url) void copy(url); }} />
            </View>
            {message ? <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.mutedInk }]}>{message}</Text> : null}
            <Button label="Change UPI ID" variant="link" onPress={onChangeUpiId} />
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

function UpiIdPrompt({ who, change, onClose, onSaved }: { who: Ask; change: boolean; onClose: () => void; onSaved: (ownUpiId: string) => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    const upi = value.trim();
    if (!UPI_ID.test(upi)) {
      setError("Enter a UPI ID like name@bank.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await peopleApi.setOwnUpiId(upi);
      onSaved(upi);
    } catch {
      hapticError();
      setError("We couldn't save it. Please try again.");
      setSaving(false);
    }
  }

  return (
    <AppModal visible animationType="slide" transparent onRequestClose={saving ? () => {} : onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <Pressable
          style={styles.backdrop}
          onPress={saving ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{change ? 'Change your UPI ID' : `Ask ${who.label} for ${fmtCurrency(who.owed)}`}</Text>
          <Text style={[typography.bodyS, styles.line, { color: c.mutedInk }]}>
            {change
              ? 'New QR codes will use this UPI ID.'
              : "The QR uses your UPI ID, so payments go to it. Check it's yours. You share the request yourself; Fynora doesn't send anything."}
          </Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            placeholder="name@bank"
            placeholderTextColor={c.mutedInk}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            accessibilityLabel="Your UPI ID"
            style={[styles.input, { backgroundColor: c.inputBg, borderColor: error ? c.danger : c.border, color: c.ink }]}
            onSubmitEditing={() => void save()}
            returnKeyType="done"
          />
          {error ? <Text accessibilityRole="alert" style={[typography.bodyS, styles.line, { color: c.dangerInk }]}>{error}</Text> : null}
          <Button label="Save" onPress={() => void save()} loading={saving} />
          <Button label="Cancel" variant="link" onPress={onClose} disabled={saving} />
        </GlassSurface>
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
  line: { marginTop: 2 },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm },
  tall: { maxHeight: '92%', paddingHorizontal: 0, paddingTop: 0 },
  body: { paddingHorizontal: spacing.md, paddingTop: spacing.md, gap: spacing.sm },
  options: { flexDirection: 'row', gap: spacing.xs },
  option: { flex: 1, borderWidth: 1, borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: 4, justifyContent: 'center' },
  cardWrap: { alignItems: 'center' },
  // Gaps wider than twice the link hitSlop (8), so neighbouring links' tap areas do not overlap.
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.lg, rowGap: spacing.sm },
});
