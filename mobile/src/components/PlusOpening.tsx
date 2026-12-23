import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from './AppModal';
import { useAuth } from '../context/AuthContext';
import { fmtDate } from '../lib/format';
import { trackNavigation } from '../lib/trackNavigation';
import { fonts } from '../theme/fonts';
import type { AppTabParamList } from '../navigation/types';

interface PlusOpeningProps {
  /** Only from the server's own answer, never from the store's purchase sheet closing. */
  confirmed: boolean;
  renewsOn: string | null;
  onClose: () => void;
}

/**
 * The full-screen moment after paying for Plus: a dark screen and one line of light while the payment is
 * confirmed, then the dark parts along that line and shows "Plus". Back closes it at any time.
 * The same moment on the web: frontend/src/components/PlusOpening.tsx.
 */
export function PlusOpening(props: PlusOpeningProps) {
  return (
    <AppModal visible animationType="fade" onRequestClose={props.onClose}>
      <Opening {...props} />
    </AppModal>
  );
}

const INK = '#15171C';
const CREAM = '#F4F1EC';
const SLOW = Easing.bezier(0.16, 1, 0.3, 1);

function Opening({ confirmed, renewsOn, onClose }: PlusOpeningProps) {
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
  // The screen as laid out: on Android the window's own height can leave out the system bars.
  const [height, setHeight] = useState(windowHeight);
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const firstName = useAuth().fullName?.trim().split(/\s+/)[0];

  // Under the phone's Reduce Motion each of these is instant (Reanimated's own default).
  const drawn = useSharedValue(0);
  const flash = useSharedValue(0);
  const parted = useSharedValue(0);
  const words = useSharedValue(0);
  useEffect(() => {
    drawn.value = withTiming(1, { duration: 1500, easing: Easing.bezier(0.3, 0, 0.3, 1) });
  }, [drawn]);
  useEffect(() => {
    if (!confirmed) return;
    AccessibilityInfo.announceForAccessibility('Plus is on');
    flash.value = withTiming(1, { duration: 700 });
    parted.value = withDelay(260, withTiming(1, { duration: 1250, easing: Easing.bezier(0.76, 0, 0.2, 1) }));
    words.value = withDelay(1150, withTiming(1, { duration: 800, easing: SLOW }));
  }, [confirmed, flash, parted, words]);

  const upperStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -parted.value * (height / 2 + 2) }] }));
  const lowerStyle = useAnimatedStyle(() => ({ transform: [{ translateY: parted.value * (height / 2 + 2) }] }));
  const lineStyle = useAnimatedStyle(() => ({
    opacity: 1 - flash.value ** 3,
    transform: [{ scaleX: drawn.value * 0.35 + Math.min(1, flash.value * 2) * 1.2 }],
  }));
  const waitStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, drawn.value * 2) * (1 - Math.min(1, flash.value * 4)) }));
  const wordsStyle = useAnimatedStyle(() => ({ opacity: words.value, transform: [{ translateY: (1 - words.value) * 14 }] }));

  const size = Math.min(width * 0.39, height * 0.3);
  const top = insets.top + 24;
  const bottom = insets.bottom + 16;
  // What is left above and below the word when it sits on the line. Larger text may take more.
  const beside = height / 2 - size * 0.6;
  return (
    <View testID="plus-opening" style={styles.fill} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      <StatusBar style={confirmed ? 'dark' : 'light'} />
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id="plus-page" cx="50%" cy="50%" rx="90%" ry="60%">
            <Stop offset="0" stopColor="#FFFEFB" />
            <Stop offset="0.6" stopColor={CREAM} />
            <Stop offset="1" stopColor="#E9E3D7" />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#plus-page)" />
      </Svg>
      {confirmed ? (
        <ScrollView contentContainerStyle={[styles.page, { paddingTop: top, paddingBottom: bottom }]}>
          <Animated.View style={[styles.upper, { minHeight: beside - top }, wordsStyle]}>
            <Text style={styles.yours}>{firstName ? `It’s yours, ${firstName}.` : 'It’s yours.'}</Text>
          </Animated.View>
          {/* Sized to the screen already, so it does not grow again with the phone's text size. */}
          <Text accessibilityRole="header" allowFontScaling={false} numberOfLines={1}
            style={[styles.word, { fontSize: size, lineHeight: size * 1.2, letterSpacing: size * -0.07, transform: [{ translateX: size * -0.04 }] }]}>
            Plus
          </Text>
          <Animated.View style={[styles.lower, { minHeight: beside - bottom }, wordsStyle]}>
            {renewsOn ? <Text style={styles.renews}>Renews on {fmtDate(renewsOn)}.</Text> : null}
            <Pressable accessibilityRole="button" style={[styles.button, styles.main]}
              onPress={() => { trackNavigation('home', 'contextual'); onClose(); navigation.navigate('Home'); }}>
              <Text style={[styles.buttonText, styles.mainText]}>Go to Home</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.button} onPress={onClose}>
              <Text style={styles.buttonText}>See your plan</Text>
            </Pressable>
          </Animated.View>
        </ScrollView>
      ) : null}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Animated.View style={[styles.half, styles.upperHalf, upperStyle]} />
        <Animated.View style={[styles.half, styles.lowerHalf, lowerStyle]} />
        <Animated.View style={[styles.line, lineStyle]}>
          <Svg width="100%" height="26">
            <Defs>
              <RadialGradient id="plus-glow" cx="50%" cy="50%" rx="50%" ry="50%">
                <Stop offset="0" stopColor="#FFE9BE" stopOpacity={0.45} />
                <Stop offset="1" stopColor="#FFE9BE" stopOpacity={0} />
              </RadialGradient>
              <LinearGradient id="plus-line" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#FFF6E2" stopOpacity={0} />
                <Stop offset="0.5" stopColor="#FFFFFF" />
                <Stop offset="1" stopColor="#FFF6E2" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="26" fill="url(#plus-glow)" />
            <Rect y="12" width="100%" height="2" fill="url(#plus-line)" />
          </Svg>
        </Animated.View>
        {confirmed ? null : (
          <Animated.View style={[styles.wait, waitStyle]}>
            <Text accessibilityLiveRegion="polite" style={styles.waitText}>Confirming your payment</Text>
          </Animated.View>
        )}
      </View>
    </View>
  );
}

