import { Text, type TextProps } from 'react-native';
import { FLOW_TONES } from '../../lib/heroTones';
import { typography } from '../../theme';

type Tone = 'text' | 'mid' | 'soft' | 'warn' | 'over' | 'in' | 'onText';

/** How far the page's biggest words grow with the phone's text size: past it, "statements" is wider than a small phone and breaks in the middle. */
export const BIG_TEXT_MAX_SCALE = 1.8;

/** Words on the dark hero. The font is read as it draws: which one it is, is only known after launch. */
export function HeroText({ type = 'bodyM', tone = 'mid', style, ...rest }: TextProps & { type?: keyof typeof typography; tone?: Tone }) {
  const big = type === 'screenTitle' || type === 'numberL';
  return <Text maxFontSizeMultiplier={big ? BIG_TEXT_MAX_SCALE : undefined} {...rest} style={[typography[type], { color: FLOW_TONES[tone] }, style]} />;
}
