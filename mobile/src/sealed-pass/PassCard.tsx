import { useEffect, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import type { PassQuestion } from '../api/endpoints';
import { fonts } from '../theme/fonts';
import { questionText } from './passCopy';

export const OPENING_MS = 700;
const HEIGHT = 292;
const PAPER = 214;
/** How much lower the paper sits while the envelope is closed. */
const TUCKED = 70;
const SLEEVE_OPEN = 142;
const SLEEVE_CLOSED = 206;
/** The card is a fixed size, so its words grow with the phone's text size only up to here. */
const MAX_TEXT = 1.2;

/**
 * The pass itself: an ivory card in a graphite sleeve, the same drawing as the web's (`.pass-*` in
 * frontend/src/index.css). Closed, the question is left out of the screen altogether, not just hidden.
 * Going from closed to open slides the paper up, at once under the phone's Reduce Motion (Reanimated's
 * own default). With `onOpen` the whole envelope is one button.
 */
export function PassCard({ closed = false, question, from, days, note, onOpen }: {
  closed?: boolean;
  question?: PassQuestion | null;
  /** First name of the sender. Null: no name to show. Undefined: say nothing about who sent it. */
  from?: string | null;
  days?: number | null;
  note?: string;
  onOpen?: () => void;
}) {
  const out = useSharedValue(closed ? 0 : 1);
  useEffect(() => {
    out.value = withTiming(closed ? 0 : 1, { duration: OPENING_MS, easing: Easing.bezier(0.2, 0.8, 0.2, 1) });
  }, [closed, out]);
  const paper = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - out.value) * TUCKED }] }));
  const sleeve = useAnimatedStyle(() => ({ height: SLEEVE_CLOSED + (SLEEVE_OPEN - SLEEVE_CLOSED) * out.value }));
  const flap = useAnimatedStyle(() => ({ opacity: 1 - out.value }));
  const notch = useAnimatedStyle(() => ({ opacity: out.value }));

  const body: ReactNode = (
    <>
      <Animated.View style={[styles.paper, paper]}>
        <Ivory />
        {from !== undefined ? (
          <Text style={styles.from} numberOfLines={1} maxFontSizeMultiplier={MAX_TEXT}>{`From ${from || 'a friend'}`}</Text>
        ) : null}
        {!closed && question ? (
          <Text style={styles.question} numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={MAX_TEXT}>
            {questionText(question)}
          </Text>
        ) : null}
      </Animated.View>
      <Animated.View style={[styles.sleeve, sleeve]}>
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
          <Defs>
            <LinearGradient id="pass-sleeve" x1="0.3" y1="0" x2="0.7" y2="1">
              <Stop offset="0" stopColor="#3A404D" />
              <Stop offset="0.65" stopColor="#1A1D24" />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#pass-sleeve)" />
        </Svg>
        <View style={styles.edge} />
        <Animated.View style={[styles.notch, notch]} />
        <Animated.View style={[styles.flap, flap]}>
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="pass-flap" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#4B5262" />
                <Stop offset="1" stopColor="#2A2F39" />
              </LinearGradient>
            </Defs>
            <Path d="M0 0 H100 L50 100 Z" fill="url(#pass-flap)" />
          </Svg>
          <View style={styles.seal}><View style={styles.sealRim} /></View>
        </Animated.View>
        <View style={styles.sleeveWords}>
          {closed ? <Text style={styles.strong} maxFontSizeMultiplier={MAX_TEXT}>Fynora</Text> : days != null ? (
            <View style={styles.shrink}>
              <Text style={styles.strong} maxFontSizeMultiplier={MAX_TEXT}>{`${days} days of Plus`}</Text>
              <Text style={styles.small} maxFontSizeMultiplier={MAX_TEXT}>inside</Text>
            </View>
          ) : null}
          {!closed && note ? <Text style={[styles.small, styles.shrink]} maxFontSizeMultiplier={MAX_TEXT}>{note}</Text> : null}
        </View>
      </Animated.View>
    </>
  );

  return onOpen ? (
    <Pressable style={styles.pass} onPress={onOpen} accessibilityRole="button"
      accessibilityLabel={`Open the envelope${from ? ` from ${from}` : ''}`}>
      {body}
    </Pressable>
  ) : <View style={styles.pass}>{body}</View>;
}

/** The ivory paper, behind whatever is drawn on it. Its parent clips the corners. In a View of its own: a
 *  drawing 100% wide is measured inside the parent's padding, and would stop short of the edge. */
export function Ivory() {
  return (
    <View style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id="pass-ivory" x1="0.35" y1="0" x2="0.65" y2="1">
            <Stop offset="0" stopColor="#FBF6EC" />
            <Stop offset="1" stopColor="#E6DCC9" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#pass-ivory)" />
      </Svg>
    </View>
  );
}

/** Words on the ivory paper, in both themes. */
export const PAPER_INK = '#1D2027';
export const PAPER_MUTED = '#5A5344';

// The same in light and dark, so its colours are fixed here.
const styles = StyleSheet.create({
  pass: { width: '100%', maxWidth: 340, height: HEIGHT, alignSelf: 'center' },
  paper: {
    position: 'absolute', top: 0, left: 14, right: 14, height: PAPER, paddingHorizontal: 20, paddingTop: 20,
    borderRadius: 14, overflow: 'hidden', backgroundColor: '#F1E9DB',
  },
  from: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20, color: PAPER_MUTED },
  question: { marginTop: 6, fontFamily: fonts.display, fontSize: 25, lineHeight: 29, letterSpacing: -0.8, color: PAPER_INK },
  sleeve: {
    position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden', backgroundColor: '#1A1D24',
    borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 22, borderBottomRightRadius: 22,
  },
  edge: { position: 'absolute', top: 0, left: 0, right: 0, height: 1, backgroundColor: '#FFFFFF40' },
  notch: {
    position: 'absolute', top: 0, left: '50%', marginLeft: -37, width: 74, height: 24,
    borderBottomLeftRadius: 40, borderBottomRightRadius: 40, backgroundColor: '#E9DFCD',
  },
  flap: { position: 'absolute', top: 0, left: 0, right: 0, height: 88 },
  seal: {
    position: 'absolute', top: 58, left: '50%', marginLeft: -29, width: 58, height: 58, borderRadius: 29,
    backgroundColor: '#E3D7BF', alignItems: 'center', justifyContent: 'center',
  },
  sealRim: { width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: '#BFB08F' },
  sleeveWords: {
    position: 'absolute', left: 20, right: 20, bottom: 17, flexDirection: 'row', alignItems: 'flex-end',
    justifyContent: 'space-between', gap: 12,
  },
  shrink: { flexShrink: 1 },
  strong: { fontFamily: fonts.displayBold, fontSize: 18, lineHeight: 23, color: '#F4F1EC' },
  small: { fontFamily: fonts.body, fontSize: 14, lineHeight: 19, color: '#F4F1EC' },
});
