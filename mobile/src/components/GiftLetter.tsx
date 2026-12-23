import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from './AppModal';
import { billingApi, type MySubscription, type PlusGiftLetter } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { fmtDate } from '../lib/format';
import { giftAddressee, giftHeadline } from '../lib/giftLetter';
import { trackNavigation } from '../lib/trackNavigation';
import { fonts } from '../theme/fonts';
import type { AppTabParamList } from '../navigation/types';

/** Gifts whose letter has opened since the app started. The server's own record is what counts from
 *  then on; this covers the moments before it is saved, and a save that failed. */
const opened = new Set<string>();

export function resetGiftLetterForTests() {
  opened.clear();
}

/**
 * The letter a customer finds the first time they open Home after an admin gave them Plus. Once in the
 * phone app and once on the web for each gift (frontend/src/components/GiftLetter.tsx), remembered by
 * the server on the gift itself, so a reinstall or a new phone does not play it again.
 *
 * Never on top of another sheet: not while the referral-code question is up, nor while Home has a sheet
 * of its own open (`suppressed`), since two native modals at once can leave touches dead. The Plus offer
 * pop-up never competes with it: that one is not shown while a free Plus runs.
 */
export function GiftLetter({ suppressed }: { suppressed: boolean }) {
  const queryClient = useQueryClient();
  const focused = useIsFocused();
  const { onboardingCompleted, referralPromptPending, fullName } = useAuth();
  const { data: subscription } = useQuery({
    queryKey: ['my-subscription'],
    queryFn: () => billingApi.mySubscription(),
  });
  const [open, setOpen] = useState<PlusGiftLetter | null>(null);
  const gift = subscription?.giftLetter ?? null;
  const allowed = focused && onboardingCompleted && !referralPromptPending && !suppressed;

  useEffect(() => {
    if (!gift || gift.seenOnPhone || !allowed || opened.has(gift.giftId)) return;
    if (new Date(gift.endsAt).getTime() <= Date.now()) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opens once; nothing later may close it but the customer
    setOpen(gift);
  }, [gift, allowed]);

  // Saved when the letter is really on screen: AppModal holds it back behind the lock screen and the
  // launch animation, and someone who never got past those has not seen it.
  function seen(giftId: string) {
    opened.add(giftId);
    save(giftId);
  }

  function save(giftId: string) {
    billingApi.giftSeen(giftId).then(
      () => queryClient.setQueryData<MySubscription>(['my-subscription'], (old) =>
        old?.giftLetter?.giftId === giftId ? { ...old, giftLetter: { ...old.giftLetter, seenOnPhone: true } } : old),
      () => undefined,
    );
  }

  // An earlier save failed and the server still says "not seen": saved again, quietly.
  const unsaved = gift && !gift.seenOnPhone && !open ? gift : null;
  useEffect(() => {
    if (unsaved && opened.has(unsaved.giftId)) save(unsaved.giftId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per answer from the server, not per render
  }, [unsaved]);

  if (!open) return null;
  const close = () => setOpen(null);
  return (
    <AppModal visible animationType="fade" onRequestClose={close}>
      <Letter gift={open} addressee={giftAddressee(fullName)} onClose={close} onSeen={() => seen(open.giftId)} />
    </AppModal>
  );
}

const INK = '#08090B';
const CREAM = '#F4F1EC';
const SLOW = Easing.bezier(0.16, 1, 0.3, 1);
const FRONT = 128;
/** How far the letter stands out of its sleeve at the normal text size. */
const LETTER = 172;
/** The letter grows with the phone's text size up to here; past it the words would not fit the paper. */
const MAX_TEXT = 1.2;

function Letter({ gift, addressee, onClose, onSeen }: {
  gift: PlusGiftLetter; addressee: string | null; onClose: () => void; onSeen: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { width: screen, fontScale } = useWindowDimensions();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const width = Math.min(340, screen * 0.8);
  const out = LETTER * Math.min(Math.max(fontScale, 1), MAX_TEXT);

  // Under the phone's Reduce Motion each of these is instant (Reanimated's own default).
  const sleeve = useSharedValue(0);
  const letter = useSharedValue(0);
  const words = useSharedValue(0);
  useEffect(() => {
    sleeve.value = withTiming(1, { duration: 1000, easing: SLOW });
    letter.value = withDelay(600, withTiming(1, { duration: 1500, easing: SLOW }));
    words.value = withDelay(1050, withTiming(1, { duration: 900, easing: SLOW }));
    onSeen();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the letter comes on screen
  }, []);
  const sleeveStyle = useAnimatedStyle(() => ({ opacity: sleeve.value, transform: [{ translateY: (1 - sleeve.value) * 46 }] }));
  const letterStyle = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - letter.value) * (out + FRONT) }] }));
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.value, transform: [{ translateY: (1 - words.value) * 14 }] }));

  function seeIncluded() {
    onClose();
    trackNavigation('subscription', 'contextual');
    navigation.navigate('More', { screen: 'Subscription', initial: false });
  }

  return (
    <View testID="gift-letter" style={styles.fill}>
      <StatusBar style="light" />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id="gift-air" cx="50%" cy="34%" rx="75%" ry="46%">
            <Stop offset="0" stopColor="#2B2F3A" />
            <Stop offset="0.48" stopColor="#15171C" />
            <Stop offset="1" stopColor={INK} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#gift-air)" />
      </Svg>
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}>
        <Animated.View style={[styles.sleeve, { width, height: out + FRONT }, sleeveStyle]}>
          <View style={styles.back} />
          <View style={styles.well}>
            <Animated.View style={[styles.sheet, letterStyle]}>
              {addressee ? (
                <Text style={styles.addressee} numberOfLines={1} maxFontSizeMultiplier={MAX_TEXT}>{addressee}</Text>
              ) : null}
              <Text style={styles.title} accessibilityRole="header" numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.7}
                maxFontSizeMultiplier={MAX_TEXT}>
                {giftHeadline(gift.months)}
              </Text>
            </Animated.View>
          </View>
          <SleeveFront width={width} />
        </Animated.View>
        <Animated.View style={[styles.words, wordsStyle]}>
          <Text style={styles.text}>
            {`It’s already on, with nothing to pay.\nIt ends by itself on ${fmtDate(gift.endsAt)}.`}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" style={[styles.button, styles.main]}>
            <Text style={[styles.buttonText, styles.mainText]}>Open Fynora</Text>
          </Pressable>
          <Pressable onPress={seeIncluded} accessibilityRole="button" style={styles.button}>
            <Text style={styles.buttonText}>See what’s included</Text>
          </Pressable>
        </Animated.View>
      </ScrollView>
    </View>
  );
}

