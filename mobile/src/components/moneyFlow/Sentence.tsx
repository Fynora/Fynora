import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { headline, headlineParts, type HeadlinePart } from '../../lib/moneyFlow';
import { FLOW_TONES } from '../../lib/heroTones';
import { typography } from '../../theme';
import type { MoneyFlow } from '../../types';
import { fmtCurrencyWorklet } from '../AnimatedNumber';
import { BIG_TEXT_MAX_SCALE, HeroText } from './HeroText';

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);
const COUNT_MS = 600;

/** The sentence as words, each with any amount kept as a piece of its own: [You] [kept] [₹500 .] */
function wordsOf(parts: HeadlinePart[]): HeadlinePart[][] {
  const words: HeadlinePart[][] = [[]];
  for (const part of parts) {
    if (part.amount !== undefined) {
      words[words.length - 1].push(part);
      continue;
    }
    part.text.split(' ').forEach((text, i) => {
      if (i > 0) words.push([]);
      if (text) words[words.length - 1].push({ text });
    });
  }
  return words.filter((w) => w.length > 0);
}

/**
 * The month in one sentence. It is laid out word by word so that its amounts can count up, once, outside
 * React's rendering; a screen reader gets the finished sentence and never the counting.
 */
export function Sentence({ flow, count }: { flow: MoneyFlow; count: boolean }) {
  const { fontScale } = useWindowDimensions();
  const said = headline(flow);
  const [first] = useState(said);
  // Android reads a live region by itself; iOS has none, so a change of month is said here.
  useEffect(() => {
    if (said !== first && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(said);
  }, [said, first]);

  return (
    <View testID="flow-sentence" accessible accessibilityRole="header" accessibilityLabel={said} accessibilityLiveRegion="polite"
      style={[styles.words, { columnGap: 6 * Math.min(fontScale, BIG_TEXT_MAX_SCALE) }]}>
      {wordsOf(headlineParts(flow)).map((word, i) => (
        <View key={i} style={styles.word}>
          {word.map((piece, j) => piece.amount === undefined
            ? <HeroText key={j} type="screenTitle" tone="text">{piece.text}</HeroText>
            : <Amount key={j} value={piece.amount} text={piece.text} count={count && said === first} />)}
        </View>
      ))}
    </View>
  );
}

/** Counts over its own finished text, which keeps the width from the start, so the words around it stay still. */
function Amount({ value, text, count }: { value: number; text: string; count: boolean }) {
  const still = useReducedMotion();
  const [counting, setCounting] = useState(count && !still);
  const at = useSharedValue(0);
  const on = counting && count;
  useEffect(() => {
    if (!on) return;
    at.value = withTiming(value, { duration: COUNT_MS, easing: Easing.out(Easing.quad) });
    const done = setTimeout(() => setCounting(false), COUNT_MS + 50);
    return () => clearTimeout(done);
  }, [on, value, at]);
  const counted = useAnimatedProps(() => {
    const now = fmtCurrencyWorklet(at.value);
    return { text: now, defaultValue: now } as Partial<React.ComponentProps<typeof TextInput>>;
  });
  return (
    <View style={styles.amount}>
      <HeroText type="screenTitle" tone="text" style={on && styles.hidden} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.4}>
        {text}
      </HeroText>
      {on ? (
        <AnimatedTextInput testID="count-up" editable={false} focusable={false} pointerEvents="none" underlineColorAndroid="transparent"
          maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.screenTitle, styles.counter]} animatedProps={counted} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  words: { flexDirection: 'row', flexWrap: 'wrap' },
  word: { flexDirection: 'row', maxWidth: '100%' },
  amount: { flexShrink: 1 },
  hidden: { opacity: 0 },
  counter: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 0, margin: 0, color: FLOW_TONES.text },
});
