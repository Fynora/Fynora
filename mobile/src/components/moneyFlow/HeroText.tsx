import { Text, type TextProps } from 'react-native';
import { FLOW_TONES } from '../../lib/heroTones';
import { typography } from '../../theme';

type Tone = 'text' | 'mid' | 'soft' | 'warn' | 'over' | 'onText';

/** Words on the dark hero. The font is read as it draws: which one it is, is only known after launch. */
export function HeroText({ type = 'bodyM', tone = 'mid', style, ...rest }: TextProps & { type?: keyof typeof typography; tone?: Tone }) {
  return <Text {...rest} style={[typography[type], { color: FLOW_TONES[tone] }, style]} />;
}
