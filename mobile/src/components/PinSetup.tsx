import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from './Button';
import { PinBrand, PinPad } from './PinPad';
import * as appLock from '../lib/appLock';
import * as pinLock from '../lib/pinLock';
import { reportHandledError } from '../lib/monitoring';
import { useLargeFontScale } from '../lib/useLargeFontScale';
import { spacing, typography, useTheme } from '../theme';

type Step =
  | { kind: 'enter'; error: string | null }
  | { kind: 'confirm'; first: string; error: string | null }
  | { kind: 'saved' }
  | { kind: 'offer' };

/** How far the offer's wording grows with the phone's text size: any bigger and "fingerprint?" breaks in the middle on a small phone. */
const OFFER_TEXT_MAX_SCALE = 1.5;

/** How long "PIN set" stays up before the next page. */
export const SAVED_MS = 800;

const STEPS = 2;
const NOTE = 'Your PIN stays on this phone.';

/**
 * Required PIN setup: shown before the app on any signed-in phone that has no PIN yet (right after
 * signing in, or the first open after updating to the PIN-lock build). Choose, then enter it once
 * more; then, on a phone with Face ID / fingerprint set up, an offer to unlock with it. There is no
 * skip: a phone session lasts up to 90 days, and the PIN is what guards it (design 2026-11-10).
 *
 * A PIN that is easy to guess (pinLock.isEasyPin) is turned away at the first step. A second entry
 * that differs stays on the second step, with a way back to choose another PIN: the slip is far more
 * often in the second typing than in the first.
 *
 * Someone who already had the biometric App Lock on keeps it, without being asked again.
 * `offerBiometrics={false}` skips the offer: Change PIN in Settings, where the switch sits beside it.
 * `brand={false}` leaves out the Fynora mark, for a page opened from inside the app.
 */
