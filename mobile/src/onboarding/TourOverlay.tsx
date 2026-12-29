import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View, useWindowDimensions, type ViewInstance } from 'react-native';
import Animated, { useReducedMotion, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hapticSelection, hapticSuccess } from '../lib/haptics';
import { pillCoverHeight } from '../navigation/tabBarLayout';
import { spacing } from '../theme';
import { TourCard } from './TourCard';
import { TourSpotlight } from './TourSpotlight';
import { measureRect, ringRect, type Rect } from './tourGeometry';
import { useOnTourTargetMoved, useTourTarget } from './TourTargetRegistry';
import type { TourStep } from './tourSteps';

interface Props {
  steps: TourStep[];
  navigateToTab: (tab: TourStep['tab']) => void;
  onFinish: () => void;
  onSkip: () => void;
  /** The step's own action ("Add a statement"): leaves the tour to do it. Resolves false when that
   *  could not be saved, and the tour stays. */
  onAddStatement: () => Promise<boolean>;
  /** Shown on the card, e.g. when leaving the tour to add a statement could not be saved. */
  error?: string | null;
}

/** Room between the card and the top of the bottom bar, and above the card. */
const CARD_GAP = spacing.ms;
const CARD_MS = 280;

/**
 * The setup tour, drawn over the real app (RootNavigator renders it beside AppTabs). Not a native
 * modal: it lives in the same React Native root as the bottom bar, so the two measureInWindow
 * results it subtracts are in one coordinate space (on Android a native modal is its own window,
 * whose real offset the shadow tree does not know -- see tourGeometry.ts). It takes every touch
 * so the app cannot be tapped underneath, but dims it only slightly, so it stays readable. The
 * lock screen and the launch animation are plain views above the root, so they cover this too.
 * Design: docs/superpowers/specs/2026-12-21-phone-tour-redesign-design.md.
 */
export function TourOverlay({ steps, navigateToTab, onFinish, onSkip, onAddStatement, error }: Props) {
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const step = steps[index];
  const isLast = index === steps.length - 1;

  // One press at a time across Next, Back, Done, Skip and the step's action: a second tap before
  // the step it asked for has rendered is ignored. Leaving the tour is final.
  const busy = useRef(false);
  const left = useRef(false);
  // "Add a statement" is out: Skip, Back and Android back wait for it, or the person would see the
  // last setup screen and then be taken to Import from under it when the save lands.
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  // The step whose "Add a statement" just failed. The error belongs to that attempt, so it shows on
  // that step only and goes once the person moves on.
  const [failedAt, setFailedAt] = useState<number | null>(null);
  useEffect(() => { busy.current = false; }, [index]);
  const once = useCallback((run: () => void) => {
    if (busy.current || left.current) return;
    busy.current = true;
    run();
  }, []);
  const leave = useCallback((run: () => void) => {
    if (left.current || savingRef.current) return;
    left.current = true;
    run();
  }, []);

  useEffect(() => {
    navigateToTab(step.tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.tab]);

  const next = () => once(() => {
    if (isLast) {
      hapticSuccess();
      leave(onFinish);
    } else {
      hapticSelection();
      setDirection(1);
      setFailedAt(null);
      setIndex((i) => Math.min(i + 1, steps.length - 1));
    }
  });
  const back = () => once(() => {
    if (index === 0 || savingRef.current) { busy.current = false; return; }
    hapticSelection();
    setDirection(-1);
    setFailedAt(null);
    setIndex((i) => Math.max(0, i - 1));
  });
  const skip = () => leave(onSkip);
  // Leaves only if saving worked; otherwise the card stays, shows the error, and can be pressed
  // again. Held busy while the request is out, so a second tap does not send a second one; the
  // button shows it is working meanwhile.
  const action = () => once(() => {
    hapticSelection();
    const at = index;
    savingRef.current = true;
    setSaving(true);
    const settle = (done: boolean) => {
      savingRef.current = false;
      busy.current = false;
      if (done) {
        left.current = true;
        return;
      }
      setSaving(false);
      setFailedAt(at);
    };
    onAddStatement().then(settle, () => settle(false));
  });

  // Android back skips the tour.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      leave(onSkip);
      return true;
    });
    return () => sub.remove();
  }, [leave, onSkip]);

  // Where the ring goes. Re-measured when the step, the target, the overlay's layout or the window
  // changes; a result that comes back after something newer was asked for is dropped.
  const rootRef = useRef<ViewInstance>(null);
  const target = useTourTarget(step.key);
  const onTargetMoved = useOnTourTargetMoved();
  const [ring, setRing] = useState<Rect | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const latest = useRef(0);
  useLayoutEffect(() => {
    const measure = () => {
      const ask = ++latest.current;
      void Promise.all([measureRect(target), measureRect(rootRef.current)]).then(([t, o]) => {
        if (ask === latest.current) setRing(ringRect(t, o));
      });
    };
    measure();
    // The step opens its tab, which then grows to fit its name. When it starts depends on how long
    // its page takes to open, so the ring follows the tab's own reports, not a clock.
    return onTargetMoved(measure);
  }, [target, layoutTick, window.width, window.height, onTargetMoved]);

  const bottom = pillCoverHeight(insets.bottom) + CARD_GAP;
  const maxHeight = Math.max(0, window.height - insets.top - bottom - CARD_GAP);

  const cardIn = () => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ translateY: reduced ? 0 : 24 }] },
      animations: {
        opacity: withTiming(1, { duration: CARD_MS }),
        transform: [{ translateY: withTiming(0, { duration: CARD_MS }) }],
      },
    };
  };

  return (
    <View
      ref={rootRef}
      testID="tour-overlay-root"
      style={[StyleSheet.absoluteFill, styles.scrim]}
      onLayout={() => setLayoutTick((t) => t + 1)}
      // No onStartShouldSetResponder here. This full-screen view already sits on top, so a touch
      // never reaches the app underneath (checked on the iPhone 17 simulator: a tap on the tab bar
      // did nothing). Claiming the touch as well stopped the card's words from scrolling at large
      // text sizes, which left the end of a step unreadable.
    >
      <TourSpotlight rect={ring} />
      <Animated.View entering={cardIn} style={[styles.cardWrap, { bottom }]}>
        <TourCard
          step={step}
          index={index}
          count={steps.length}
          direction={direction}
          error={failedAt === index ? error : null}
          saving={saving}
          maxHeight={maxHeight}
          onNext={next}
          onBack={back}
          onSkip={skip}
          onAction={action}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: 'rgba(0,0,0,0.08)' },
  cardWrap: { position: 'absolute', left: spacing.md, right: spacing.md },
});
