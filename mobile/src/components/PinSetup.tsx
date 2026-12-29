import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from './Button';
import { PinPad } from './PinPad';
import * as appLock from '../lib/appLock';
import * as pinLock from '../lib/pinLock';
import { reportHandledError } from '../lib/monitoring';
import { spacing, useTheme } from '../theme';

type Step = { kind: 'enter'; error: string | null } | { kind: 'confirm'; first: string } | { kind: 'offer' };

/** How far the offer's wording grows with the phone's text size: any bigger and "fingerprint?" breaks in the middle on a small phone. */
const OFFER_TEXT_MAX_SCALE = 1.8;

/**
 * Required PIN setup: shown before the app on any signed-in phone that has no PIN yet (right after
 * signing in, or the first open after updating to the PIN-lock build). Enter, then confirm; then,
 * on a phone with Face ID / fingerprint set up, an offer to unlock with it. There is no skip: a
 * phone session lasts up to 90 days, and the PIN is what guards it (design 2026-11-10).
 *
 * Someone who already had the biometric App Lock on keeps it, without being asked again.
 * `offerBiometrics={false}` skips the offer: Change PIN in Settings, where the switch sits beside it.
 */
export function PinSetup({ onDone, offerBiometrics = true }: { onDone: () => void; offerBiometrics?: boolean }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>({ kind: 'enter', error: null });
  const [busy, setBusy] = useState(false);

  async function save(pin: string) {
    setBusy(true);
    try {
      await pinLock.setPin(pin);
    } catch (error) {
      reportHandledError(error, 'pin-setup-save');
      setStep({ kind: 'enter', error: "We couldn't save your PIN. Please try again." });
      return;
    } finally {
      setBusy(false);
    }
    if (!offerBiometrics) {
      onDone();
      return;
    }
    // The PIN is saved: a failed check here only skips the offer (Settings has the switch).
    const [supported, alreadyOn] = await Promise.all([appLock.isSupported(), appLock.isEnabled()]).catch(
      (error: unknown) => {
        reportHandledError(error, 'pin-setup-biometric-check');
        return [false, false];
      }
    );
    if (supported && !alreadyOn) {
      setStep({ kind: 'offer' });
      return;
    }
    onDone();
  }

  async function turnOnBiometrics() {
    setBusy(true);
    try {
      if (await appLock.authenticate('Confirm to unlock Fynora with Face ID or fingerprint')) {
        await appLock.setEnabled(true);
      }
    } finally {
      setBusy(false);
    }
    onDone();
  }

  if (step.kind === 'offer') {
    return (
      // Scrolls, because Turn on and Not now are the only ways past this page. The padding is the same
      // above and below, so the offer stays centred when it does fit.
      <ScrollView
        testID="biometric-offer-scroll"
        style={styles.scroll}
        contentContainerStyle={[styles.offer, { paddingVertical: Math.max(spacing.xl, insets.top, insets.bottom) }]}
        alwaysBounceVertical={false}
      >
        <Ionicons name="finger-print" size={48} color={c.primary} />
        <Text maxFontSizeMultiplier={OFFER_TEXT_MAX_SCALE} style={[styles.title, { color: c.ink }]} accessibilityRole="header">
          Unlock with Face ID or fingerprint?
        </Text>
        <Text maxFontSizeMultiplier={OFFER_TEXT_MAX_SCALE} style={[styles.subtitle, { color: c.muted }]}>
          You can also unlock with your PIN, and change this in Settings.
        </Text>
        <View style={styles.actions}>
          <Button label="Turn on" onPress={() => void turnOnBiometrics()} loading={busy} />
          <Button label="Not now" onPress={onDone} variant="link" disabled={busy} />
        </View>
      </ScrollView>
    );
  }

  if (step.kind === 'confirm') {
    return (
      <PinPad
        key="confirm"
        title="Enter it again"
        subtitle="Type the same 4 digits to confirm."
        busy={busy}
        onComplete={(pin) => {
          if (pin !== step.first) {
            setStep({ kind: 'enter', error: "The PINs didn't match. Try again." });
            return;
          }
          void save(pin);
        }}
      />
    );
  }

  return (
    <PinPad
      key="enter"
      title="Set a 4-digit PIN"
      subtitle="You'll use it to open Fynora on this phone."
      error={step.error}
      busy={busy}
      onComplete={(pin) => setStep({ kind: 'confirm', first: pin })}
    />
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  offer: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  title: { fontSize: 20, fontWeight: '700', marginTop: spacing.md, textAlign: 'center' },
  subtitle: { fontSize: 14, textAlign: 'center', marginBottom: spacing.lg },
  actions: { width: '100%', gap: spacing.sm, marginTop: spacing.md },
});