export function PinSetup({
  onDone,
  offerBiometrics = true,
  brand = true,
}: {
  onDone: () => void;
  offerBiometrics?: boolean;
  brand?: boolean;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const largeText = useLargeFontScale();
  const [step, setStep] = useState<Step>({ kind: 'enter', error: null });
  const [busy, setBusy] = useState(false);

  // The PIN is saved before "PIN set" shows. If this page goes away while it is up (Cancel on Change
  // PIN, say), whoever opened it is still told, at once: the PIN did change.
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (savedTimer.current === null) return;
      clearTimeout(savedTimer.current);
      savedTimer.current = null;
      onDoneRef.current();
    },
    []
  );

  async function shouldOffer(): Promise<boolean> {
    if (!offerBiometrics) return false;
    // The PIN is saved: a failed check here only skips the offer (Settings has the switch).
    const [supported, alreadyOn] = await Promise.all([appLock.isSupported(), appLock.isEnabled()]).catch(
      (error: unknown) => {
        reportHandledError(error, 'pin-setup-biometric-check');
        return [false, false];
      }
    );
    return supported && !alreadyOn;
  }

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
    setStep({ kind: 'saved' });
    const shown = new Promise<void>((resolve) => {
      savedTimer.current = setTimeout(resolve, SAVED_MS);
    });
    const [offer] = await Promise.all([shouldOffer(), shown]);
    // The page went away meanwhile, and its owner has been told.
    if (savedTimer.current === null) return;
    savedTimer.current = null;
    if (offer) setStep({ kind: 'offer' });
    else onDone();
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
      // Scrolls, because Turn on and Not now are the only ways past this page.
      <ScrollView
        testID="biometric-offer-scroll"
        style={styles.scroll}
        contentContainerStyle={[
          styles.offer,
          {
            paddingTop: Math.max(spacing.lg, insets.top + spacing.sm),
            paddingBottom: Math.max(spacing.lg, insets.bottom + spacing.sm),
          },
        ]}
        alwaysBounceVertical={false}
      >
        {brand && !largeText ? (
          <View style={styles.brand}>
            <PinBrand />
          </View>
        ) : null}
        <Text maxFontSizeMultiplier={OFFER_TEXT_MAX_SCALE} style={[typography.labelS, styles.eyebrow, { color: c.muted }]}>
          One more thing, if you like
        </Text>
        <View style={styles.offerBody}>
          <View style={[styles.tile, { borderColor: c.border, backgroundColor: c.card } /* glass-exempt: a tile on the opaque PIN page, which is never translucent */]}>
            {Platform.OS === 'ios' ? <FaceScan color={c.ink} /> : <Ionicons name="finger-print" size={52} color={c.ink} />}
          </View>
          <Text
            maxFontSizeMultiplier={OFFER_TEXT_MAX_SCALE}
            style={[typography.screenTitle, styles.offerTitle, { color: c.ink }]}
            accessibilityRole="header"
          >
            Unlock with Face ID or fingerprint?
          </Text>
          <Text maxFontSizeMultiplier={OFFER_TEXT_MAX_SCALE} style={[typography.bodyM, styles.offerText, { color: c.muted }]}>
            You can also unlock with your PIN, and change this in Settings.
          </Text>
        </View>
        <View style={styles.actions}>
          <Button label="Turn on" onPress={() => void turnOnBiometrics()} loading={busy} />
          <Button label="Not now" onPress={onDone} variant="link" disabled={busy} />
        </View>
      </ScrollView>
    );
  }

  if (step.kind === 'enter') {
    return (
      <PinPad
        key="enter"
        brand={brand}
        progress={{ step: 1, of: STEPS }}
        title="Choose a 4-digit PIN"
        subtitle="You'll use it each time you open Fynora on this phone."
        error={step.error}
        note={NOTE}
        busy={busy}
        onComplete={(pin) => {
          if (pinLock.isEasyPin(pin)) {
            setStep({ kind: 'enter', error: 'That PIN is easy to guess. Pick another.' });
            return;
          }
          setStep({ kind: 'confirm', first: pin, error: null });
        }}
      />
    );
  }

  const chooseAgain = () => setStep({ kind: 'enter', error: null });

  // One pad for the second entry and for "PIN set", so the boxes turn green where they were filled.
  return (
    <PinPad
      key="confirm"
      brand={brand}
      progress={{ step: 2, of: STEPS }}
      title={step.kind === 'saved' ? 'PIN set' : 'Enter it once more'}
      subtitle={
        step.kind === 'saved'
          ? 'Fynora on this phone now opens with your PIN.'
          : 'Type the same 4 digits, so we know there is no slip of the finger.'
      }
      error={step.kind === 'confirm' ? step.error : null}
      errorAction={{ label: 'Choose a different PIN', onPress: chooseAgain }}
      onBack={step.kind === 'confirm' && !busy ? chooseAgain : undefined}
      note={NOTE}
      busy={busy}
      done={step.kind === 'saved'}
      onComplete={(pin) => {
        if (step.kind !== 'confirm') return;
        if (pin !== step.first) {
          setStep({ kind: 'confirm', first: step.first, error: "That doesn't match. Try again." });
          return;
        }
        void save(pin);
      }}
    />
  );
}

/** A face in a scanning frame: the picture iPhones use for Face ID. Drawn here because the icon set has none. */
function FaceScan({ color }: { color: string }) {
  return (
    <Svg width={52} height={52} viewBox="0 0 48 48" fill="none">
      {[
        'M6 15V11a5 5 0 0 1 5-5h4',
        'M33 6h4a5 5 0 0 1 5 5v4',
        'M42 33v4a5 5 0 0 1-5 5h-4',
        'M15 42h-4a5 5 0 0 1-5-5v-4',
        'M17 18v4',
        'M31 18v4',
        'M24 18v8h-2.5',
        'M17.5 31c3.6 3.2 9.4 3.2 13 0',
      ].map((d) => (
        <Path key={d} d={d} stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  offer: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.lg },
  brand: { height: 44, justifyContent: 'center' },
  eyebrow: { marginTop: spacing.lg, textAlign: 'center' },
  offerBody: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.lg },
  tile: {
    width: 104,
    height: 104,
    borderRadius: 32,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  offerTitle: { textAlign: 'center', maxWidth: 310 },
  offerText: { textAlign: 'center', maxWidth: 300, marginTop: spacing.ms },
  actions: { width: '100%', gap: spacing.md },
});