// The same in both themes, so its colours are fixed here.
const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: CREAM, overflow: 'hidden' },
  page: { paddingHorizontal: 20 },
  upper: { justifyContent: 'center' },
  lower: { justifyContent: 'flex-end' },
  yours: { fontFamily: fonts.displaySemibold, fontSize: 24, lineHeight: 30, letterSpacing: -0.6, color: INK, textAlign: 'center' },
  word: { fontFamily: fonts.displayBold, color: INK, textAlign: 'center' },
  renews: { fontFamily: fonts.body, fontSize: 15, lineHeight: 23, color: '#55534D', textAlign: 'center', marginBottom: 18 },
  button: { minHeight: 48, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingVertical: 10 },
  main: { backgroundColor: INK },
  buttonText: { fontFamily: fonts.bodySemibold, fontSize: 15, color: INK },
  mainText: { color: CREAM },
  half: { position: 'absolute', left: 0, right: 0, backgroundColor: '#0B0C0F' },
  // One point past the middle each, so no light shows between them.
  upperHalf: { top: 0, bottom: '50%', marginBottom: -1 },
  lowerHalf: { top: '50%', bottom: 0, marginTop: -1 },
  line: { position: 'absolute', left: 0, right: 0, height: 26, top: '50%', marginTop: -13 },
  wait: { position: 'absolute', left: 24, right: 24, bottom: '50%', marginBottom: 25 },
  waitText: { fontFamily: fonts.bodyMedium, fontSize: 15, lineHeight: 21, color: '#D5D2CB', textAlign: 'center' },
});