/** The graphite sleeve, with a thumb notch in its top edge and BrandMark's F pressed into it. */
function SleeveFront({ width: w }: { width: number }) {
  const mid = w / 2;
  const top = `M12 0.5 H${mid - 29.4} A30 30 0 0 0 ${mid + 29.4} 0.5 H${w - 12}`;
  const f = (
    <>
      <Rect x={32} y={26} width={13} height={48} rx={4} />
      <Rect x={32} y={26} width={34} height={13} rx={4} />
      <Rect x={32} y={50} width={25} height={12} rx={4} />
    </>
  );
  return (
    <View style={styles.front} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={w} height={FRONT}>
        <Defs>
          <LinearGradient id="gift-sleeve" x1="0.45" y1="0" x2="0.55" y2="1">
            <Stop offset="0" stopColor="#3B404C" />
            <Stop offset="0.45" stopColor="#22252D" />
            <Stop offset="1" stopColor="#191B21" />
          </LinearGradient>
        </Defs>
        <Path fill="url(#gift-sleeve)"
          d={`${top} A12 12 0 0 1 ${w} 12 V${FRONT - 12} A12 12 0 0 1 ${w - 12} ${FRONT} H12 A12 12 0 0 1 0 ${FRONT - 12} V12 A12 12 0 0 1 12 0.5 Z`} />
        <Path d={top} stroke="#FFFFFF" strokeOpacity={0.33} strokeWidth={1} fill="none" />
      </Svg>
      <Svg width={46} height={63} viewBox="30 24 38 52" style={[styles.mark, styles.markEdge, { left: mid - 23 }]} fill="#FFFFFF">{f}</Svg>
      <Svg width={46} height={63} viewBox="30 24 38 52" style={[styles.mark, { left: mid - 23 }]} fill="#0F1115">{f}</Svg>
    </View>
  );
}

// Dark in both themes, so its colours are fixed here.
const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: INK },
  page: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 20, gap: 32 },
  sleeve: { marginVertical: 'auto' },
  back: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FRONT + 6, borderRadius: 12, backgroundColor: '#101216' },
  // What hides the letter until it is out of the sleeve.
  well: { ...StyleSheet.absoluteFill, overflow: 'hidden', borderBottomLeftRadius: 12, borderBottomRightRadius: 12 },
  sheet: { position: 'absolute', top: 0, bottom: 46, left: 14, right: 14, paddingTop: 26, paddingHorizontal: 24, borderRadius: 6, backgroundColor: '#F8F5EF' },
  addressee: { fontFamily: fonts.bodyMedium, fontSize: 15, lineHeight: 21, color: '#55534D', marginBottom: 12 },
  title: { fontFamily: fonts.displaySemibold, fontSize: 27, lineHeight: 31, letterSpacing: -0.9, color: '#161513' },
  front: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FRONT },
  mark: { position: 'absolute', top: 42 },
  markEdge: { top: 43, opacity: 0.19 },
  words: { width: '100%', maxWidth: 430 },
  text: { fontFamily: fonts.body, fontSize: 15, lineHeight: 23, color: '#B5B3AC', textAlign: 'center', marginBottom: 22 },
  button: { minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },
  main: { backgroundColor: CREAM },
  buttonText: { fontFamily: fonts.bodySemibold, fontSize: 15, color: CREAM },
  mainText: { color: '#15171C' },
});
