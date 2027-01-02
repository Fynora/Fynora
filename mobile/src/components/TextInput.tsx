import type { ComponentProps, ComponentRef } from 'react';
// eslint-disable-next-line no-restricted-imports -- the one place that wraps it
import { Platform, StyleSheet, TextInput as NativeTextInput } from 'react-native';

/** What a ref to a text box holds. */
export type TextBox = ComponentRef<typeof NativeTextInput>;

/** The box being typed in, if any. */
export const focusedBox = () => NativeTextInput.State.currentlyFocusedInput() as TextBox | null | undefined;

/**
 * React Native's TextInput, for every box a person types in. Use this one, never React Native's own:
 * lint refuses the other.
 *
 * iOS reuses old text fields, and leaving `lineHeight` out of a style does not clear the last one. A
 * box that got a field which had drawn a big animated number (AnimatedNumber, or the amount in Home's
 * sentence) kept that number's 32 point line, so its placeholder sat about 7 points too low. Which box
 * got it depended on the pages visited before.
 *
 * On iOS a line height of 0 means "no fixed line": it clears the old one, and the font's own height
 * is used at every text size. It goes last because a line height taken from the type ramp also puts
 * the text of a box low. Android does not have the problem, and gets the style as it was written.
 */
export function TextInput({ style, ...props }: ComponentProps<typeof NativeTextInput>) {
  return <NativeTextInput {...props} style={Platform.OS === 'ios' ? [style, styles.noFixedLine] : style} />;
}

const styles = StyleSheet.create({
  noFixedLine: { lineHeight: 0 },
});
